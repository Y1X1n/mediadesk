package api

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"

	"mediadesk-go/internal/ai"
	"mediadesk-go/internal/analytics"
	"mediadesk-go/internal/collectors"
	"mediadesk-go/internal/store"
)

func mustData(t *testing.T, env envelope) map[string]any {
	t.Helper()
	if !env.OK {
		t.Fatalf("call failed: %+v", env.Error)
	}
	var out map[string]any
	_ = jsonUnmarshal(env.Data, &out)
	return out
}

func jsonUnmarshal(data []byte, v any) error {
	return json.Unmarshal(data, v)
}

func newTestServer(t *testing.T) (http.Handler, string) {
	t.Helper()
	workspace := t.TempDir()
	userData := t.TempDir()
	st, err := store.Open(workspace)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st.Close() })
	srv := &Server{
		Store: st, Secrets: store.NewSecrets(userData), UserDataDir: userData, Version: "test",
		Collector: collectors.NewService(st, store.NewSecrets(userData), userData),
		Analytics: analytics.New(st),
	}
	aiSvc := ai.NewService(st, srv.Secrets, userData)
	aiSvc.Host = ai.HostFuncs{
		RenderWechat: srv.AIRenderWechat, ExportPlatform: srv.AIExportPlatform,
		Transcribe: srv.AITranscribe,
	}
	srv.AI = aiSvc
	return srv.Handler(), workspace
}

func TestProjectsScriptLifecycle(t *testing.T) {
	handler, workspace := newTestServer(t)
	env := call(t, handler, "projects.create", map[string]any{"title": "测试项目", "goal": "目标"})
	project := mustData(t, env)
	id, _ := project["id"].(string)
	folderRel, _ := project["folderRelPath"].(string)
	if id == "" || folderRel == "" {
		t.Fatalf("project missing id/folder: %v", project)
	}
	if _, err := os.Stat(filepath.Join(workspace, "projects", folderRel, "project.json")); err != nil {
		t.Fatalf("project.json not written: %v", err)
	}

	env = call(t, handler, "script.save", id, map[string]any{
		"content": "# 第一版文案", "origin": "human",
	})
	saved := mustData(t, env)
	if saved["saved"] != true {
		t.Fatalf("script save not saved: %v", saved)
	}
	env = call(t, handler, "script.read", id)
	read := mustData(t, env)
	if read["content"] != "# 第一版文案" {
		t.Fatalf("script read mismatch: %v", read)
	}

	// frontend single-object form ({projectId, content, ...}) must work too
	env = call(t, handler, "script.save", map[string]any{
		"projectId": id, "content": "# 单对象表单", "origin": "human", "label": "人工保存",
	})
	saved = mustData(t, env)
	if saved["saved"] != true {
		t.Fatalf("single-object script save not saved: %v", saved)
	}
	env = call(t, handler, "script.read", id)
	if read = mustData(t, env); read["content"] != "# 单对象表单" {
		t.Fatalf("single-object read mismatch: %v", read)
	}

	// stale expectedUpdatedAt -> conflict, not saved
	env = call(t, handler, "script.save", id, map[string]any{
		"content": "覆盖", "expectedUpdatedAt": "2020-01-01T00:00:00.000Z",
	})
	conflict := mustData(t, env)
	if conflict["saved"] != false {
		t.Fatalf("expected conflict, got %v", conflict)
	}

	// forced snapshot version then apply
	env = call(t, handler, "script.save", id, map[string]any{
		"content": "# 第二版", "origin": "ai", "label": "AI改写", "forceSnapshot": true,
	})
	_ = mustData(t, env)
	env = call(t, handler, "script.versions", id)
	if !env.OK {
		t.Fatalf("versions: %+v", env.Error)
	}
	var versions []map[string]any
	_ = jsonUnmarshal(env.Data, &versions)
	if len(versions) == 0 {
		t.Fatal("expected at least one version")
	}
	relPath := ""
	for _, v := range versions {
		if v["label"] == "AI改写" {
			relPath, _ = v["relPath"].(string)
		}
	}
	if relPath == "" {
		t.Fatalf("AI改写 version not found: %v", versions)
	}
	env = call(t, handler, "script.applyVersion", id, map[string]any{"relPath": relPath})
	_ = env
	// positional form used by the bridge is (id, relPath)
	env = call(t, handler, "script.applyVersion", id, relPath)
	applied := mustData(t, env)
	if applied["saved"] != true {
		t.Fatalf("applyVersion not saved: %v", applied)
	}
	env = call(t, handler, "script.read", id)
	if got := mustData(t, env)["content"]; got != "# 第二版" {
		t.Fatalf("after apply content = %v", got)
	}
}

