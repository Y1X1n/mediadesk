package api

import (
	"database/sql"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"

	"mediadesk-go/internal/director"
)

func selectDirectorTestText(t *testing.T, h http.Handler, project string, view directorBoardView, source directorReference) directorBoardView {
	t.Helper()
	mustData(t, call(t, h, "director.board", project, map[string]string{
		"action": "import_source", "revision": view.Revision, "sourceUrl": source.URL, "sourceName": source.Title, "sourceText": source.Text,
	}))
	return boardCall(t, h, project, directorBoardView{}, "", "")
}

func TestDirectorArchiveRemainsReadableWithoutBecomingCurrentEvidence(t *testing.T) {
	h, workspace := newTestServer(t)
	id := createProjectViaAPI(t, h, "旧项目")["id"].(string)
	doc := directorFixture()
	const archive = "归档样本独有的一段原话"
	doc.References[0].Text = archive + "，后面还有一些只有这条归档样本才有的部分，原有稿件仍然可以回看。"
	for i := range doc.Beats {
		doc.Beats[i].Quote = archive
	}
	directorSaveFixture(t, h, id, &doc, "approveStructure")
	mustData(t, call(t, h, "script.save", id, map[string]string{"content": "已有主稿不动"}))
	oldRef := mustData(t, call(t, h, "radar.importText", map[string]string{"title": "旧预置样本", "url": directorFixtureURL, "text": doc.References[0].Text}))["id"].(string)
	db, err := sql.Open("sqlite", filepath.Join(workspace, "mediadesk.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	for _, q := range []struct{ sql, arg, key string }{
		{"UPDATE references_items SET source=? WHERE id=?", "laowangba", oldRef},
		{"UPDATE projects SET source_ref_id=? WHERE id=?", oldRef, id},
	} {
		if _, err := db.Exec(q.sql, q.arg, q.key); err != nil {
			t.Fatal(err)
		}
	}
	// A migrated selection may still contain the archived ID.
	rec := directorBoardRecord{Selected: []string{"ref:" + oldRef}}
	raw, _ := json.Marshal(rec)
	if _, err := db.Exec("INSERT INTO director_workspaces(project_id, state_json, updated_at) VALUES(?,?,datetime('now'))", id, string(raw)); err != nil {
		t.Fatal(err)
	}
	seen := make(chan string, 4)
	active := directorFixture().References[0]
	active.URL += "?utm_source=fresh"
	var freshID atomic.Value
	fake := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		seen <- string(body)
		var answer any = map[string]any{"beats": doc.Beats} // an obsolete archive quote, rejected by the old endpoint
		if strings.Contains(string(body), "assessments") {
			answer = director.Analysis{
				Assessments: []director.Assessment{{SourceID: freshID.Load().(string), Decision: "recommend", Reason: "文字可对照", EvidenceIDs: []string{"text"}}},
				Plan: director.Proposal{RuleIDs: []string{"kawakami-2018.reference-function"},
					Evidence: []director.Evidence{{ID: "signal", Role: director.Signal, SourceID: "signal", Quote: doc.Topic.Signal},
						{ID: "text", Role: director.Pattern, SourceID: freshID.Load().(string), Quote: directorFixtureQuote}},
					Patterns: []director.PatternCard{{ID: "p", Code: "process", AnchorIDs: []string{"text"}}},
					Beats:    []director.Beat{{ID: "q", Code: "question", EvidenceIDs: []string{"signal"}}, {ID: "x", Code: "process", PatternID: "p", DependsOn: []string{"q"}}},
				},
			}
		}
		msg, _ := json.Marshal(answer)
		_ = json.NewEncoder(w).Encode(map[string]any{"choices": []any{map[string]any{"message": map[string]string{"content": string(msg)}}}})
	}))
	defer fake.Close()
	setupDirectorFixtureModel(t, h, fake.URL)
	mustData(t, call(t, h, "settings.saveDefaults", map[string]any{"utility": map[string]string{"provider": "directortest", "id": "fixture"}}))
	gen := func(kind string) envelope {
		return call(t, h, "director.generate", id, map[string]any{"revision": doc.Revision, "kind": kind, "destination": directorTestDestination(t, h, id)})
	}
	v := boardCall(t, h, id, directorBoardView{}, "", "")
	v = boardCall(t, h, id, v, "organize", "")
	if v.AnalysisTarget != nil || v.State != string(director.NeedEvidence) || hasCurrentArchive(v, archive) || gen("structure").OK || gen("draft").OK || len(seen) != 0 {
		t.Fatal("old snapshot used as fresh material", v)
	}
	old := mustData(t, call(t, h, "director.get", id))
	if old["structureReady"] != true || old["doc"].(map[string]any)["draft"] != doc.Draft || !strings.Contains(string(mustRaw(old)), archive) {
		t.Fatal("historical record lost")
	}
	v = selectDirectorTestText(t, h, id, v, active)
	freshID.Store(v.Materials[1].ID)
	v = boardCall(t, h, id, v, "organize", "")
	if v.State != string(director.NeedEvidence) || hasCurrentArchive(v, archive) {
		t.Fatal("same URL reactivated archive quote", v)
	}
	if gen("structure").OK {
		t.Fatal("old endpoint approved obsolete quote")
	}
	expectLiveOnly := func(kind string) {
		t.Helper()
		select {
		case payload := <-seen:
			if strings.Contains(payload, archive) || !strings.Contains(payload, directorFixtureQuote) {
				t.Fatalf("%s received wrong source text: %s", kind, payload)
			}
		default:
			t.Fatalf("%s did not call configured fixture model", kind)
		}
	}
	expectLiveOnly("legacy structure")
	analyzed := mustData(t, call(t, h, "director.board", id, map[string]string{"action": "analyze", "revision": v.Revision, "destination": v.AnalysisTarget.Proof}))
	expectLiveOnly("modern structure")
	if analyzed["state"] != string(director.Review) || !strings.Contains(string(mustRaw(analyzed["legacyBeats"])), archive) {
		t.Fatal("modern analysis rejected current text or reused archive", analyzed)
	}
	v = boardCall(t, h, id, directorBoardView{}, "", "")
	if v = boardCall(t, h, id, v, "confirm", ""); v.State != "confirmed" || mustData(t, call(t, h, "script.read", id))["content"] != "已有主稿不动" {
		t.Fatal("confirmation rewrote history or main draft")
	}
}

func hasCurrentArchive(v directorBoardView, text string) bool {
	v.LegacyBeats = nil
	return strings.Contains(string(mustRaw(v)), text)
}

func mustRaw(v any) []byte { b, _ := json.Marshal(v); return b }
