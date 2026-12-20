package store

import (
	"testing"
	"time"
)

func openTestStore(t *testing.T) *Store {
	t.Helper()
	st, err := Open(t.TempDir())
	if err != nil {
		t.Fatalf("open: %v", err)
	}
	t.Cleanup(func() { _ = st.Close() })
	return st
}

func TestCreateJobIdempotencyReturnsExisting(t *testing.T) {
	st := openTestStore(t)
	j1, dup1, err := st.CreateJob("extension", "record_snapshot", "key-1", `{"a":1}`, 2)
	if err != nil || dup1 {
		t.Fatalf("first create: dup=%v err=%v", dup1, err)
	}
	j2, dup2, err := st.CreateJob("extension", "record_snapshot", "key-1", `{"a":9}`, 5)
	if err != nil || !dup2 {
		t.Fatalf("resubmit should be duplicate: dup=%v err=%v", dup2, err)
	}
	if j2.ID != j1.ID {
		t.Fatalf("idempotent resubmit changed id: %s -> %s", j1.ID, j2.ID)
	}
	if j2.PayloadJSON != `{"a":1}` {
		t.Fatalf("resubmit overwrote payload: %s", j2.PayloadJSON)
	}
	// Empty idempotency key always creates a fresh job.
	j3, dup3, err := st.CreateJob("extension", "record_snapshot", "", `{}`, 0)
	if err != nil || dup3 || j3.ID == j1.ID {
		t.Fatalf("empty key should create new: dup=%v err=%v", dup3, err)
	}
}

func TestJobCheckpointResumeAndRetryOnlyFailedItems(t *testing.T) {
	st := openTestStore(t)
	j, _, err := st.CreateJob("extension", "record_snapshot", "", `{}`, 3)
	if err != nil {
		t.Fatal(err)
	}
	items := []JobItem{{WorkID: "w1", Title: "一"}, {WorkID: "w2", Title: "二"}, {WorkID: "w3", Title: "三"}}
	if err := st.AddJobItems(j.ID, items); err != nil {
		t.Fatal(err)
	}
	if err := st.MarkJobRunning(j.ID); err != nil {
		t.Fatal(err)
	}
	if err := st.SetJobItem(j.ID, "w1", JobDone, "", ""); err != nil {
		t.Fatal(err)
	}
	if err := st.SetJobItem(j.ID, "w2", JobFailed, "", "network timeout"); err != nil {
		t.Fatal(err)
	}
	if err := st.SaveCheckpoint(j.ID, "w1", 1); err != nil {
		t.Fatal(err)
	}
	got, err := st.GetJob(j.ID)
	if err != nil || got.Cursor != "w1" || got.Done != 1 {
		t.Fatalf("checkpoint not persisted: %+v err=%v", got, err)
	}
	// Interrupt then resume: only interrupted/cancelled/failed resume.
	if err := st.SetJobState(j.ID, JobInterrupted, "", "", "stopped"); err != nil {
		t.Fatal(err)
	}
	if err := st.ResumeJob(j.ID); err != nil {
		t.Fatal(err)
	}
	got, _ = st.GetJob(j.ID)
	if got.State != JobQueued {
		t.Fatalf("resume should requeue, got %s", got.State)
	}
	// Retry resets only failed items, leaving done items untouched.
	n, err := st.ResetFailedItems(j.ID)
	if err != nil || n != 1 {
		t.Fatalf("reset failed count = %d err=%v", n, err)
	}
	its, _ := st.ListJobItems(j.ID)
	for _, it := range its {
		if it.WorkID == "w1" && it.Status != JobDone {
			t.Fatalf("done item was reset: %+v", it)
		}
		if it.WorkID == "w2" && it.Status != JobQueued {
			t.Fatalf("failed item not requeued: %+v", it)
		}
	}
}

