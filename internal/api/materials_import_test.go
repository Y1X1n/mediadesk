package api

import (
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestLwNoteToParsedRef(t *testing.T) {
	likes := int64(42)
	ref := lwNoteToParsedRef(lwNote{
		ID: "douyin:123", URL: "https://x/123", Title: "标题", Author: "作者",
		PublishedAt: "2026-12-01T00:00:00Z", Likes: &likes,
		Description: "英文描述", DescriptionZh: "中文描述",
		Category: "AI编程与应用", Source: "douyin", Cover: "https://img/c.jpg",
	}, "douyin")
	if ref.Source != "laowangba" || ref.SourceItemID == nil || *ref.SourceItemID != "douyin:123" {
		t.Fatalf("source/id: %+v", ref)
	}
	if ref.Platform != "douyin" || ref.Category != "AI编程与应用" || ref.ContentText != "中文描述" {
		t.Fatalf("platform/category/content: %+v", ref)
	}
	if ref.Likes == nil || *ref.Likes != 42 {
		t.Fatalf("likes: %v", ref.Likes)
	}
	// source 缺失时回退到数据集名，category 可由 types 首项补
	ref2 := lwNoteToParsedRef(lwNote{ID: "x1", Title: "t", Types: []string{"模型与推理"}}, "opensource")
	if ref2.Platform != "opensource" || ref2.Category != "模型与推理" {
		t.Fatalf("fallback: %+v", ref2)
	}
}

func writeLwFixture(t *testing.T) string {
	t.Helper()
	dir := t.TempDir()
	write := func(rel, content string) {
		p := filepath.Join(dir, rel)
		if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(p, []byte(content), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	write("material-feed/douyin.jsonl",
		`{"id":"douyin:1","url":"https://v/1","title":"Claude 教程","author":"A","publishedAt":"2026-12-01T00:00:00Z","likes":10,"collects":3,"comments":1,"category":"AI编程与应用","source":"douyin","description":"d1"}`+"\n"+
			`{"id":"douyin:2","url":"https://v/2","title":"剪辑技巧","author":"B","publishedAt":"2026-12-02T00:00:00Z","likes":99,"category":"AI剪辑与视频","source":"douyin","description":"d2"}`+"\n")
	write("material-feed/aigc.jsonl",
		`{"id":"douyin:1","url":"https://v/1","title":"Claude 教程","author":"A","publishedAt":"2026-12-01T00:00:00Z","likes":10,"category":"AI编程与应用","source":"douyin","description":"d1"}`+"\n")
	write("aihot/aihot-selected-7d.jsonl",
		`{"id":"aihot:1","url":"https://aihot.news/items/1","title":"AI 热点标题","author":"X","publishedAt":"2026-12-09T00:00:00Z","category":"industry","summary":"摘要一"}`+"\n")
	write("creators.json",
		`{"creators":[{"id":"douyin:u1","platform":"douyin","uid":"u1","name":"博主一","url":"https://dj/u1","avatar":"https://img/a.jpg","followers":1000,"totalLikes":9000,"totalWorks":3}],"works":[{"workId":"w1","creatorId":"douyin:u1","title":"作品一","url":"https://v/w1","cover":"https://img/w.jpg","publishedAt":"2026-12-01T00:00:00Z","likes":5,"collects":1,"comments":2}]}`)
	return dir
}

func TestMaterialsImportLaowangba(t *testing.T) {
	handler, _ := newTestServer(t)
	dir := writeLwFixture(t)

	env := call(t, handler, "materials.importLaowangba", map[string]any{
		"dir": dir, "parts": []string{"materials", "aihot", "creators"},
	})
	out := mustData(t, env)
	materials, _ := out["materials"].(map[string]any)
	douyin, _ := materials["douyin"].(map[string]any)
	if douyin["inserted"] != float64(2) {
		t.Fatalf("douyin stats: %v", douyin)
	}
	aigc, _ := materials["aigc"].(map[string]any)
	if aigc["assigned"] != float64(1) {
		t.Fatalf("aigc stats (应把已存在条目加入收藏夹): %v", aigc)
	}
	aihot, _ := out["aihot"].(map[string]any)
	if combo, _ := aihot["aihot-selected-7d"].(map[string]any); combo["inserted"] != float64(1) {
		t.Fatalf("aihot stats: %v", aihot)
	}
	creators, _ := out["creators"].(map[string]any)
	if creators["creatorsInserted"] != float64(1) || creators["worksInserted"] != float64(1) {
		t.Fatalf("creators stats: %v", creators)
	}

	// 幂等：重复导入应为 updated/skipped，不新增重复行
	env2 := call(t, handler, "materials.importLaowangba", map[string]any{
		"dir": dir, "parts": []string{"materials", "aihot", "creators"},
	})
	out2 := mustData(t, env2)
	if m2, _ := out2["materials"].(map[string]any); m2 != nil {
		if d2, _ := m2["douyin"].(map[string]any); d2["inserted"] != float64(0) {
			t.Fatalf("second import douyin inserted=%v want 0 (%v)", d2["inserted"], d2)
		}
	}

	// radar.list 应能看到导入条目
	env3 := call(t, handler, "radar.list", map[string]any{})
	if !env3.OK {
		t.Fatalf("radar.list failed: %+v", env3.Error)
	}
	if !strings.Contains(string(env3.Data), "Claude 教程") {
		t.Fatalf("radar.list 未包含导入条目: %s", string(env3.Data)[:400])
	}

	// status
	env4 := call(t, handler, "materials.status", map[string]any{})
	st := mustData(t, env4)
	if st["aihotNewsItems"] != float64(1) || st["trackedCreators"] != float64(1) {
		t.Fatalf("status: %v", st)
	}
}

func TestMaterialsLocalizeCovers(t *testing.T) {
	handler, workspace := newTestServer(t)
	dir := t.TempDir()
	write := func(rel, content string) {
		p := filepath.Join(dir, rel)
		if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(p, []byte(content), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	// 条目 douyin:1/douyin:2（远程封面）+ 对应已存档封面文件
	write("material-feed/douyin.jsonl",
		`{"id":"douyin:1","url":"https://v/1","title":"带封面","author":"A","source":"douyin","cover":"https://img/remote1.jpg"}`+"\n"+
			`{"id":"douyin:2","url":"https://v/2","title":"无存档封面","author":"B","source":"douyin","cover":"https://img/remote2.jpg"}`+"\n")
	write("covers/douyin/douyin_1.jpg", "FAKE-JPEG-1")
	// 同 id 在子集目录也有一份（应优先 platform 同名数据集 douyin）
	write("covers/lowfan/douyin_1.jpg", "FAKE-JPEG-LOWFAN")

	env := call(t, handler, "materials.importLaowangba", map[string]any{
		"dir": dir, "parts": []string{"materials"},
	})
	if !env.OK {
		t.Fatalf("import materials: %+v", env.Error)
	}
	env = call(t, handler, "materials.localizeCovers", map[string]any{"dir": dir})
	if !env.OK {
		t.Fatalf("localizeCovers: %+v", env.Error)
	}
	out := mustData(t, env)
	if out["copied"] != float64(2) {
		t.Fatalf("copied stats: %v", out)
	}
	if out["updated"] != float64(1) || out["unmatched"] != float64(1) {
		t.Fatalf("updated/unmatched: %v", out)
	}
	// 文件已拷入工作区
	copiedPath := filepath.Join(workspace, "collection", "covers", "douyin", "douyin_1.jpg")
	data, err := os.ReadFile(copiedPath)
	if err != nil || string(data) != "FAKE-JPEG-1" {
		t.Fatalf("copied file: %v %q", err, data)
	}
	// cover_url 已改写为同源本地路径（优先 douyin 数据集而非 lowfan）
	env2 := call(t, handler, "radar.list", map[string]any{})
	if !strings.Contains(string(env2.Data), "/media-covers/douyin/douyin_1.jpg") {
		t.Fatalf("cover_url not localized: %s", string(env2.Data)[:600])
	}
	// 同源静态服务直出文件
	req := httptest.NewRequest(http.MethodGet, "/media-covers/douyin/douyin_1.jpg", nil)
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK || rec.Body.String() != "FAKE-JPEG-1" {
		t.Fatalf("serve cover: code=%d body=%q", rec.Code, rec.Body.String())
	}
	if ct := rec.Header().Get("Content-Type"); ct != "image/jpeg" {
		t.Fatalf("content-type=%q", ct)
	}
	// 路径穿越被挡
	req = httptest.NewRequest(http.MethodGet, "/media-covers/../mediadesk.db", nil)
	rec = httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	if rec.Code == http.StatusOK {
		t.Fatalf("traversal must not serve files")
	}
	// 幂等：再跑一次 updated=0、alreadyLocal=1、不重复拷贝
	env3 := call(t, handler, "materials.localizeCovers", map[string]any{"dir": dir})
	out3 := mustData(t, env3)
	if out3["updated"] != float64(0) || out3["alreadyLocal"] != float64(1) || out3["copied"] != float64(0) {
		t.Fatalf("second localize stats: %v", out3)
	}
	// sanitize 规则与抓取端一致
	if got := sanitizeLwID("douyin:7714006945737235377"); got != "douyin_7714006945737235377" {
		t.Fatalf("sanitize colon: %q", got)
	}
}
