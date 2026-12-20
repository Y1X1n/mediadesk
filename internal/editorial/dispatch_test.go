package editorial

import (
	"context"
	"encoding/json"
	"errors"
	"sync/atomic"
	"testing"
	"time"
)

type stepProbe struct {
	run func(context.Context, string, []byte) (string, error)
}

func (stepProbe) Available() []string { return []string{"DSH"} }
func (p stepProbe) Complete(c context.Context, s string, b []byte) (string, error) {
	return p.run(c, s, b)
}

func TestAutomaticResearchStopsAtDecision(t *testing.T) {
	s, tr := repairFixture(t)
	tr.Revision = 1
	tr.Schedule = Schedule{AutoRun: true, Enabled: true, Clock: "00:00", Zone: "UTC", CatchUp: true, Limit: 2, Executor: "DSH"}
	if err := s.commit(tr, Input{RequestID: id()}, "setup", Result{}); err != nil {
		t.Fatal(err)
	}
	var calls atomic.Int32
	s.Agents = stepProbe{func(_ context.Context, name string, raw []byte) (string, error) {
		var task Task
		if json.Unmarshal(raw, &task) != nil || name != "DSH" {
			return "", errors.New("unexpected task")
		}
		calls.Add(1)
		switch task.Step.ID {
		case "research":
			return `{"text":"research","findings":[{"id":"popular:creator:w","question":"q","observation":"a"}]}`, nil
		case "topics":
			return `{"topics":[{"title":"topic","angle":"a","reason":"reason","business":"b","sources":["popular:creator:w"],"brief":{"decision":"d","answer":"a","audience":"readers","position":"p","approach":"follow"}}]}`, nil
		}
		return "", errors.New("did not stop")
	}}
	s.Tick(time.Now())
	s.workers.Wait()
	s.Tick(time.Now())
	tr, err := s.load(tr.Profile.ID)
	if err != nil || len(tr.Runs) != 1 {
		t.Fatal(err)
	}
	r := tr.Runs[0]
	if r.State != "waiting_decision" || len(tr.Topics) != 1 || calls.Load() != 2 {
		t.Fatalf("%s %v %d", r.State, r.Issues, calls.Load())
	}
}

func TestQueueOptInAndCancellation(t *testing.T) {
	s, tr := repairFixture(t)
	tr.Revision = 1
	if err := s.commit(tr, Input{RequestID: id()}, "setup", Result{}); err != nil {
		t.Fatal(err)
	}
	started := make(chan struct{}, 1)
	stopped := make(chan struct{}, 1)
	s.Agents = stepProbe{func(ctx context.Context, _ string, _ []byte) (string, error) {
		started <- struct{}{}
		<-ctx.Done()
		stopped <- struct{}{}
		return "", ctx.Err()
	}}
	ctx, cancel := context.WithCancel(t.Context())
	s.Bind(ctx)
	defer func() { cancel(); s.Drain() }()
	start := Input{RequestID: id(), TrackID: tr.Profile.ID, Revision: 1, FlowID: "A", Executor: "DSH", AutoRun: true}
	if _, err := s.Write(ctx, "start", start, false); err == nil {
		t.Fatal("unconfirmed")
	}
	start.Confirmed = true
	if _, err := s.Write(ctx, "start", start, true); err == nil {
		t.Fatal("remote launch")
	}
	start.AutoRun = false
	queued, err := s.Write(ctx, "start", start, false)
	if err != nil || queued.State != "queued" || len(s.active) > 0 {
		t.Fatal("old queue", err)
	}
	control := Input{RequestID: id(), TrackID: tr.Profile.ID, Revision: queued.Revision, RunID: queued.RunID, Executor: "DSH", Action: "transfer", AutoRun: true, Confirmed: true}
	res, err := s.Write(ctx, "control", control, false)
	if err != nil {
		t.Fatal(err)
	}
	select {
	case <-started:
	case <-time.After(3 * time.Second):
		t.Fatal("not claimed")
	}
	if _, err = s.Write(ctx, "control", control, false); err != nil {
		t.Fatal(err)
	}
	tr, err = s.load(tr.Profile.ID)
	if err != nil {
		t.Fatal(err)
	}
	running := tr.findRun(res.RunID)
	if running.State != "running" || !running.AutoRun {
		t.Fatal("expected local run")
	}
	pause := Input{RequestID: id(), RunID: res.RunID, TrackID: res.TrackID, Revision: running.Revision, Action: "pause"}
	if _, err = s.Write(ctx, "control", pause, false); err != nil {
		t.Fatal(err)
	}
	select {
	case <-stopped:
	case <-time.After(3 * time.Second):
		t.Fatal("still running")
	}
	s.workers.Wait()
	tr, err = s.load(tr.Profile.ID)
	if err != nil || tr.findRun(res.RunID).State != "paused" || len(started) > 0 {
		t.Fatal("late completion")
	}
}
