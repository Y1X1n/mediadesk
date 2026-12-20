package editorial

import (
	"context"
	"strings"
	"time"

	"mediadesk-go/internal/store"
)

func (s *Service) CollectionAllowed(trackID, runID string) bool {
	t, err := s.load(trackID)
	if err != nil {
		return false
	}
	r := t.findRun(runID)
	return r != nil && r.Collecting && r.State == "queued" && hash(t.Profile) == hash(r.Profile)
}
func (s *Service) awaitCollection(key, runID string) {
	ticker := time.NewTicker(time.Second)
	defer ticker.Stop()
	for range ticker.C {
		var state string
		if err := s.DB.QueryRow("SELECT state FROM jobs WHERE id=?", runID).Scan(&state); err != nil {
			return
		}
		if state == store.JobQueued || state == store.JobRunning {
			continue
		}
		rows, err := s.DB.Query("SELECT title,error FROM job_items WHERE job_id=? AND status<>?", runID, store.JobDone)
		if err != nil {
			return
		}
		issues := []string{}
		for rows.Next() {
			var name, msg string
			if rows.Scan(&name, &msg) == nil {
				if msg == "" {
					msg = "未更新"
				}
				issues = append(issues, name+" · "+msg)
			}
		}
		rows.Close()
		t, err := s.load(key)
		if err != nil {
			return
		}
		r := t.findRun(runID)
		if r == nil || !r.Collecting {
			return
		}
		_, err = s.Write(context.Background(), "collected", Input{TrackID: key, Revision: t.Revision, RunID: runID, RequestID: "collected/" + runID, Text: strings.Join(issues, "；")}, false)
		if err != conflict {
			return
		}
	}
}
