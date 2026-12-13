package api

import (
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"testing"

	"mediadesk-go/internal/store"
)

func newCommentDraftFixture(t *testing.T) (*Server, http.Handler, string, map[string]any) {
	t.Helper()
	st, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st.Close() })
	home := t.TempDir()
	s := &Server{Store: st, Secrets: store.NewSecrets(home), UserDataDir: home}
	h := s.Handler()
	ref := mustData(t, call(t, h, "radar.importText", map[string]any{"title": "合成素材", "text": "仅供参考的原稿。"}))
	id := ref["id"].(string)
	raw := `{"sampleCount":3,"unansweredQuestions":[null,{"question":"什么时候来？","suggestedVideoTitle":"早市"}],"recommendedTopics":[{"title":"路线","hook":"街口见","whyItSquares":"跟着摊主走"},{"title":"路线","hook":"重复"}]}`
	if _, err = st.DB.Exec("UPDATE references_items SET comment_analysis_json=? WHERE id=?", raw, id); err != nil {
		t.Fatal(err)
	}
	data := mustData(t, call(t, h, "breakdown.commentDesk", map[string]any{"action": "read", "referenceId": id}))
	return s, h, id, data
}

func prepareCommentDraft(t *testing.T, h http.Handler, id string, desk map[string]any) map[string]any {
	t.Helper()
	first := desk["choices"].([]any)[0].(map[string]any)
	input := map[string]any{"referenceId": id, "action": "prepare", "manual": true, "keys": []any{first["key"]}, "expectedVersion": desk["version"]}
	d := mustData(t, call(t, h, "breakdown.commentDesk", input))
	draft := d["candidate"].(map[string]any)
	if draft["script"] != "什么时候来？\n早市" || draft["manual"] != true || d["stale"] != false {
		t.Fatalf("wrong draft: %v", d)
	}
	return map[string]any{"referenceId": id, "action": "confirm", "expectedVersion": d["version"], "candidateId": draft["id"], "confirmed": true, "title": "合成项目", "script": "核对过的口播稿。"}
}

func TestCommentDraftSelectionAndSourceChange(t *testing.T) {
	s, h, id, desk := newCommentDraftFixture(t)
	choices := desk["choices"].([]any)
	if len(choices) != 2 || desk["discarded"] != float64(2) || choices[1].(map[string]any)["detail"] != "街口见 · 跟着摊主走" {
		t.Fatalf("legacy parse: %v", desk)
	}
	key := choices[0].(map[string]any)["key"]
	for _, keys := range [][]any{{}, {key, key}, {key, nil}, {"unknown"}} {
		if call(t, h, "breakdown.commentDesk", map[string]any{"referenceId": id, "action": "prepare", "manual": true, "keys": keys, "expectedVersion": desk["version"]}).OK {
			t.Fatalf("invalid selection accepted: %v", keys)
		}
	}
	join := prepareCommentDraft(t, h, id, desk)
	join["confirmed"] = false
	if call(t, h, "breakdown.commentDesk", join).OK {
		t.Fatal("confirmation bypass")
	}
	join["confirmed"] = true
	if _, err := s.Store.DB.Exec("UPDATE references_items SET content_text='合成外改的新原稿' WHERE id=?", id); err != nil {
		t.Fatal(err)
	}
	if call(t, h, "breakdown.commentDesk", join).OK {
		t.Fatal("old source was accepted")
	}
	current := mustData(t, call(t, h, "breakdown.commentDesk", map[string]any{"referenceId": id, "action": "read"}))
	if current["stale"] != true {
		t.Fatal("old candidate should be stale")
	}
	var n int
	if err := s.Store.DB.QueryRow("SELECT count(*) FROM projects").Scan(&n); err != nil || n != 0 {
		t.Fatalf("unexpected project: %d %v", n, err)
	}
}

