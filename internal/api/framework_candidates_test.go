package api

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"mediadesk-go/internal/ai"
	"mediadesk-go/internal/store"
)

type frameworkFixture struct {
	s                  *Server
	h                  http.Handler
	raw                map[string]any
	id, file, original string
}

func newFrameworkFixture(t *testing.T, delay func()) frameworkFixture {
	t.Helper()
	st, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st.Close() })
	home := t.TempDir()
	secrets := store.NewSecrets(home)
	srv := &Server{Store: st, Secrets: secrets, UserDataDir: home, AI: ai.NewService(st, secrets, home)}
	handler := srv.Handler()
	model := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if delay != nil {
			delay()
		}
		variants := []map[string]string{}
		for _, name := range []string{"甲", "乙", "丙"} {
			variants = append(variants, map[string]string{"label": name, "fullText": name + strings.Repeat("合成内容", 20)})
		}
		content, _ := json.Marshal(map[string]any{"versions": variants})
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{"choices": []any{map[string]any{"message": map[string]any{"role": "assistant", "content": string(content)}}}})
	}))
	t.Cleanup(model.Close)
	for name, params := range map[string]any{
		"settings.saveCustomProviders": []any{map[string]any{"id": "synthetic", "name": "本机测试", "baseUrl": model.URL, "modelIds": []string{"model"}}},
		"settings.saveKey":             map[string]any{"providerId": "synthetic", "key": "fixture-only"},
		"settings.saveDefaults":        map[string]any{"chat": map[string]string{"provider": "synthetic", "id": "model"}},
	} {
		if result := call(t, handler, name, params); !result.OK {
			t.Fatalf("%s: %+v", name, result.Error)
		}
	}
	template := mustData(t, call(t, handler, "frameworks.create", validFrameworkInput()))
	project := createProjectViaAPI(t, handler, "模板项目")
	id := project["id"].(string)
	original := "初始主稿"
	mustData(t, call(t, handler, "script.save", id, map[string]any{"content": original}))
	raw := map[string]any{"projectId": id, "frameworkId": template["id"], "facts": map[string]string{"case": "合成案例", "numbers": "一次"}}
	return frameworkFixture{srv, handler, raw, id, filepath.Join(st.WorkspaceRoot, "projects", project["folderRelPath"].(string), "script.md"), original}
}

func (f frameworkFixture) prepare(t *testing.T) map[string]any {
	t.Helper()
	preview := mustData(t, call(t, f.h, "frameworks.generate", f.raw))
	if len(preview["versions"].([]any)) != 3 {
		t.Fatal("expected 3 candidates")
	}
	return map[string]any{"projectId": f.id, "frameworkId": f.raw["frameworkId"], "previewId": preview["previewId"], "choice": 1, "confirmed": true}
}

func (f frameworkFixture) check(t *testing.T, want string, count, used int) {
	t.Helper()
	disk, err := os.ReadFile(f.file)
	if err != nil || string(disk) != want {
		t.Fatalf("main script changed: %v %q", err, disk)
	}
	var rows int
	if err = f.s.Store.DB.QueryRow("SELECT count(*) FROM script_versions WHERE project_id=?", f.id).Scan(&rows); err != nil || rows != count {
		t.Fatalf("version rows %v %d, expected %d", err, rows, count)
	}
	files, err := os.ReadDir(filepath.Join(filepath.Dir(f.file), "versions"))
	if err != nil || len(files) != count {
		t.Fatalf("version files %v %d, expected %d", err, len(files), count)
	}
	if fw, err := f.s.getFramework(f.raw["frameworkId"].(string)); err != nil || fw.UsageCount != used {
		t.Fatalf("usage %v %d", err, fw.UsageCount)
	}
}

func TestFrameworkApplyChecksExactDiskAndTarget(t *testing.T) {
	f := newFrameworkFixture(t, nil)
	input := f.prepare(t)
	f.check(t, f.original, 1, 0)
	for field, value := range map[string]any{"confirmed": false, "choice": 1.5, "previewId": "other", "projectId": "other", "frameworkId": "other"} {
		valid := input[field]
		input[field] = value
		if result := call(t, f.h, "frameworks.apply", input); result.OK {
			t.Fatalf("accepted %s mismatch", field)
		}
		input[field] = valid
	}
	details, err := os.Stat(f.file)
	if err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(f.file, []byte("同秒外改"), 0644); err != nil {
		t.Fatal(err)
	}
	if err = os.Chtimes(f.file, details.ModTime(), details.ModTime()); err != nil {
		t.Fatal(err)
	}
	if result := call(t, f.h, "frameworks.apply", input); result.OK || result.Error.Code != "ERR_CONFLICT" {
		t.Fatalf("stale preview accepted: %+v", result)
	}
	f.check(t, "同秒外改", 1, 0)
}

func TestFrameworkCandidateOneWinnerAndAtomicRetry(t *testing.T) {
	f := newFrameworkFixture(t, nil)
	obsolete := f.prepare(t)
	current := f.prepare(t)
	if result := call(t, f.h, "frameworks.apply", obsolete); result.OK {
		t.Fatal("superseded preview")
	}
	_, err := f.s.Store.DB.Exec(`CREATE TRIGGER fail_usage BEFORE UPDATE OF usage_count ON copy_frameworks BEGIN SELECT RAISE(ABORT, 'synthetic failure'); END;`)
	if err != nil {
		t.Fatal(err)
	}
	if result := call(t, f.h, "frameworks.apply", current); result.OK {
		t.Fatal("database rejection reported success")
	}
	f.check(t, f.original, 1, 0)
	if _, err = f.s.Store.DB.Exec("DROP TRIGGER fail_usage"); err != nil {
		t.Fatal(err)
	}
	replies := make(chan envelope, 5)
	for i := 0; i < cap(replies); i++ {
		go func() { replies <- call(t, f.h, "frameworks.apply", current) }()
	}
	wins := 0
	for i := 0; i < cap(replies); i++ {
		if (<-replies).OK {
			wins++
		}
	}
	if wins != 1 {
		t.Fatalf("%d successful writes", wins)
	}
	f.check(t, "乙"+strings.Repeat("合成内容", 20), 5, 1)
}

func TestFrameworkRequestDoesNotLockWhileWaitingForModel(t *testing.T) {
	entered, release := make(chan struct{}), make(chan struct{})
	var once, done sync.Once
	open := func() { done.Do(func() { close(release) }) }
	f := newFrameworkFixture(t, func() { once.Do(func() { close(entered); <-release }) })
	defer open()
	result := make(chan envelope, 1)
	go func() { result <- call(t, f.h, "frameworks.generate", f.raw) }()
	select {
	case <-entered:
	case <-time.After(5 * time.Second):
		t.Fatal("model not called")
	}
	updated := make(chan bool, 1)
	go func() {
		duplicate := call(t, f.h, "frameworks.generate", f.raw)
		edit := call(t, f.h, "script.save", f.id, map[string]any{"content": "稍后的人工稿"})
		updated <- !duplicate.OK && edit.OK
	}()
	select {
	case ok := <-updated:
		if !ok {
			t.Fatal("repeated model call or edit blocked")
		}
	case <-time.After(3 * time.Second):
		t.Fatal("script lock held during model generation")
	}
	open()
	if answer := <-result; answer.OK || answer.Error.Code != "ERR_CONFLICT" {
		t.Fatalf("stale candidate published: %+v", answer)
	}
	if text, err := os.ReadFile(f.file); err != nil || string(text) != "稍后的人工稿" {
		t.Fatalf("late model response overwrote text %v", err)
	}
}
