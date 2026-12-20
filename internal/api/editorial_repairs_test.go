package api

import (
	"database/sql"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestDeskProjectRollback(t *testing.T) {
	h, workspace := newTestServer(t)
	d := deskTest{t, h, ""}
	d.profile("shop")
	topic := d.write("editorial.topic", map[string]any{"title": "new topic"})
	db, e := sql.Open("sqlite", filepath.Join(workspace, "mediadesk.db"))
	if e != nil {
		t.Fatal(e)
	}
	defer db.Close()
	count := func() (int, int) {
		var n int
		if e := db.QueryRow("SELECT count(*) FROM projects").Scan(&n); e != nil {
			t.Fatal(e)
		}
		files, e := os.ReadDir(filepath.Join(workspace, "projects"))
		if e != nil && !os.IsNotExist(e) {
			t.Fatal(e)
		}
		return n, len(files)
	}
	n, dirs := count()
	if _, e = db.Exec("CREATE TRIGGER reject_desk BEFORE INSERT ON editorial_projects BEGIN SELECT RAISE(ABORT, 'rollback'); END;"); e != nil {
		t.Fatal(e)
	}
	req := map[string]any{"trackId": d.key, "requestId": newUUID(), "revision": d.view()["revision"], "topicId": topic["topicId"], "confirmed": true, "flowId": "C", "executor": "human"}
	if call(t, h, "workflow.decide", req).OK {
		t.Fatal("unexpected success")
	}
	if next, files := count(); next != n || files != dirs {
		t.Fatal("orphaned project", next, files)
	}
	if _, e = db.Exec("DROP TRIGGER reject_desk"); e != nil {
		t.Fatal(e)
	}
	for range 2 {
		mustData(t, call(t, h, "workflow.decide", req))
	}
	if next, files := count(); next != n+1 || files != dirs+1 {
		t.Fatal("wrong project count", next, files)
	}
}

func TestDeskHandoffToOperator(t *testing.T) {
	h, _ := newTestServer(t)
	d := deskTest{t, h, ""}
	d.profile("shop")
	topic := d.write("editorial.topic", map[string]any{"title": "slot"})
	r := d.write("workflow.decide", map[string]any{"topicId": topic["topicId"], "confirmed": true, "flowId": "C", "executor": "human"})
	r = d.step(r, map[string]any{"ideas": []map[string]string{{"title": "handwritten", "detail": "a choice"}}})
	r = d.write("workflow.control", map[string]any{"runId": r["runId"], "revision": r["revision"], "action": "transfer", "executor": "Codex", "reviewer": "DSH"})
	if r["stepId"] != "evidence" {
		t.Fatal(r)
	}
	run := d.view()["runs"].([]any)[0].(map[string]any)
	data, _ := json.Marshal(run["flow"])
	for _, v := range []string{"evidence", "judgment", "form", "match", "idea", "outline", "draft", "listen", "audit"} {
		if !strings.Contains(string(data), `"id":"`+v+`"`) {
			t.Fatal(v)
		}
	}
	if run["reviewer"] != "DSH" {
		t.Fatal("missing reviewer")
	}
	claim := d.write("workflow.claim", map[string]any{"runId": r["runId"], "revision": r["revision"], "stepId": "evidence", "executor": "Codex"})
	task := mustData(t, call(t, h, "workflow.read", map[string]any{"trackId": d.key, "runId": r["runId"], "leaseId": claim["leaseId"], "action": "task", "executor": "Codex"}))
	notes, _ := json.Marshal(task["manualNotes"])
	if !strings.Contains(string(notes), "handwritten") {
		t.Fatal("manual input lost")
	}
}
