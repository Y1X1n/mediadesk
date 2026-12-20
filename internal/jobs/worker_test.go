package jobs

import (
	"context"
	"errors"
	"testing"

	"mediadesk-go/internal/store"
)

func newTestService(t *testing.T) (*Service, *store.Store) {
	t.Helper()
	st, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatalf("open store: %v", err)
	}
	t.Cleanup(func() { _ = st.Close() })
	s := New(st)
	s.minGap = 0
	return s, st
}

func seedJob(t *testing.T, st *store.Store, typ string, workIDs ...string) store.Job {
	t.Helper()
	j, _, err := st.CreateJob("extension", typ, "", `{}`, len(workIDs))
	if err != nil {
		t.Fatal(err)
	}
	items := make([]store.JobItem, 0, len(workIDs))
	for _, id := range workIDs {
		items = append(items, store.JobItem{WorkID: id, Title: id})
	}
	if len(items) > 0 {
		if err := st.AddJobItems(j.ID, items); err != nil {
			t.Fatal(err)
		}
	}
	return j
}

func TestClassifyMapsStableCodes(t *testing.T) {
	cases := map[string]string{
		"401 unauthorized":      store.ErrCodeAuth,
		"403 forbidden":         store.ErrCodeAuth,
		"429 too many requests": store.ErrCodeRateLimit,
		"rate limit hit":        store.ErrCodeRateLimit,
		"404 not found":         store.ErrCodeNotFound,
		"connection timeout":    store.ErrCodeNetwork,
		"unexpected eof":        store.ErrCodeNetwork,
		"json decode failed":    store.ErrCodeParse,
		"something odd":         store.ErrCodeParse,
	}
	for msg, want := range cases {
		if got := Classify(errors.New(msg)); got != want {
			t.Fatalf("Classify(%q) = %s, want %s", msg, got, want)
		}
	}
	if Classify(nil) != "" {
		t.Fatalf("nil error should classify empty")
	}
	if Classify(context.Canceled) != store.ErrCodeNetwork {
		t.Fatalf("context.Canceled should be network")
	}
}

func TestRunJobAuthStopsWithoutRetryOrBypass(t *testing.T) {
	s, st := newTestService(t)
	j := seedJob(t, st, "snap", "w1", "w2")
	calls := 0
	s.Register("snap", func(ctx context.Context, job store.Job, it store.JobItem) error {
		calls++
		return errors.New("401 unauthorized")
	})
	s.runJob(context.Background(), j)
	got, _ := st.GetJob(j.ID)
	if got.State != store.JobFailed || got.ErrorCode != store.ErrCodeAuth {
		t.Fatalf("auth should fail-stop: state=%s code=%s", got.State, got.ErrorCode)
	}
	if got.Attempts != 0 || got.NextRunAt != nil {
		t.Fatalf("auth must not schedule retry: attempts=%d next=%v", got.Attempts, got.NextRunAt)
	}
	if calls != 1 {
		t.Fatalf("auth should stop after first item, calls=%d", calls)
	}
}

func TestRunJobRateLimitStopsWithoutRetry(t *testing.T) {
	s, st := newTestService(t)
	j := seedJob(t, st, "snap", "w1", "w2")
	s.Register("snap", func(ctx context.Context, job store.Job, it store.JobItem) error {
		return errors.New("429 too many requests")
	})
	s.runJob(context.Background(), j)
	got, _ := st.GetJob(j.ID)
	if got.State != store.JobFailed || got.ErrorCode != store.ErrCodeRateLimit {
		t.Fatalf("ratelimit should fail-stop: state=%s code=%s", got.State, got.ErrorCode)
	}
	if got.Attempts != 0 || got.NextRunAt != nil {
		t.Fatalf("ratelimit must not retry: attempts=%d", got.Attempts)
	}
}

func TestRunJobNetworkSchedulesBackoffRetry(t *testing.T) {
	s, st := newTestService(t)
	j := seedJob(t, st, "snap", "w1")
	s.Register("snap", func(ctx context.Context, job store.Job, it store.JobItem) error {
		return errors.New("connection timeout")
	})
	s.runJob(context.Background(), j)
	got, _ := st.GetJob(j.ID)
	if got.State != store.JobQueued || got.Attempts != 1 || got.NextRunAt == nil {
		t.Fatalf("network should backoff-retry: state=%s attempts=%d next=%v", got.State, got.Attempts, got.NextRunAt)
	}
}

func TestRunJobDoneAndPartial(t *testing.T) {
	s, st := newTestService(t)
	j := seedJob(t, st, "snap", "w1", "w2")
	s.Register("snap", func(ctx context.Context, job store.Job, it store.JobItem) error {
		if it.WorkID == "w2" {
			return errors.New("json decode failed")
		}
		return nil
	})
	s.runJob(context.Background(), j)
	got, _ := st.GetJob(j.ID)
	if got.State != store.JobPartial || got.Done != 1 {
		t.Fatalf("one ok one parse-fail should be partial done=1: state=%s done=%d", got.State, got.Done)
	}
	if got.Cursor != "w1" {
		t.Fatalf("cursor should advance to last done item: %s", got.Cursor)
	}

	j2 := seedJob(t, st, "snap", "a", "b")
	s.Register("snap", func(ctx context.Context, job store.Job, it store.JobItem) error { return nil })
	s.runJob(context.Background(), j2)
	got2, _ := st.GetJob(j2.ID)
	if got2.State != store.JobDone || got2.Done != 2 {
		t.Fatalf("all ok should be done=2: state=%s done=%d", got2.State, got2.Done)
	}
}

func TestRunJobUnsupportedTypeFails(t *testing.T) {
	s, st := newTestService(t)
	j := seedJob(t, st, "unknown-type", "w1")
	s.runJob(context.Background(), j)
	got, _ := st.GetJob(j.ID)
	if got.State != store.JobFailed || got.ErrorCode != store.ErrCodeUnsupported {
		t.Fatalf("unregistered type should fail unsupported: state=%s code=%s", got.State, got.ErrorCode)
	}
}

func TestRunJobResumesFromCheckpointSkippingDone(t *testing.T) {
	s, st := newTestService(t)
	j := seedJob(t, st, "snap", "w1", "w2", "w3")
	if err := st.SetJobItem(j.ID, "w1", store.JobDone, "", ""); err != nil {
		t.Fatal(err)
	}
	if err := st.SaveCheckpoint(j.ID, "w1", 1); err != nil {
		t.Fatal(err)
	}
	var processed []string
	s.Register("snap", func(ctx context.Context, job store.Job, it store.JobItem) error {
		processed = append(processed, it.WorkID)
		return nil
	})
	fresh, _ := st.GetJob(j.ID)
	s.runJob(context.Background(), fresh)
	for _, id := range processed {
		if id == "w1" {
			t.Fatalf("already-done item w1 was reprocessed")
		}
	}
	got, _ := st.GetJob(j.ID)
	if got.Done != 3 || got.State != store.JobDone {
		t.Fatalf("resume should finish remaining: done=%d state=%s", got.Done, got.State)
	}
}
