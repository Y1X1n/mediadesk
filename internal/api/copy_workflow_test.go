package api

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestCopyRepairsOnlyVisibleHitsAndUndo(t *testing.T) {
	h, _ := newTestServer(t)
	id := createProjectViaAPI(t, h, "合规修复")["id"].(string)
	original := "🚲保证收益。点赞关注。7天见效。"
	mustData(t, call(t, h, "script.save", id, map[string]any{"content": original}))
	fix := func(ids ...string) envelope {
		return call(t, h, "copy.applyFixes", map[string]any{"projectId": id, "content": original, "fixIds": ids})
	}
	if fix("c2").OK || fix("missing", "c1").OK {
		t.Fatal("advice must not be pasted into a script")
	}
	result := mustData(t, fix("c1"))
	if result["applied"] != float64(1) || result["content"] != "🚲保证收益。7天见效。" {
		t.Fatalf("unexpected changes: %v", result)
	}
	if fix("c0").OK {
		t.Fatal("reapplying an out-of-date selection changed the script")
	}
	history := call(t, h, "script.versions", id)
	if !strings.Contains(string(history.Data), "合规修复前备份") {
		t.Fatalf("missing backup: %s", history.Data)
	}
	path := result["backupRelPath"]
	if call(t, h, "script.applyVersion", id, path, "stale").OK {
		t.Fatal("stale undo succeeded")
	}
	mustData(t, call(t, h, "script.applyVersion", id, path, result["content"]))
	if got := mustData(t, call(t, h, "script.read", id))["content"]; got != original {
		t.Fatalf("undo: %v", got)
	}
}

// A temporary chat service, never a user's configured provider.
func syntheticCopyProvider(t *testing.T, h http.Handler, before func(string)) {
	t.Helper()
	fake := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		data, _ := io.ReadAll(r.Body)
		prompt := string(data)
		before(prompt)
		answer := "{}"
		switch {
		case strings.Contains(prompt, "爆款评审"):
			answer = `{"dimensions":{"hookPower":{"score":17},"infoDensity":{"score":18},"emotionArc":{"score":17},"oralFluency":{"score":17},"conversionCta":{"score":19}}}`
		case strings.Contains(prompt, "拍摄执行稿"):
			answer = `{"teleprompter":"合成提词","shotList":"合成分镜"}`
		case strings.Contains(prompt, "资深短视频编导"):
			answer = "合成优化稿。"
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{"choices": []any{map[string]any{"message": map[string]any{"role": "assistant", "content": answer}}}})
	}))
	t.Cleanup(fake.Close)
	mustData(t, call(t, h, "settings.saveCustomProviders", []map[string]any{{"id": "copytest", "name": "Local test", "baseUrl": fake.URL, "modelIds": []string{"synthetic"}}}))
	mustData(t, call(t, h, "settings.saveKey", map[string]any{"providerId": "copytest", "key": "offline-test-only"}))
	mustData(t, call(t, h, "settings.saveDefaults", map[string]any{"chat": map[string]any{"provider": "copytest", "id": "synthetic"}}))
}

func TestCopyFinalStateAndArtifactsFollowCurrentText(t *testing.T) {
	h, _ := newTestServer(t)
	syntheticCopyProvider(t, h, func(string) {})
	id := createProjectViaAPI(t, h, "定稿")["id"].(string)
	source := "🚲保证收益。"
	mustData(t, call(t, h, "script.save", id, map[string]any{"content": source}))
	checked := mustData(t, call(t, h, "copy.scan", map[string]any{"projectId": id, "text": source, "useAi": true}))
	if checked["aiUsed"] != false || len(checked["hits"].([]any)) != 1 {
		t.Fatal("malformed AI review discarded a local hit")
	}
	mustData(t, call(t, h, "copy.score", id, source))
	mustData(t, call(t, h, "copy.setStep", id, "final", source))
	mustData(t, call(t, h, "writing.prepDocs", id, source))
	state := mustData(t, call(t, h, "copy.state", id))
	if state["step"] != "final" || state["viralScore"].(map[string]any)["totalScore"] != float64(88) || mustData(t, call(t, h, "writing.readPrepDocs", id))["current"] != true {
		t.Fatalf("not persisted: %v", state)
	}
	mustData(t, call(t, h, "script.save", id, map[string]any{"content": "已修改稿件"}))
	if call(t, h, "copy.setStep", id, "final", source).OK {
		t.Fatal("old approval accepted")
	}
	state = mustData(t, call(t, h, "copy.state", id))
	if state["step"] != "input" || state["viralScore"] != nil || state["compliance"] != nil || mustData(t, call(t, h, "writing.readPrepDocs", id))["current"] != false {
		t.Fatal("old analysis or shooting notes survived a source change")
	}
}

func TestCopyLateResultsDoNotOverwriteOrGradeAnotherScript(t *testing.T) {
	for _, method := range []string{"copy.score", "copy.optimize", "writing.prepDocs"} {
		t.Run(method, func(t *testing.T) {
			h, root := newTestServer(t)
			project := createProjectViaAPI(t, h, "晚回包")
			id := project["id"].(string)
			dir := filepath.Join(root, "projects", project["folderRelPath"].(string))
			mustData(t, call(t, h, "script.save", id, map[string]any{"content": "原稿"}))
			syntheticCopyProvider(t, h, func(string) {
				if err := os.WriteFile(filepath.Join(dir, "script.md"), []byte("更新稿件"), 0644); err != nil {
					t.Error(err)
				}
			})
			if call(t, h, method, id, "原稿").OK {
				t.Fatal("late response accepted")
			}
			if mustData(t, call(t, h, "script.read", id))["content"] != "更新稿件" || mustData(t, call(t, h, "copy.state", id))["viralScore"] != nil {
				t.Fatal("lost update or stale score")
			}
			for _, file := range []string{"teleprompter.md", "shot_list.md"} {
				if _, err := os.Stat(filepath.Join(dir, file)); !os.IsNotExist(err) {
					t.Fatalf("unexpected stale artifact %s", file)
				}
			}
		})
	}
}