func TestScheduleRetryBackoffIsFutureAndLexicographic(t *testing.T) {
	st := openTestStore(t)
	j, _, _ := st.CreateJob("extension", "record_snapshot", "", `{}`, 0)
	if err := st.ScheduleRetry(j.ID, 1, 10*time.Second); err != nil {
		t.Fatal(err)
	}
	got, _ := st.GetJob(j.ID)
	if got.State != JobQueued || got.Attempts != 1 || got.NextRunAt == nil {
		t.Fatalf("retry not scheduled: %+v", got)
	}
	if *got.NextRunAt <= NowISO() {
		t.Fatalf("next_run_at should be in the future: %s", *got.NextRunAt)
	}
	// DueJobs must not return a job whose backoff has not elapsed.
	due, err := st.DueJobs(NowISO(), 8)
	if err != nil {
		t.Fatal(err)
	}
	for _, d := range due {
		if d.ID == j.ID {
			t.Fatalf("job with future backoff returned as due")
		}
	}
}

func TestRecoverInterruptedMarksRunningJobs(t *testing.T) {
	st := openTestStore(t)
	j, _, _ := st.CreateJob("extension", "record_snapshot", "", `{}`, 0)
	if err := st.MarkJobRunning(j.ID); err != nil {
		t.Fatal(err)
	}
	n, err := st.RecoverInterrupted()
	if err != nil || n != 1 {
		t.Fatalf("recover count = %d err=%v", n, err)
	}
	got, _ := st.GetJob(j.ID)
	if got.State != JobInterrupted {
		t.Fatalf("running job not marked interrupted: %s", got.State)
	}
}

func TestCreatorWorksUniqueExternalIDRejectsDuplicate(t *testing.T) {
	st := openTestStore(t)
	now := NowISO()
	if _, err := st.DB.Exec(`INSERT INTO tracked_creators(id,platform,uid,name,created_at,updated_at)
		VALUES('c1','douyin','u1','达人','` + now + `','` + now + `')`); err != nil {
		t.Fatal(err)
	}
	ins := `INSERT INTO creator_works(id,creator_id,platform_item_id,title,created_at,updated_at) VALUES(?,?,?,?,?,?)`
	if _, err := st.DB.Exec(ins, "w1", "c1", "item-1", "作品一", now, now); err != nil {
		t.Fatal(err)
	}
	if _, err := st.DB.Exec(ins, "w2", "c1", "item-1", "重复作品", now, now); err == nil {
		t.Fatalf("duplicate (creator_id, platform_item_id) should be rejected by unique index")
	}
	// Same external id under a different creator is allowed.
	if _, err := st.DB.Exec(`INSERT INTO tracked_creators(id,platform,uid,name,created_at,updated_at)
		VALUES('c2','douyin','u2','另一达人','` + now + `','` + now + `')`); err != nil {
		t.Fatal(err)
	}
	if _, err := st.DB.Exec(ins, "w3", "c2", "item-1", "他人作品", now, now); err != nil {
		t.Fatalf("same item id under different creator should be allowed: %v", err)
	}
}

func TestTrackedCreatorsUniquePlatformUIDRejectsDuplicate(t *testing.T) {
	st := openTestStore(t)
	now := NowISO()
	ins := `INSERT INTO tracked_creators(id,platform,uid,name,created_at,updated_at) VALUES(?,?,?,?,?,?)`
	if _, err := st.DB.Exec(ins, "c1", "douyin", "u1", "达人", now, now); err != nil {
		t.Fatal(err)
	}
	if _, err := st.DB.Exec(ins, "c2", "douyin", "u1", "重复达人", now, now); err == nil {
		t.Fatalf("duplicate (platform, uid) should be rejected by unique index")
	}
	// Empty uid is exempt from the partial unique index.
	if _, err := st.DB.Exec(ins, "c3", "douyin", "", "无UID甲", now, now); err != nil {
		t.Fatal(err)
	}
	if _, err := st.DB.Exec(ins, "c4", "douyin", "", "无UID乙", now, now); err != nil {
		t.Fatalf("empty uid rows should not collide: %v", err)
	}
}