func TestCommentDraftConcurrentConfirmAndReopen(t *testing.T) {
	s, h, id, desk := newCommentDraftFixture(t)
	join := prepareCommentDraft(t, h, id, desk)
	results := make(chan envelope, 6)
	for i := 0; i < 6; i++ {
		go func() { results <- call(t, h, "breakdown.commentDesk", join) }()
	}
	projectID := ""
	written := 0
	for i := 0; i < 6; i++ {
		receipt := mustData(t, <-results)
		p := receipt["project"].(map[string]any)
		if projectID != "" && p["id"] != projectID {
			t.Fatal("duplicate project")
		}
		if p["sourceRefId"] != id {
			t.Fatal("wrong source")
		}
		projectID = p["id"].(string)
		if receipt["saved"] == true {
			written++
		}
	}
	if written != 1 {
		t.Fatalf("unexpected write count: %d", written)
	}
	if got := mustData(t, call(t, h, "script.read", projectID))["content"]; got != join["script"] {
		t.Fatalf("wrong script: %v", got)
	}
	mustData(t, call(t, h, "script.save", projectID, map[string]any{"content": "已被手动修改的合成原稿"}))
	fresh := (&Server{Store: s.Store, Secrets: s.Secrets, UserDataDir: s.UserDataDir}).Handler()
	replay := mustData(t, call(t, fresh, "breakdown.commentDesk", join))
	if replay["existing"] != true || replay["saved"] != false {
		t.Fatalf("duplicate confirmation: %v", replay)
	}
	if got := mustData(t, call(t, h, "script.read", projectID))["content"]; got != "已被手动修改的合成原稿" {
		t.Fatal("replay overwrote external change")
	}
	current := mustData(t, call(t, fresh, "breakdown.commentDesk", map[string]any{"referenceId": id, "action": "read"}))
	if current["projectState"] != "changed" || len(current["projects"].([]any)) != 1 {
		t.Fatalf("wrong state: %v", current)
	}
}

func TestCommentDraftPreservesFirstExternalWrite(t *testing.T) {
	s, h, id, _ := newCommentDraftFixture(t)
	project := mustData(t, call(t, h, "projects.create", map[string]any{"title": "合成新建项目", "sourceRefId": id}))
	path := filepath.Join(s.Store.WorkspaceRoot, "projects", project["folderRelPath"].(string), "script.md")
	before, err := os.Stat(path)
	if err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(path, []byte("外部编辑器先写的稿件"), 0600); err != nil {
		t.Fatal(err)
	}
	if err = os.Chtimes(path, before.ModTime(), before.ModTime()); err != nil {
		t.Fatal(err)
	}
	if s.seedCommentScript(project["id"].(string), "不可覆盖") {
		t.Fatal("seed overwrote an existing draft")
	}
	contents, err := os.ReadFile(path)
	if err != nil || string(contents) != "外部编辑器先写的稿件" {
		t.Fatalf("changed file: %v %s", err, contents)
	}
}

func TestCommentDraftPartialReceiptAndRetry(t *testing.T) {
	s, h, id, desk := newCommentDraftFixture(t)
	join := prepareCommentDraft(t, h, id, desk)
	if _, err := s.Store.DB.Exec(`CREATE TRIGGER fail_receipt BEFORE UPDATE OF comment_analysis_json ON references_items BEGIN SELECT RAISE(ABORT, 'fixture error'); END`); err != nil {
		t.Fatal(err)
	}
	first := mustData(t, call(t, h, "breakdown.commentDesk", join))
	if first["saved"] != false || first["recorded"] != false {
		t.Fatalf("failure reported as success: %v", first)
	}
	existing := mustData(t, call(t, h, "breakdown.commentDesk", join))
	if existing["existing"] != true {
		t.Fatal("failed to recover committed project")
	}
	current := mustData(t, call(t, h, "breakdown.commentDesk", map[string]any{"referenceId": id, "action": "read"}))
	if current["projectState"] != "check" {
		t.Fatalf("empty project misreported: %v", current)
	}
	var projects []Project
	if e := call(t, h, "projects.list"); !e.OK || json.Unmarshal(e.Data, &projects) != nil || len(projects) != 1 || projects[0].CharCount != 0 {
		t.Fatalf("unexpected extra project: %v", projects)
	}
}