func TestNewsRefreshDedupAndSendToShortCopy(t *testing.T) {
	handler, workspace := newTestServer(t)
	rss := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("content-type", "application/rss+xml")
		_, _ = w.Write([]byte(`<?xml version="1.0"?><rss version="2.0"><channel><title>测试源</title>
<item><title>热点一</title><link>https://example.com/a1</link><description>摘要一</description><pubDate>Mon, 01 Dec 2025 08:00:00 GMT</pubDate></item>
<item><title>热点二</title><link>https://x.com/test/status/1001</link><description>摘要二</description><pubDate>Tue, 02 Dec 2025 08:00:00 GMT</pubDate></item>
</channel></rss>`))
	}))
	defer rss.Close()

	env := call(t, handler, "news.upsertFeed", map[string]any{"name": "测试源", "url": rss.URL})
	feed := mustData(t, env)
	feedID, _ := feed["id"].(string)

	env = call(t, handler, "news.refresh")
	result := mustData(t, env)
	if result["newItems"] != float64(2) {
		t.Fatalf("first refresh newItems = %v", result)
	}
	env = call(t, handler, "news.refresh")
	result = mustData(t, env)
	if result["newItems"] != float64(0) {
		t.Fatalf("second refresh must dedupe, newItems = %v", result)
	}
	_ = feedID
	env = call(t, handler, "news.items", map[string]any{"limit": 10})
	if !env.OK {
		t.Fatalf("news.items: %+v", env.Error)
	}
	var items []map[string]any
	_ = jsonUnmarshal(env.Data, &items)
	if len(items) != 2 {
		t.Fatalf("items len=%d", len(items))
	}
	firstID, _ := items[0]["id"].(string)
	otherID, _ := items[1]["id"].(string)
	if items[0]["editorialPlatform"] != "x" || items[1]["editorialPlatform"] != nil {
		t.Fatalf("wrong item actions: %v", items)
	}
	before := call(t, handler, "projects.list")
	if r := call(t, handler, "news.sendToShortCopy", otherID); r.OK || r.Error.Code != "ERR_INVALID_ARGUMENT" {
		t.Fatal("out-of-scope news should remain readable but not start a new project")
	}
	if after := call(t, handler, "projects.list"); !before.OK || !after.OK || string(before.Data) != string(after.Data) {
		t.Fatal("denied news item changed the project list")
	}
	env = call(t, handler, "news.sendToShortCopy", firstID)
	sent := mustData(t, env)
	projectID, _ := sent["projectId"].(string)
	if projectID == "" {
		t.Fatalf("sendToShortCopy no project: %v", sent)
	}
	// project folder + script must exist on disk
	found := false
	_ = filepath.Walk(filepath.Join(workspace, "projects"), func(path string, info os.FileInfo, err error) error {
		if err == nil && info.Name() == "script.md" {
			data, _ := os.ReadFile(path)
			if len(data) > 0 {
				found = true
			}
		}
		return nil
	})
	if !found {
		t.Fatal("short-copy project script.md not written")
	}
}

func TestRadarTopicsAnglesCreators(t *testing.T) {
	handler, _ := newTestServer(t)

	// radar importText + toggleStar
	env := call(t, handler, "radar.importText", map[string]any{"text": "参考正文第一行\n第二行内容", "url": "https://example.com/ref1"})
	ref := mustData(t, env)
	refID, _ := ref["id"].(string)
	if ref["title"] != "参考正文第一行" {
		t.Fatalf("importText title = %v", ref["title"])
	}
	env = call(t, handler, "radar.toggleStar", map[string]any{"id": refID})
	if mustData(t, env)["isStarred"] != true {
		t.Fatal("toggleStar did not star")
	}

	// radar CSV import with one bad row
	csvText := "标题,链接,播放,点赞\n好作品,https://example.com/v1,1.2万,300\n,https://example.com/bad,10,1\n"
	env = call(t, handler, "radar.importCsv", csvText)
	stats := mustData(t, env)
	if stats["inserted"] != float64(1) {
		t.Fatalf("csv inserted = %v (%v)", stats["inserted"], stats)
	}

	// topics collect + assign + list
	env = call(t, handler, "topics.createCollection", map[string]any{"name": "开年选题"})
	collection := mustData(t, env)
	collectionID, _ := collection["id"].(string)
	env = call(t, handler, "topics.assign", map[string]any{"referenceId": refID, "collectionId": collectionID})
	if !env.OK {
		t.Fatalf("topics.assign: %+v", env.Error)
	}
	env = call(t, handler, "topics.list", "all")
	if !env.OK {
		t.Fatalf("topics.list: %+v", env.Error)
	}
	var topicItems []map[string]any
	_ = jsonUnmarshal(env.Data, &topicItems)
	found := false
	for _, item := range topicItems {
		if item["id"] == refID {
			found = true
		}
	}
	if !found {
		t.Fatal("topics.list missing assigned reference")
	}

	// angles + createProject
	env = call(t, handler, "angles.create", map[string]any{
		"statement": "从门店日常切入的共鸣角度", "referenceId": refID,
	})
	angle := mustData(t, env)
	angleID, _ := angle["id"].(string)
	env = call(t, handler, "angles.createProject", map[string]any{"angleId": angleID, "title": "角度项目"})
	project := mustData(t, env)
	if project["sourceAngleId"] != angleID {
		t.Fatalf("angle project sourceAngleId = %v", project["sourceAngleId"])
	}

	// creators manual + CSV works import + detail overview
	env = call(t, handler, "creators.addManual", map[string]any{
		"platform": "douyin", "name": "测试博主", "profileUrl": "https://www.douyin.com/user/MS4wLjABAAAA",
	})
	creator := mustData(t, env)
	creatorID, _ := creator["id"].(string)
	worksCsv := "id,标题,链接,播放,点赞,评论,收藏\n" +
		"111,作品一,https://www.douyin.com/video/111,1000,100,10,20\n" +
		"222,作品二,https://www.douyin.com/video/222,3000,300,30,60\n"
	env = call(t, handler, "creators.importWorksCsv", map[string]any{"id": creatorID, "text": worksCsv})
	importResult := mustData(t, env)
	if importResult["inserted"] != float64(2) {
		t.Fatalf("works import = %v", importResult)
	}
	env = call(t, handler, "creators.detail", map[string]any{"id": creatorID, "metric": "views"})
	detail := mustData(t, env)
	overview, _ := detail["overview"].(map[string]any)
	if overview == nil || overview["median"] != float64(2000) {
		t.Fatalf("overview median wrong: %v", detail["overview"])
	}
}
