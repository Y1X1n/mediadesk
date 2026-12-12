package api

import (
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
)

func TestProjectStageChangePreservesLegacyAndRollsBackWriteFailure(t *testing.T) {
	handler, workspace := newTestServer(t)
	created := mustData(t, call(t, handler, "projects.create", map[string]any{
		"title": "合成阶段回归", "goal": "旧版工作区",
	}))
	id := created["id"].(string)
	meta := filepath.Join(workspace, "projects", created["folderRelPath"].(string), "project.json")
	original := []byte(`{"id":"` + id + `","stage":"legacy","extra":{"batch":9007199254740993},"note":"保留字段"}`)
	if err := os.WriteFile(meta, original, 0o644); err != nil {
		t.Fatal(err)
	}
	// A directory is a deterministic cross-platform failure even when the
	// runner has permission to write read-only files.
	blocked := meta + ".tmp"
	if err := os.Mkdir(blocked, 0o755); err != nil {
		t.Fatal(err)
	}
	if response := call(t, handler, "projects.updateStage", id, "editing"); response.OK {
		t.Fatal("metadata write failure reported a successful move")
	}
	var projects []Project
	env := call(t, handler, "projects.list")
	if !env.OK || json.Unmarshal(env.Data, &projects) != nil || len(projects) != 1 ||
		projects[0].Stage != "idea" || projects[0].UpdatedAt != created["updatedAt"] {
		t.Fatalf("database changed on failed move: %+v", projects)
	}
	if got, err := os.ReadFile(meta); err != nil || !bytes.Equal(got, original) {
		t.Fatalf("old metadata changed: %s, %v", got, err)
	}
	if err := os.Remove(blocked); err != nil {
		t.Fatal(err)
	}
	updated := mustData(t, call(t, handler, "projects.updateStage", id, "editing"))
	data, err := os.ReadFile(meta)
	var saved map[string]json.RawMessage
	if err != nil || json.Unmarshal(data, &saved) != nil ||
		string(saved["stage"]) != `"editing"` || string(saved["note"]) != `"保留字段"` ||
		!bytes.Contains(saved["extra"], []byte("9007199254740993")) ||
		string(saved["updatedAt"]) != `"`+updated["updatedAt"].(string)+`"` {
		t.Fatalf("legacy fields lost or move not reflected on disk: %s, %v", data, err)
	}
}

func TestProjectStageChangeKeepsDamagedOrUnrelatedMetadata(t *testing.T) {
	handler, workspace := newTestServer(t)
	p := mustData(t, call(t, handler, "projects.create", map[string]any{"title": "旧项目"}))
	meta := filepath.Join(workspace, "projects", p["folderRelPath"].(string), "project.json")
	for _, value := range []string{"{", "null", `{"id":"not-the-same-project"}`} {
		if err := os.WriteFile(meta, []byte(value), 0o644); err != nil {
			t.Fatal(err)
		}
		if result := call(t, handler, "projects.updateStage", p["id"], "published"); result.OK {
			t.Fatal("invalid metadata was overwritten")
		}
		if data, err := os.ReadFile(meta); err != nil || string(data) != value {
			t.Fatalf("unrelated file was modified: %v", err)
		}
	}
	if err := os.Rename(meta, meta+".backup"); err != nil {
		t.Fatal(err)
	}
	mustData(t, call(t, handler, "projects.updateStage", p["id"], "shooting"))
	raw, err := os.ReadFile(meta)
	var restored Project
	if err != nil || json.Unmarshal(raw, &restored) != nil || restored.ID != p["id"] ||
		restored.Stage != "shooting" || restored.Title != "旧项目" {
		t.Fatalf("missing metadata not safely regenerated: %s %v", raw, err)
	}
}
