package api

import (
	"archive/zip"
	"bytes"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"mediadesk-go/internal/store"
)

func TestPublishPrepRequiresCurrentScript(t *testing.T) {
	h, workspace := newTestServer(t)
	p := createProjectViaAPI(t, h, "星桥项目")
	id := p["id"].(string)
	if call(t, h, "publish.exportPlatform", id, "douyin").OK {
		t.Fatal("empty manuscript should not produce a pack")
	}
	for _, content := range []string{"正文甲", "正文乙"} {
		mustData(t, call(t, h, "script.save", id, map[string]any{"content": content}))
	}
	// A stale preview can't be forced into an export through a markdown override.
	stale := map[string]any{"projectId": id, "markdown": "正文甲", "expectedScript": "正文甲"}
	for _, response := range []envelope{
		call(t, h, "publish.exportHtml", stale),
		call(t, h, "publish.exportPlatform", id, "douyin", "正文甲"),
	} {
		if response.OK || response.Error == nil || !strings.Contains(response.Error.Message, "正文发生变化") {
			t.Fatalf("expected version conflict: %+v", response)
		}
	}
	dir := filepath.Join(workspace, "projects", p["folderRelPath"].(string), "exports")
	if files, err := os.ReadDir(dir); len(files) != 0 || err != nil && !os.IsNotExist(err) {
		t.Fatalf("failed action wrote exports: %v, %v", files, err)
	}
	if e := call(t, h, "publish.records", map[string]any{"projectId": id}); !e.OK || string(e.Data) != "[]" {
		t.Fatalf("unexpected export record: %s", e.Data)
	}
}

func TestPublishPrepVisibleTitleMatchesClipboard(t *testing.T) {
	h, _ := newTestServer(t)
	id := createProjectViaAPI(t, h, "原项目")["id"].(string)
	body := "# 第一版\n\n正文。\n\n# 章节标题"
	mustData(t, call(t, h, "script.save", id, map[string]any{"content": body}))
	result := mustData(t, call(t, h, "publish.render", map[string]any{"projectId": id, "title": "新版 & 测试", "digest": "当前摘要"}))
	html, plain := result["htmlBody"].(string), result["plainText"].(string)
	if !strings.Contains(html, "新版 &amp; 测试") || !strings.Contains(plain, "新版 & 测试") || strings.Contains(html+plain, "第一版") || !strings.Contains(html, "章节标题") || result["digest"] != "当前摘要" {
		t.Fatalf("visible title does not match publication metadata: %v", result)
	}
	if current := mustData(t, call(t, h, "script.read", id)); current["content"] != body {
		t.Fatal("preview changed the manuscript")
	}
}

func TestPublishPrepDistinctAndReadableBundles(t *testing.T) {
	h, workspace := newTestServer(t)
	p := createProjectViaAPI(t, h, strings.Repeat("🚲", 35))
	id, folder := p["id"].(string), filepath.Join(workspace, "projects", p["folderRelPath"].(string))
	want := map[string]string{}
	for i := 0; i < 3; i++ {
		body := fmt.Sprintf("第%d版正文。", i)
		mustData(t, call(t, h, "script.save", id, map[string]any{"content": body}))
		article := mustData(t, call(t, h, "publish.exportHtml", map[string]any{"projectId": id, "expectedScript": body}))
		pack := mustData(t, call(t, h, "publish.exportPlatform", id, "douyin", body))
		if title := pack["adaptation"].(map[string]any)["title"]; title != strings.Repeat("🚲", 30) {
			t.Fatalf("wrong per-platform title: %v", title)
		}
		for _, r := range []map[string]any{article, pack} {
			want[r["zipRelPath"].(string)] = body
		}
	}
	if len(want) != 6 {
		t.Fatalf("same-second export path collision: %v", want)
	}
	for rel, body := range want {
		z, err := zip.OpenReader(filepath.Join(folder, rel))
		if err != nil {
			t.Fatal(err)
		}
		found := false
		for _, entry := range z.File {
			f, err := entry.Open()
			if err != nil {
				t.Fatal(err)
			}
			b, err := io.ReadAll(f)
			f.Close()
			if err != nil {
				t.Fatal(err)
			}
			disk, err := os.ReadFile(filepath.Join(folder, strings.TrimSuffix(rel, ".zip"), entry.Name))
			if err != nil || !bytes.Equal(disk, b) {
				t.Fatalf("ZIP/directory mismatch %s %v", entry.Name, err)
			}
			if entry.Name == "index.html" || entry.Name == "summary.txt" {
				found = bytes.Contains(b, []byte(body))
			}
		}
		z.Close()
		if !found {
			t.Fatalf("missing or overwritten body in %s", rel)
		}
	}
}

func TestPublishPrepBundleFailureCleanup(t *testing.T) {
	dir := t.TempDir()
	// A file/directory collision fails regardless of the map iteration order.
	_, err := writePublishBundle(dir, "wechat", map[string][]byte{"images": {}, "images/a.png": {1}})
	if err == nil {
		t.Fatal("incomplete ZIP reported success")
	}
	if entries, err := os.ReadDir(filepath.Join(dir, "exports")); err != nil || len(entries) > 0 {
		t.Fatalf("partial output remained: %v %v", entries, err)
	}
}

func TestPublishPrepSelectedCoverAndVideoInventory(t *testing.T) {
	st, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	s := &Server{Store: st, Secrets: store.NewSecrets(t.TempDir())}
	h := s.Handler()
	id := createProjectViaAPI(t, h, "甲")["id"].(string)
	other := createProjectViaAPI(t, h, "乙")["id"].(string)
	project, err := s.getProject(id)
	if err != nil {
		t.Fatal(err)
	}
	dir, err := s.projectDir(project.FolderRelPath)
	if err != nil {
		t.Fatal(err)
	}
	for _, row := range []struct{ asset, projectID, kind string }{
		{"first", id, "image"}, {"selected", id, "cover"}, {"foreign", other, "image"}, {"missing", id, "cover"}, {"video", id, "video"},
	} {
		name := row.asset + ".png"
		if row.kind == "video" {
			name = "fixture.mp4"
		}
		_, err = st.DB.Exec("INSERT INTO media_assets (id,project_id,kind,filename,rel_path,duration_ms,meta_json,created_at) VALUES (?,?,?,?,?,12600,'{}',?)", row.asset, row.projectID, row.kind, name, name, store.NowISO())
		if err != nil {
			t.Fatal(err)
		}
		if row.asset != "missing" {
			base := dir
			if row.projectID != id {
				owner, err := s.getProject(row.projectID)
				if err != nil {
					t.Fatal(err)
				}
				base, err = s.projectDir(owner.FolderRelPath)
				if err != nil {
					t.Fatal(err)
				}
			}
			if err = os.WriteFile(filepath.Join(base, name), []byte(row.asset), 0o600); err != nil {
				t.Fatal(err)
			}
		}
	}
	if file, err := s.selectedWechatCover(project, "selected"); err != nil || file != filepath.Join(dir, "selected.png") {
		t.Fatalf("selected cover ignored: %q %v", file, err)
	}
	for _, bad := range []string{"", "missing", "foreign", "video"} {
		if _, err := s.selectedWechatCover(project, bad); err == nil {
			t.Fatalf("accepted invalid cover %q", bad)
		}
	}
	result := mustData(t, call(t, h, "publish.prepareVideo", id))
	videos := result["videos"].([]any)
	if len(videos) != 1 || videos[0].(map[string]any)["durationMs"] != float64(12600) {
		t.Fatalf("bad video inventory: %v", videos)
	}
}
