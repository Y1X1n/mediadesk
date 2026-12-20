package editorial

import (
	"mediadesk-go/internal/store"
	"strings"
	"testing"
	"time"
)

func TestResearchSameMetricOnly(t *testing.T) {
	n := func(i int64) *int64 { return &i }
	a := ResearchAccount{}
	rows := []Source{{ID: "a", Likes: n(1)}, {ID: "b", Likes: n(6)}, {ID: "c", Likes: n(4), Views: n(10)}, {ID: "d", Likes: n(18)}}
	m := summarize(&a, rows)
	if m == nil || m.ID != "popular:d" || a.ViewCount != 1 || a.LikeCount != 4 || *a.MedianLikes != 5 || m.Views != nil || !strings.Contains(m.Metric, "不代表播放") {
		t.Fatal(m, a)
	}
	rows[0].Views = n(9)
	rows[3].Views = n(9)
	m = summarize(&a, rows)
	if m == nil || m.ID != "popular:c" || *a.MedianViews != 9 || a.TopID != "c" {
		t.Fatal(m, a)
	}
	rows[2].Views = n(9)
	if summarize(&a, rows) != nil {
		t.Fatal("flat views")
	}
	if summarize(&a, rows[:2]) != nil {
		t.Fatal("insufficient sample")
	}
}
func TestResearchVisibility(t *testing.T) {
	st, e := store.Open(t.TempDir())
	if e != nil {
		t.Fatal(e)
	}
	defer st.Close()
	s := Service{DB: st.DB}
	exec := func(q string, v ...any) {
		t.Helper()
		if _, e := st.DB.Exec(q, v...); e != nil {
			t.Fatal(e)
		}
	}
	v := now()
	exec(`insert into channel_accounts(id,platform,handle_name,created_at,updated_at) values('a','douyin','own',?,?)`, v, v)
	exec(`insert into tracked_creators(id,platform,name,created_at,updated_at) values('douyin:old','douyin','unselected',?,?)`, v, v)
	for _, key := range []string{"1", "2", "3", "4", "5", "6"} {
		author := "one"
		var date any = v
		if key == "3" {
			author = "second"
		}
		if key == "4" {
			date = nil
		}
		if key == "5" {
			date = time.Now().Add(time.Hour).UTC().Format(time.RFC3339)
		}
		exec(`insert into channel_works(id,channel_account_id,platform_item_id,title,url,published_at,comments,likes,extra_json,collected_at,created_at,updated_at) values(?,'a',?,'item','https://www.douyin.com/video/'||?,?,?,99,?,?,?,?)`, key, key, key, date, key, `{"author":"`+author+`"}`, v, v, v)
	}
	p := Profile{Name: "track", Business: "a", Hours: 48, Platforms: []string{"douyin"}, Accounts: []string{"channel:a", "creator:douyin:old", "channel:a"}}
	tr := &Track{Profile: p}
	raw, _, b := s.research(tr)
	if len(raw) != 3 || len(b.Accounts) != 1 || len(b.Rows) != 3 || b.Accounts[0].Total != 6 || b.Accounts[0].Recent != 3 || b.Accounts[0].Dated != 4 {
		t.Fatal(b, raw)
	}
	if len(b.Notes) < 3 {
		t.Fatal(b.Notes)
	}
	result, err := s.Write(t.Context(), "profile", Input{RequestID: id(), Profile: p}, false)
	if err != nil {
		t.Fatal(err)
	}
	start := Input{RequestID: id(), TrackID: result.TrackID, Revision: result.Revision, FlowID: "A", Executor: "Codex", Confirmed: true, RefreshComments: true}
	if _, err = s.Write(t.Context(), "start", start, false); err == nil {
		t.Fatal("unconfirmed refresh")
	}
	start.Refresh = true
	start.RequestID = id()
	if _, err = s.Write(t.Context(), "start", start, false); err == nil {
		t.Fatal("legacy comment job accepted")
	}
	in := Input{TrackID: result.TrackID, RequestID: id(), Revision: result.Revision, Action: "pickVideos", SourceID: "channel:a", Works: []string{"channel:1", "channel:3"}}
	if _, err = s.Write(t.Context(), "source", in, false); err == nil {
		t.Fatal("accepted excluded author")
	}
	in.Works = []string{"channel:1", "channel:2"}
	saved, err := s.Write(t.Context(), "source", in, false)
	if err != nil {
		t.Fatal(err)
	}
	checked, err := s.load(result.TrackID)
	if err != nil {
		t.Fatal(err)
	}
	var batch Run
	s.gather(checked, &batch)
	focused := Run{ResearchIDs: []string{"popular:channel:2"}}
	s.gather(checked, &focused)
	if len(focused.Snapshot) != 1 || focused.Hashes["popular:channel:2"] == "" {
		t.Fatal(focused.Sources)
	}
	focused.ResearchIDs = append(focused.ResearchIDs, "channel:3")
	s.gather(checked, &focused)
	if len(focused.Sources) != 0 || len(focused.Snapshot) != 0 {
		t.Fatal("partial or out-of-scope research")
	}
	if len(batch.Sources) != 3 || batch.Hashes["popular:channel:1"] == "" || batch.Hashes["popular:channel:2"] == "" {
		t.Fatal(batch.Sources)
	}
	in.Revision = saved.Revision
	in.RequestID = id()
	in.Works = []string{}
	if _, err = s.Write(t.Context(), "source", in, false); err != nil {
		t.Fatal(err)
	}
	checked, err = s.load(result.TrackID)
	if err != nil {
		t.Fatal(err)
	}
	_, _, b = s.research(checked)
	if !b.Accounts[0].Manual || len(b.Accounts[0].Selected) != 0 {
		t.Fatal("clear lost")
	}
}

