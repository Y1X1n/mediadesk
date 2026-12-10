package api

import (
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
