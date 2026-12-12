package api

import (
	"database/sql"
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
)

func TestStudioRestoreChecksBothScriptsAndKeepsRecoverableBackup(t *testing.T) {
	for _, scenario := range []string{"restore", "new-main", "new-timestamp", "changed-preview", "backup-not-indexed"} {
		t.Run(scenario, func(t *testing.T) {
			handler, root := newTestServer(t)
			project := createProjectViaAPI(t, handler, "创作室")
			id := project["id"].(string)
			target := "🚲旧版本"
			current := "新稿，尚未单独留版本。"
			first := mustData(t, call(t, handler, "script.save", id, map[string]any{"content": target, "forceSnapshot": true}))
			rel := first["version"].(map[string]any)["relPath"].(string)
			latest := mustData(t, call(t, handler, "script.save", id, map[string]any{"content": current}))
			preview := map[string]any{"content": target, "updatedAt": latest["updatedAt"]}
			expected := current
			switch scenario {
			case "new-main":
				expected = "另一处刚更新的稿"
				// Even a timestamp collision must not authorize replacing different text.
				latest = mustData(t, call(t, handler, "script.save", id, map[string]any{"content": expected}))
				preview["updatedAt"] = latest["updatedAt"]
			case "new-timestamp":
				preview["updatedAt"] = "2021-02-03T04:05:06.000Z"
			case "changed-preview":
				path := filepath.Join(root, "projects", project["folderRelPath"].(string), rel)
				if err := os.WriteFile(path, []byte("预览后发生变化"), 0644); err != nil {
					t.Fatal(err)
				}
			case "backup-not-indexed":
				db, err := sql.Open("sqlite", filepath.Join(root, "mediadesk.db"))
				if err != nil {
					t.Fatal(err)
				}
				defer db.Close()
				if _, err = db.Exec(`CREATE TRIGGER reject_restore BEFORE INSERT ON script_versions WHEN NEW.label='恢复历史前备份' BEGIN SELECT RAISE(ABORT, 'fixture'); END`); err != nil {
					t.Fatal(err)
				}
			}
			result := call(t, handler, "script.applyVersion", id, rel, current, preview)
			if scenario == "restore" {
				data := mustData(t, result)
				expected = target
				var rows []struct{ Label, RelPath string }
				history := call(t, handler, "script.versions", id)
				if err := json.Unmarshal(history.Data, &rows); err != nil {
					t.Fatal(err)
				}
				found := false
				for _, row := range rows {
					if row.Label != "恢复历史前备份" || row.RelPath != data["backupRelPath"] {
						continue
					}
					var saved string
					read := call(t, handler, "script.readVersion", id, row.RelPath)
					if json.Unmarshal(read.Data, &saved) == nil && saved == current {
						found = true
					}
				}
				if !found {
					t.Fatal("the recoverable pre-restore manuscript is missing")
				}
			} else if result.OK {
				t.Fatal("unsafe restore was accepted")
			}
			if got := mustData(t, call(t, handler, "script.read", id))["content"]; got != expected {
				t.Fatalf("main = %v; want %v", got, expected)
			}
		})
	}
}

func TestStudioSaveChecksExactBaseEvenAtSameTimestamp(t *testing.T) {
	handler, _ := newTestServer(t)
	id := createProjectViaAPI(t, handler, "短间隔保存")["id"].(string)
	value := mustData(t, call(t, handler, "script.save", id, map[string]any{"content": "最新稿"}))
	result := call(t, handler, "script.save", map[string]any{
		"projectId": id, "content": "编辑中的稿件", "expectedContent": "过期的底稿", "expectedUpdatedAt": value["updatedAt"],
	})
	if result.OK || result.Error == nil || result.Error.Code != "ERR_CONFLICT" {
		t.Fatalf("missing exact-base conflict: %+v", result)
	}
	if got := mustData(t, call(t, handler, "script.read", id))["content"]; got != "最新稿" {
		t.Fatalf("overwrote concurrent edit: %v", got)
	}
}
