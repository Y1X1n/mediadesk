package api

import (
	"encoding/json"
	"strings"
	"testing"

	"mediadesk-go/internal/store"
)

func TestExtractReadableContent(t *testing.T) {
	paragraphs := ""
	for i := 0; i < 8; i++ {
		paragraphs += "<p>这是第" + string(rune('一'+i)) + "段正文，包含足够长的中文内容用于密度计算与择优测试，确保超过八十字阈值。</p>"
	}
	html := `<html><head><title>标题页</title>
	<meta property="og:title" content="OG 标题">
	<meta name="author" content="作者甲">
	<link rel="canonical" href="https://example.com/a">
	<script>var x = 1;</script></head>
	<body><nav>导航噪声</nav>
	<article><h2>小标题</h2>` + paragraphs + `</article>
	<footer>页脚噪声</footer></body></html>`
	page := extractReadableContent(html, "https://example.com/other")
	if page.Title != "OG 标题" {
		t.Fatalf("title=%q", page.Title)
	}
	if page.Author != "作者甲" {
		t.Fatalf("author=%q", page.Author)
	}
	if page.CanonicalURL != "https://example.com/a" {
		t.Fatalf("canonical=%q", page.CanonicalURL)
	}
	if strings.Contains(page.ContentMarkdown, "导航噪声") || strings.Contains(page.ContentMarkdown, "页脚噪声") || strings.Contains(page.ContentMarkdown, "var x") {
		t.Fatalf("noise leaked: %q", page.ContentMarkdown[:min(200, len(page.ContentMarkdown))])
	}
	if !strings.Contains(page.ContentMarkdown, "## 小标题") {
		t.Fatalf("markdown heading missing: %q", page.ContentMarkdown[:min(120, len(page.ContentMarkdown))])
	}
	if page.CharCount < 80 {
		t.Fatalf("charCount=%d", page.CharCount)
	}
	if page.Excerpt == "" {
		t.Fatal("excerpt empty")
	}

	// 指定容器优先：js_content 容器存在时应命中容器而非整 body 的噪声段
	html2 := `<html><body><div class="rich_media_content" id="js_content">` + paragraphs + `</div><p>容器外凑数字段落容器外凑数字段落容器外凑数字段落容器外凑数字段落容器外凑数字段落容器外凑数字段落容器外凑数字段落</p></body></html>`
	page2 := extractReadableContent(html2, "https://example.com/b")
	if !strings.Contains(page2.ContentMarkdown, "第一段正文") {
		t.Fatalf("js_content not extracted: %q", page2.ContentMarkdown[:min(120, len(page2.ContentMarkdown))])
	}
}

func TestResearchHandlersGuards(t *testing.T) {
	workspace := t.TempDir()
	userData := t.TempDir()
	st, err := store.Open(workspace)
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	srv := &Server{Store: st, Secrets: store.NewSecrets(userData), UserDataDir: userData, Version: "test"}
	handler := srv.Handler()

	// 默认配置
	env := call(t, handler, "research.config")
	if !env.OK {
		t.Fatalf("research.config: %+v", env.Error)
	}
	var cfg ResearchConfig
	_ = json.Unmarshal(env.Data, &cfg)
	if cfg.ChromiumEngine != "bing" || len(cfg.Order) != 2 {
		t.Fatalf("default config: %+v", cfg)
	}

	// 保存 searxng 配置后读回
	env = call(t, handler, "research.saveConfig", map[string]any{
		"searxngBaseUrl": "http://127.0.0.1:8888", "chromiumEngine": "baidu",
	})
	if !env.OK {
		t.Fatalf("research.saveConfig: %+v", env.Error)
	}
	env = call(t, handler, "research.config")
	cfg = ResearchConfig{}
	_ = json.Unmarshal(env.Data, &cfg)
	if cfg.SearxngBaseURL != "http://127.0.0.1:8888" || cfg.ChromiumEngine != "baidu" {
		t.Fatalf("saved config: %+v", cfg)
	}

	// 空查询拦截
	env = call(t, handler, "research.search", map[string]any{"query": "  "})
	if env.OK || env.Error == nil || env.Error.Code != "ERR_INVALID_ARGUMENT" {
		t.Fatalf("empty query: %+v", env.Error)
	}

	// searxng 后端指向未启动的本机端口 → 失败被记录为 attempt，最终 ERR_PROVIDER_REQUEST（不 panic、不假装成功）
	env = call(t, handler, "research.search", map[string]any{"query": "测试", "backend": "searxng"})
	if env.OK {
		t.Fatal("unreachable searxng must not succeed")
	}

	// 平台判定
	if platformOfResearchURL("https://www.douyin.com/video/1") != "douyin" {
		t.Fatal("douyin host")
	}
	if platformOfResearchURL("https://mp.weixin.qq.com/s/x") != "wechat" {
		t.Fatal("wechat host")
	}
	if platformOfResearchURL("https://example.com/x") != "web" {
		t.Fatal("web host")
	}
}
