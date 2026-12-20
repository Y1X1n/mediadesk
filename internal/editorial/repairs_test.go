package editorial

import (
	"encoding/json"
	"fmt"
	"mediadesk-go/internal/store"
	"mediadesk-go/internal/workflow"
	"slices"
	"strings"
	"testing"
	"time"
)

func repairFixture(t *testing.T) (*Service, *Track) {
	t.Helper()
	st, e := store.Open(t.TempDir())
	if e != nil {
		t.Fatal(e)
	}
	t.Cleanup(func() { st.Close() })
	s := &Service{DB: st.DB}
	v := now()
	exec := func(q string, args ...any) {
		t.Helper()
		if _, e := st.DB.Exec(q, args...); e != nil {
			t.Fatal(e)
		}
	}
	exec("insert into tracked_creators(id,platform,name,created_at,updated_at) values('peer','douyin','Peer',?,?)", v, v)
	exec("insert into creator_works(id,creator_id,platform_item_id,title,url,published_at,views,likes,comments,collected_at,created_at,updated_at,transcript) values('w','peer','1','title','https://www.douyin.com/video/1',?,30,10,3,?,?,?,'initial')", v, v, v, v)
	exec("insert into channel_accounts(id,platform,handle_name,created_at,updated_at) values('a','douyin','own',?,?)", v, v)
	exec("insert into channel_works(id,channel_account_id,platform_item_id,title,url,published_at,collected_at,created_at,updated_at) values('local','a','2','own','https://www.douyin.com/video/2',?,?,?,?)", v, v, v, v)
	tr := &Track{Profile: Profile{ID: id(), Name: "track", Business: "shop", Hours: 48, Platforms: []string{"douyin"}, Accounts: []string{"creator:peer", "channel:a"}}, Leases: map[string]string{}}
	if e := s.selectVideos(tr, Input{Action: "pickVideos", SourceID: "creator:peer", Works: []string{"creator:w"}}); e != nil {
		t.Fatal(e)
	}
	return s, tr
}

func TestResearchSnapshotAndScope(t *testing.T) {
	s, tr := repairFixture(t)
	r, e := s.start(tr, Input{FlowID: "A", Executor: "Codex"}, false)
	if e != nil {
		t.Fatal(e)
	}
	key := "popular:creator:w"
	if _, e = s.DB.Exec("update creator_works set likes=likes+1"); e != nil {
		t.Fatal(e)
	}
	r.State = "running"
	tr.Leases[r.ID] = "ok"
	task, e := s.task(tr, r, "ok")
	if e != nil {
		t.Fatal(e)
	}
	if m := materialMap(task.Materials)[key]; m.Likes == nil || *m.Likes != 10 {
		t.Fatal(m)
	}
	if e = s.source(tr, Input{Action: "approve", SourceID: key}); e != nil {
		t.Fatal(e)
	}
	if e = s.selectVideos(tr, Input{Action: "pickVideos", SourceID: "creator:peer", Works: []string{}}); e != nil {
		t.Fatal(e)
	}
	var next Run
	s.gather(tr, &next)
	if slices.Contains(next.Sources, key) {
		t.Fatal("cleared pick revived")
	}
	p := tr.Profile
	p.Accounts = []string{}
	if e = tr.profile(p); e != nil {
		t.Fatal(e)
	}
	s.gather(tr, &next)
	if len(next.Sources) != 0 || len(tr.Materials) != 1 || !tr.Materials[0].Approved {
		t.Fatal("wrong scope")
	}
	if _, e = s.DB.Exec("update creator_works set transcript='modified'"); e != nil {
		t.Fatal(e)
	}
	old := &Run{ParentID: r.ID, Sources: []string{key}}
	evidence, _ := s.evidence(tr, old)
	if evidence[key].Text != "initial" || hash(evidence[key]) != r.Hashes[key] {
		t.Fatal("report lost original")
	}
}