func TestVideoSelectionBeyondSample(t *testing.T) {
	var input []Source
	var keys []string
	for i := range 45 {
		key := "creator:" + string(rune('A'+i))
		keys = append(keys, key)
		input = append(input, Source{ID: key, Kind: "works", Title: "test"})
	}
	account := ResearchAccount{}
	selected := account.pick(input, Profile{Keywords: "unmatched"}, keys, true)
	if len(balancedSources(selected, "popular")) != 45 {
		t.Fatal("manual picks truncated")
	}
	if len(uniqueResearch(append(input, selected...))) != 45 {
		t.Fatal("duplicate")
	}
	run := Run{Hashes: map[string]string{}}
	ids := []string{}
	for _, m := range selected {
		ids = append(ids, m.ID)
	}
	if err := run.prioritize(selected, ids); err != nil || len(run.Sources) != 45 {
		t.Fatal("focus truncated")
	}
}
func TestVideoRecommendations(t *testing.T) {
	n := func(x int64) *int64 { return &x }
	input := []Source{{ID: "a", Likes: n(3)}, {ID: "b", Likes: n(2)}, {ID: "c", Likes: n(1)}, {ID: "d", Likes: n(6)}, {ID: "e", Likes: n(8)}}
	var a ResearchAccount
	summarize(&a, input)
	if len(a.pick(input, Profile{}, nil, false)) != 2 {
		t.Fatal(a)
	}
	if len(a.pick(input, Profile{}, nil, true)) != 0 {
		t.Fatal(a)
	}
}

func TestPrioritizeSelectedWorks(t *testing.T) {
	var input []Source
	r := Run{Hashes: map[string]string{}}
	for i := range 22 {
		item := Source{ID: string(rune('a' + i)), Kind: "works", Text: "Which date?"}
		input = append(input, item)
		if i < 15 {
			r.Sources = append(r.Sources, item.ID)
			r.Hashes[item.ID] = hash(item)
		}
	}
	if r.prioritize(input, []string{"unselected"}) == nil {
		t.Fatal("accepted unselected source")
	}
	if err := r.prioritize(input, []string{"t", "t"}); err != nil || r.Sources[0] != "t" || len(r.Sources) != 15 || len(r.Hashes) != 15 {
		t.Fatal(err, r.Sources)
	}
	input[0].Text = "updated"
	if r.prioritize(input, []string{"t"}) == nil {
		t.Fatal("accepted stale source")
	}
}
