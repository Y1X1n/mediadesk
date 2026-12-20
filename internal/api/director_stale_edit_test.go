package api

import (
	"database/sql"
	"path/filepath"
	"testing"

	"mediadesk-go/internal/director"
)

func TestDirectorCanWithdrawIndependentStaleBeatAndConfirmRest(t *testing.T) {
	h, workspace := newTestServer(t)
	id := createProjectViaAPI(t, h, "合成结构")["id"].(string)
	doc := directorFixture()
	directorSaveFixture(t, h, id, &doc, "save")
	v := boardCall(t, h, id, directorBoardView{}, "", "")
	first := doc.References[0]
	second := first
	second.URL = "https://x.com/synthetic/status/1999"
	second.Title = "另一份录音示例"
	v = selectDirectorTestText(t, h, id, v, first)
	v = selectDirectorTestText(t, h, id, v, second)
	a, b := v.Materials[0].ID, v.Materials[1].ID

	db, err := sql.Open("sqlite", filepath.Join(workspace, "mediadesk.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	tx, err := db.Begin()
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback()
	rec, err := readDirectorBoard(tx, id)
	if err != nil {
		t.Fatal(err)
	}
	rules, err := director.Rules()
	if err != nil {
		t.Fatal(err)
	}
	in, err := (&Server{}).readDirectorBoardInputs(tx, id, rec, rules)
	if err != nil {
		t.Fatal(err)
	}
	e := func(id string, role director.EvidenceRole, key, quote string) director.Evidence {
		return director.Evidence{ID: id, Role: role, SourceID: key, Revision: in.Sources[key].Stamp(), Quote: quote}
	}
	rec.Proposal = &director.Proposal{Snapshot: in.Snapshot(), Policy: director.EvidencePolicy,
		Reason: "比较独立段落", RuleIDs: []string{ruleReference},
		Evidence: []director.Evidence{
			e("es", director.Signal, "signal", doc.Topic.Signal),
			e("ea", director.Pattern, a, directorFixtureQuote),
			e("eb", director.Pattern, b, directorFixtureQuote),
		},
		Patterns: []director.PatternCard{
			{ID: "pa", Function: "参考文字", When: "文本可定位", AnchorIDs: []string{"ea"}},
			{ID: "pb", Function: "另一参考", When: "文本可定位", AnchorIDs: []string{"eb"}},
		},
		Beats: []director.Beat{
			{ID: "question", Purpose: "提出问题", EvidenceIDs: []string{"es"}},
			{ID: "stable", Purpose: "保留正文", PatternID: "pa", DependsOn: []string{"question"}},
			{ID: "optional", Purpose: "独立补充", PatternID: "pb"},
		},
	}
	if err := saveDirectorBoardRecord(tx, in, rec, false); err != nil {
		t.Fatal(err)
	}
	if err := tx.Commit(); err != nil {
		t.Fatal(err)
	}
	v = boardCall(t, h, id, directorBoardView{}, "", "")
	if v.State != string(director.Review) {
		t.Fatal(v)
	}
	edit := func(action, key string) envelope {
		return call(t, h, "director.board", id, map[string]string{"action": action, "sourceId": key, "revision": v.Revision})
	}
	mustData(t, edit("remove_source", b))
	v = boardCall(t, h, id, directorBoardView{}, "", "")
	if v.State != string(director.NeedsRefresh) || len(v.Beats[1].Actions) != 0 || len(v.Beats[2].Actions) != 1 || v.Beats[2].Actions[0].ID != "remove_beat" {
		t.Fatal(v)
	}
	if edit("remove_beat", "stable").OK || edit("move_up", "optional").OK || edit("confirm", "").OK {
		t.Fatal("stale plan accepted an edit outside withdrawing its stale segment")
	}
	mustData(t, edit("remove_beat", "optional"))
	v = boardCall(t, h, id, directorBoardView{}, "", "")
	if v.State != string(director.Review) || len(v.Beats) != 2 {
		t.Fatal(v)
	}
	if got := boardCall(t, h, id, v, "confirm", ""); got.State != "confirmed" {
		t.Fatal(got)
	}
	var count int
	if err := db.QueryRow("SELECT count(*) FROM director_evidence WHERE project_id=? AND source_id=?", id, a).Scan(&count); err != nil || count == 0 {
		t.Fatalf("remaining evidence absent: %d %v", count, err)
	}
}