func TestVideoBodyResolution(t *testing.T) {
	s, tr := repairFixture(t)
	v := now()
	_, e := s.DB.Exec("INSERT INTO references_items(id,source,title,url,platform,content_text,status,observed_at,created_at,updated_at) values('ref','manual','book','https://www.douyin.com/video/2?utm_source=app','douyin','linked body','active',?,?,?)", v, v, v)
	if e != nil {
		t.Fatal(e)
	}
	_, _, b := s.research(tr)
	if m := materialMap(b.Rows)["channel:local"]; m.Text != "linked body" {
		t.Fatal(m)
	}
	if _, e = s.DB.Exec("update references_items set url='https://www.douyin.com/video/3'"); e != nil {
		t.Fatal(e)
	}
	if e = s.source(tr, Input{Action: "transcript", Confirmed: true, SourceID: "channel:local", Text: "new body"}); e != nil {
		t.Fatal(e)
	}
	_, _, b = s.research(tr)
	if materialMap(b.Rows)["channel:local"].Text != "new body" {
		t.Fatal(b)
	}
	if e = s.source(tr, Input{Action: "transcript", Confirmed: true, SourceID: "channel:local", Text: "overwrite"}); e == nil {
		t.Fatal("overwrote transcript")
	}
}

func TestLegacyCommentFilter(t *testing.T) {
	s, tr := repairFixture(t)
	f, _ := workflow.Lookup("C")
	tr.Topics = []Topic{{ID: "t", Sources: []string{"comment:old"}}}
	r := &Run{ID: "r", Flow: f, Executor: "Codex", TopicID: "t", State: "running", Profile: tr.Profile, Sources: []string{"comment:old"}, Commission: &Commission{Findings: []Finding{{ID: "comment:old", Quote: "excluded"}}}}
	r.planPractice()
	if e := r.planProduction(Input{}); e != nil {
		t.Fatal(e)
	}
	tr.Leases["r"] = "ok"
	task, e := s.task(tr, r, "ok")
	if e != nil {
		t.Fatal(e)
	}
	b, _ := json.Marshal(task)
	if strings.Contains(string(b), "excluded") || strings.Contains(string(b), "comment:old") || len(r.Commission.Findings) != 1 {
		t.Fatal("historical findings leaked or mutated")
	}
}

func TestSharedMethodsAreBriefs(t *testing.T) {
	s, tr := repairFixture(t)
	src := &Track{Profile: Profile{ID: id()}, Revision: 1, Methods: []Method{
		{ID: "public", Enabled: true, Review: "accepted", Version: 2, Title: "choice", Text: "action", History: []string{"hidden"}, Quotes: []Quote{{ID: "private", Text: "hidden"}}},
		{ID: "unconfirmed", Enabled: true, Review: "pending", Title: "hidden"},
	}}
	if e := s.commit(src, Input{RequestID: id()}, "test", Result{}); e != nil {
		t.Fatal(e)
	}
	if e := s.sharedMethods(tr); e != nil {
		t.Fatal(e)
	}
	if len(tr.shared) != 1 || len(tr.Methods) != 0 {
		t.Fatal(tr.shared)
	}
	f, _ := workflow.Lookup("C")
	r := &Run{Flow: f, Executor: "Codex", Commission: &Commission{}}
	r.planPractice()
	if e := tr.prepareMatch(r, Input{IncludeShared: true}); e != nil {
		t.Fatal(e)
	}
	methods := tr.matchLibrary(r).Methods
	b, _ := json.Marshal(methods)
	if len(methods) != 1 || strings.Contains(string(b), "hidden") {
		t.Fatal("bad scope")
	}
	if e := tr.acceptMatch(r, Output{Text: "reason", Selection: &Selection{Approach: "unit", Picks: []MethodPick{{"public", "fit", "try"}}}}); e != nil {
		t.Fatal(e)
	}
	if len(r.Methods) != 1 || len(r.Methods[0].Quotes) != 0 {
		t.Fatal("wrong method")
	}
}

func TestScheduledExternalOnlyOnce(t *testing.T) {
	s, tr := repairFixture(t)
	cfg := Schedule{Clock: "08:00", Zone: "UTC", Executor: "DSH", Enabled: true, CatchUp: true}
	if s.schedule(tr, cfg) == nil {
		t.Fatal("no permission")
	}
	tr.Profile.AllowMCP = true
	if e := s.schedule(tr, cfg); e != nil {
		t.Fatal(e)
	}
	tr.Revision = 1
	if e := s.commit(tr, Input{RequestID: id()}, "test", Result{}); e != nil {
		t.Fatal(e)
	}
	at := time.Date(2026, 1, 1, 10, 0, 0, 0, time.UTC)
	s.Tick(at)
	s.Tick(at)
	loaded, e := s.load(tr.Profile.ID)
	if e != nil || len(loaded.Runs) != 1 || loaded.Runs[0].Executor != "DSH" || loaded.Runs[0].State != "queued" {
		t.Fatal("schedule failed", e)
	}
}

