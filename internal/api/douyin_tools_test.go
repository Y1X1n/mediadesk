package api

import (
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"

	"mediadesk-go/internal/store"
)

func TestDouyinToolsStatusAndParse(t *testing.T) {
	st, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	srv := &Server{Store: st, Version: "test"}
	handler := srv.Handler()

	var gotURL string
	pv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/v1/health":
			_, _ = w.Write([]byte(`{"platforms":26,"status":"ok","version":"dev"}`))
		case "/api/v1/parse":
			gotURL = r.URL.Query().Get("url")
			if strings.Contains(gotURL, "bad") {
				w.WriteHeader(http.StatusUnprocessableEntity)
				_, _ = w.Write([]byte(`{"status":"error","error":{"code":"PARSE_FAILED","message":"解析失败，请确认链接或视频 ID 后重试"}}`))
				return
			}
			_, _ = w.Write([]byte(`{"status":"success","data":{"title":"测试标题","author":{"uid":"u1","name":"作者A","avatar":"https://a.example/a.jpg"},"video_url":"https://v.example/x.mp4","music_url":"","cover_url":"https://c.example/x.jpg","images":[{"url":"https://i.example/1.jpg"}]}}`))
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer pv.Close()
	t.Setenv("MEDIADESK_PARSE_VIDEO_URL", pv.URL)
	t.Setenv("MEDIADESK_DOUYIN_DL", filepath.Join(t.TempDir(), "missing-douyin-dl"))

	res := call(t, handler, "douyinTools.status", nil)
	if !res.OK {
		t.Fatalf("status failed: %+v", res.Error)
	}
	tools, _ := mustData(t, res)["tools"].([]any)
	if len(tools) != 2 {
		t.Fatalf("expected 2 tools, got %d", len(tools))
	}
	byID := map[string]map[string]any{}
	for _, raw := range tools {
		tool := raw.(map[string]any)
		byID[tool["id"].(string)] = tool
	}
	if byID["parse-video"]["available"] != true {
		t.Fatalf("parse-video should be available: %+v", tools)
	}
	if byID["douyin-dl"]["available"] != false {
		t.Fatalf("missing douyin-dl must be unavailable: %+v", byID["douyin-dl"])
	}

	parsed := call(t, handler, "douyinTools.parse", map[string]any{"url": "https://v.douyin.com/abcd/"})
	if !parsed.OK {
		t.Fatalf("parse failed: %+v", parsed.Error)
	}
	if gotURL != "https://v.douyin.com/abcd/" {
		t.Fatalf("url not forwarded: %q", gotURL)
	}
	data := mustData(t, parsed)
	if data["title"] != "测试标题" || data["authorName"] != "作者A" || data["authorUid"] != "u1" {
		t.Fatalf("parse result wrong: %+v", data)
	}
	if data["videoUrl"] != "https://v.example/x.mp4" || data["coverUrl"] != "https://c.example/x.jpg" {
		t.Fatalf("media urls wrong: %+v", data)
	}
	images, _ := data["images"].([]any)
	if len(images) != 1 || images[0] != "https://i.example/1.jpg" {
		t.Fatalf("images wrong: %+v", images)
	}

	if bad := call(t, handler, "douyinTools.parse", map[string]any{"url": "https://v.douyin.com/bad/"}); bad.OK {
		t.Fatalf("parse error must surface")
	}
	if empty := call(t, handler, "douyinTools.parse", map[string]any{}); empty.OK {
		t.Fatalf("missing url must be rejected")
	}
}

func fakeDouyinDL(t *testing.T, output string) string {
	t.Helper()
	dir := t.TempDir()
	path := filepath.Join(dir, "douyin-dl")
	script := "#!/bin/sh\nprintf '%s\\n' '" + strings.ReplaceAll(output, "'", "'\\''") + "'\n"
	if err := os.WriteFile(path, []byte(script), 0o755); err != nil {
		t.Fatal(err)
	}
	return path
}

func TestDouyinToolsHotWithFakeCLI(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("shell-script fake CLI is POSIX only")
	}
	st, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	srv := &Server{Store: st, Version: "test"}
	handler := srv.Handler()

	t.Setenv("MEDIADESK_DOUYIN_DL", fakeDouyinDL(t,
		`{"schema":1,"ok":true,"verb":"hot","version":"2.1.1","data":{"items":[{"rank":1,"word":"测试热榜","hot_value":123}]}}`))
	res := call(t, handler, "douyinTools.hot", map[string]any{"max": 5})
	if !res.OK {
		t.Fatalf("hot failed: %+v", res.Error)
	}
	data := mustData(t, res)
	if data["via"] != "douyin-dl" {
		t.Fatalf("via wrong: %+v", data)
	}
	items, _ := data["items"].([]any)
	if len(items) != 1 || items[0].(map[string]any)["word"] != "测试热榜" {
		t.Fatalf("hot items wrong: %+v", items)
	}

	t.Setenv("MEDIADESK_DOUYIN_DL", fakeDouyinDL(t,
		`{"schema":1,"ok":false,"verb":"hot","error":{"message":"登录已失效"}}`))
	if bad := call(t, handler, "douyinTools.hot", map[string]any{"max": 5}); bad.OK {
		t.Fatalf("hot failure must surface")
	}
}
