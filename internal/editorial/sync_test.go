package editorial

import (
	"context"
	"fmt"
	"mediadesk-go/internal/store"
	"strings"
	"testing"
)

func TestCollectSelectedSources(t *testing.T) {
	s, tr := repairFixture(t)
	if _, err := s.DB.Exec("UPDATE tracked_creators SET profile_url='https://www.douyin.com/user/demo'"); err != nil {
		t.Fatal(err)
	}
	tr.Revision = 1
	if err := s.commit(tr, Input{RequestID: id()}, "fixture", Result{}); err != nil {
		t.Fatal(err)
	}
	in := Input{TrackID: tr.Profile.ID, Revision: 1, RequestID: id(), Confirmed: true, SyncIDs: []string{"creator:peer"}}
	write := func(i Input) (Result, error) { return s.Write(context.Background(), "sync", i, false) }
	for _, bad := range [][]string{nil, {"creator:unknown"}, {"channel:a"}, {"news", "news"}} {
		invalid := in
		invalid.SyncIDs = bad
		if _, err := write(invalid); err == nil {
			t.Fatal(bad)
		}
	}
	first, err := write(in)
	if err != nil || first.SyncID == "" || first.RunID != "" {
		t.Fatal(first, err)
	}
	if second, err := write(in); err != nil || second.SyncID != first.SyncID {
		t.Fatal(second, err)
	}
	st := &store.Store{DB: s.DB}
	job, err := st.GetJob(first.SyncID)
	if err != nil || job.Total != 1 || !s.CanSync(job, "creator:peer") || s.CanSync(job, "news") {
		t.Fatal(job, err)
	}
	in.RequestID = id()
	in.Revision = first.Revision
	if _, err := write(in); err == nil {
		t.Fatal("duplicate")
	}
	if err = st.SetJobItem(job.ID, "creator:peer", store.JobFailed, "", "failed"); err != nil {
		t.Fatal(err)
	}
	if err = st.SetJobState(job.ID, store.JobFailed, "", "", ""); err != nil {
		t.Fatal(err)
	}
	panel, err := s.collection(tr, nil)
	if err != nil || panel.Running || len(panel.Lines) != 3 || panel.Lines[1].Message != "failed" || panel.Lines[2].Reason == "" {
		t.Fatal(panel, err)
	}
	if _, err = s.DB.Exec("UPDATE tracked_creators SET profile_url=''"); err != nil || s.CanSync(job, "creator:peer") {
		t.Fatal(err)
	}
}

func TestRefreshScopeAndPause(t *testing.T) {
	s, tr := repairFixture(t)
	if _, err := s.DB.Exec("UPDATE channel_accounts SET auth_mode='douyin_open'"); err != nil {
		t.Fatal(err)
	}
	r, err := s.start(tr, Input{FlowID: "A", Confirmed: true, Refresh: true, Executor: "human"}, false)
	if err != nil {
		t.Fatal(err)
	}
	tr.Revision = 1
	if err = s.commit(tr, Input{RequestID: id(), Kind: "works", SourceID: "channel:a", SyncIDs: []string{"channel:a"}}, "refresh", Result{RunID: r.ID}); err != nil {
		t.Fatal(err)
	}
	st := &store.Store{DB: s.DB}
	job, err := st.GetJob(r.ID)
	if err != nil || job.Total != 1 || !s.CanSync(job, "channel:a") || s.CanSync(job, "news") {
		t.Fatal(job, err)
	}
	if err = st.SetJobItem(job.ID, "channel:a", store.JobFailed, "", "offline"); err != nil {
		t.Fatal(err)
	}
	if err = st.SetJobState(job.ID, store.JobFailed, "", "", ""); err != nil {
		t.Fatal(err)
	}
	res, err := s.Write(context.Background(), "collected", Input{TrackID: tr.Profile.ID, Revision: 1, RunID: r.ID, RequestID: id(), Text: "offline"}, false)
	if err != nil || res.State != "paused" {
		t.Fatal(res, err)
	}
	saved, err := s.load(tr.Profile.ID)
	if err != nil || len(saved.findRun(r.ID).Sources) != 0 {
		t.Fatal("stale sources", err)
	}
	if _, err = s.DB.Exec("UPDATE channel_works SET title='updated'"); err != nil {
		t.Fatal(err)
	}
	res, err = s.Write(context.Background(), "control", Input{TrackID: tr.Profile.ID, Revision: res.Revision, RunID: r.ID, RequestID: id(), Action: "resume"}, false)
	if err != nil || res.State != "queued" {
		t.Fatal(res, err)
	}
	saved, err = s.load(tr.Profile.ID)
	if err != nil || saved.findRun(r.ID).Snapshot["channel:local"].Title != "updated" {
		t.Fatal("missing refresh", err)
	}
}

func TestIncomingSelection(t *testing.T) {
	s, tr := repairFixture(t)
	tr.Profile.Keywords = "books"
	row := func(title, url, dt string) string {
		return fmt.Sprintf(`{"title":%q,"url":"https://www.douyin.com/video/%s","publishedAt":%q,"views":0,"descriptionZh":"notes"}`, title, url, dt)
	}
	content := strings.Join([]string{row("books", "1", now()), row("books", "3", now()), row("books", "3?utm_medium=test", now()), row("books", "4", ""), row("others", "5", now()), `{"title":"books","url":"https://example.org"}`}, "\n")
	in := Input{Kind: "works", Content: content, Confirmed: true}
	v, err := s.preview(tr, in)
	if err != nil || len(v.Items) != 1 || v.Duplicates != 2 || v.Expired != 1 || v.Unmatched != 1 || v.Excluded != 1 {
		t.Fatal(v, err)
	}
	m := v.Items[0]
	if m.Views == nil || *m.Views != 0 || m.Summary != "notes" || m.Text != "" {
		t.Fatal(m)
	}
	in.Works = []string{m.ID, "invalid"}
	if _, err = s.importSelected(tr, in); err == nil || len(tr.Materials) != 0 {
		t.Fatal(err)
	}
	in.Works = in.Works[:1]
	if n, err := s.importSelected(tr, in); err != nil || n != 1 {
		t.Fatal(n, err)
	}
	if _, err = s.importSelected(tr, in); err == nil {
		t.Fatal("duplicate")
	}
	in.Content = `{"boards":[{"name":"list","items":[{"title":"books","url":"https://www.douyin.com/hot/22","hot":"123"}]}]}`
	v, err = s.preview(tr, in)
	if err != nil || len(v.Items) != 1 || !v.Items[0].ObservedOnly || v.Items[0].Kind != "news" || !strings.Contains(v.Items[0].Summary, "123") {
		t.Fatal(v, err)
	}
	in.Works = []string{v.Items[0].ID}
	if _, err = s.importSelected(tr, in); err != nil {
		t.Fatal(err)
	}
	var run Run
	s.gather(tr, &run)
	if len(run.Sources) != 3 || !run.Snapshot[in.Works[0]].ObservedOnly || run.Snapshot[m.ID].Summary != "notes" {
		t.Fatal(run.Sources)
	}
}