func TestBatchLimitsAndRestart(t *testing.T) {
	task := Task{Step: workflow.Step{ID: "research"}}
	r := Run{Flow: workflow.Flow{ID: "A"}, StepID: "research"}
	for i := range 20 {
		task.Materials = append(task.Materials, Source{ID: fmt.Sprint(i), Text: strings.Repeat("稿", 3000)})
	}
	if _, _, e := r.modelTask(task); e == nil {
		t.Fatal("ignored default limit")
	}
	r.CallLimit = 4
	batches, e := researchBatches(task)
	if e != nil || len(batches) != 2 {
		t.Fatal(e, len(batches))
	}
	n := 0
	for _, b := range batches {
		if taskSize(b) > modelByteLimit {
			t.Fatal("oversize")
		}
		n += len(b.Materials)
	}
	if n != 20 {
		t.Fatal("lost work")
	}
	r.Batches = []Output{{Text: "first"}}
	next, _, e := r.modelTask(task)
	if e != nil || next.Materials[0].ID != batches[1].Materials[0].ID {
		t.Fatal("resumed wrong batch")
	}
	task.Outputs = map[string]Output{"research": {Text: "checked"}}
	r.StepID = "topics"
	if compact, _, e := r.modelTask(task); e != nil || taskSize(compact) > modelByteLimit || compact.Outputs["research"].Text != "checked" {
		t.Fatal("failed to condense", e)
	}
}

func TestBatchCheckpointAndMerge(t *testing.T) {
	s, tr := repairFixture(t)
	for i := 0; i < 20; i++ {
		tr.Materials = append(tr.Materials, Source{ID: fmt.Sprint(i), Title: "story", Kind: "popular", Text: strings.Repeat("稿", 3000), Platform: "own", Date: now()})
	}
	r, err := s.start(tr, Input{FlowID: "A", Executor: "Codex", CallLimit: 4}, false)
	if err != nil {
		t.Fatal(err)
	}
	r.Executor = "writer"
	for n := 0; n < 2; n++ {
		in := Input{RunID: r.ID, StepID: r.StepID, Executor: "writer"}
		lease, err := s.advance(tr, r, "claim", in, false)
		if err != nil {
			t.Fatal(err)
		}
		task, err := s.task(tr, r, lease)
		if err != nil {
			t.Fatal(err)
		}
		part, count, err := r.modelTask(task)
		if err != nil || count != 2 {
			t.Fatal(count, err)
		}
		in.LeaseID = lease
		in.Revision = r.Revision
		in.Output = Output{Text: fmt.Sprint("note", n), Findings: []Finding{}}
		for _, m := range part.Materials {
			in.Output.Findings = append(in.Output.Findings, Finding{ID: m.ID, Observation: "business", Question: "when"})
		}
		if err = s.saveBatch(tr, r, in); err != nil {
			t.Fatal(err)
		}
		if err = s.saveBatch(tr, r, in); err == nil {
			t.Fatal("duplicate batch accepted")
		}
		tr.Revision++
		if err = s.commit(tr, Input{RequestID: id()}, "test", Result{}); err != nil {
			t.Fatal(err)
		}
		tr, err = s.load(tr.Profile.ID)
		if err != nil {
			t.Fatal(err)
		}
		r = tr.findRun(r.ID)
	}
	if r.StepID != "topics" || len(r.Outputs["research"].Findings) != len(r.Sources) || !strings.Contains(r.Outputs["research"].Text, "note1") {
		t.Fatal("did not combine evidence")
	}
}

func TestSplitLongWorkExactText(t *testing.T) {
	body := strings.Repeat("一二三&\\n🙂", 20000)
	parts, err := splitWorks(Source{ID: "one", Text: body}, 100000)
	if err != nil || len(parts) < 2 {
		t.Fatal(err)
	}
	var joined strings.Builder
	for _, part := range parts {
		b, _ := json.Marshal(part)
		if len(b) > 100000 || part.ID != "one" {
			t.Fatal("invalid chunk")
		}
		joined.WriteString(part.Text)
	}
	if joined.String() != body {
		t.Fatal("changed text")
	}
}
