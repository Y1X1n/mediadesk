package api

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"mediadesk-go/internal/store"
)

func TestPublishSuggestTitlesWithFakeProvider(t *testing.T) {
	handler, _ := newTestServer(t)
	// wire a fake chat provider through custom provider settings
	fake := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("content-type", "application/json")
		_, _ = w.Write([]byte(`{"choices":[{"message":{"role":"assistant","content":"{\"titles\":[\"标题一\",\"标题二\",\"标题三\",\"标题四\",\"标题五\",\"标题六\"],\"digest\":\"摘要\"}"}}]}`))
	}))
	defer fake.Close()

	// reach into the store through a settings call: save custom provider + key + defaults
	env := call(t, handler, "settings.saveCustomProviders", []map[string]any{
		{"id": "testprov", "name": "Test", "baseUrl": fake.URL, "modelIds": []string{"test-model"}},
	})
	if !env.OK {
		t.Fatalf("saveCustomProviders: %+v", env.Error)
	}
	env = call(t, handler, "settings.saveKey", map[string]any{"providerId": "testprov", "key": "sk-test"})
	if !env.OK {
		t.Fatalf("saveKey: %+v", env.Error)
	}
	env = call(t, handler, "settings.saveDefaults", map[string]any{
		"chat": map[string]any{"provider": "testprov", "id": "test-model"},
	})
	if !env.OK {
		t.Fatalf("saveDefaults: %+v", env.Error)
	}

	project := createProjectViaAPI(t, handler, "标题测试项目")
	projectID, _ := project["id"].(string)
	env = call(t, handler, "script.save", projectID, map[string]any{"content": "# 主稿\n\n这是正文内容，讲门店获客的方法与细节。"})
	_ = mustData(t, env)

	// the test server's AI service must point at the same store/secrets:
	// newTestServer wires Collector/Analytics but not AI — set it via handler server below.
	env = call(t, handler, "publish.suggestTitles", map[string]any{"projectId": projectID})
	if !env.OK {
		// AI not wired in this test harness server instance is a setup issue, not a pass.
		t.Fatalf("suggestTitles: %+v", env.Error)
	}
	var result map[string]any
	_ = json.Unmarshal(env.Data, &result)
	titles, _ := result["titles"].([]any)
	if len(titles) != 6 {
		t.Fatalf("titles=%v", result)
	}
	if !strings.Contains("标题一", titles[0].(string)) && titles[0] != "标题一" {
		t.Fatalf("first title = %v", titles[0])
	}
	_ = store.NowISO
}

func TestFrontendArgShapes(t *testing.T) {
	handler, _ := newTestServer(t)
	project := createProjectViaAPI(t, handler, "形态测试项目")
	projectID, _ := project["id"].(string)
	env := call(t, handler, "script.save", projectID, map[string]any{
		"content": "值得注意的是，首先要明确目标，其次再谈执行。",
	})
	_ = mustData(t, env)

	// writing.deaiScan bare positional (projectId, content?)
	env = call(t, handler, "writing.deaiScan", projectID, "值得注意的是，首先要明确目标，其次再谈执行。")
	if !env.OK {
		t.Fatalf("deaiScan bare form failed: %+v", env.Error)
	}
	var scan map[string]any
	_ = json.Unmarshal(env.Data, &scan)
	if hits, _ := scan["hits"].([]any); len(hits) == 0 {
		t.Fatalf("deaiScan bare form got no hits: %v", scan)
	}

	// resolver.parse bare string
	env = call(t, handler, "resolver.parse", "看看这个 https://www.douyin.com/video/1234567890 不错")
	parsed := mustData(t, env)
	if parsed["platform"] != "douyin" {
		t.Fatalf("resolver.parse platform=%v", parsed["platform"])
	}

	// news.searchHot bare query: without DeepSeek tools enabled it must
	// report the missing configuration, not an empty-keyword error.
	env = call(t, handler, "news.searchHot", "test")
	if env.OK {
		t.Fatal("searchHot without config must not succeed")
	}
	if env.Error != nil && !strings.Contains(env.Error.Message, "启用") {
		t.Fatalf("searchHot bare form error should mention enabling tools, got: %+v", env.Error)
	}

	// deconstruct.run bare reference id reaches the service (AI not configured
	// in this harness beyond fake providers, so assert it does not fail at
	// argument extraction: error, if any, must not be about missing reference)
	env = call(t, handler, "deconstruct.run", "nonexistent-ref-id")
	if env.OK {
		t.Fatal("deconstruct.run on missing ref must fail")
	}
	if env.Error != nil && strings.Contains(env.Error.Message, "参考条目不存在") {
		// expected path: argument was extracted and service looked the ref up
	} else if env.Error != nil && strings.Contains(env.Error.Message, "不能为空") {
		t.Fatalf("deconstruct.run bare form failed at argument extraction: %+v", env.Error)
	}
}
