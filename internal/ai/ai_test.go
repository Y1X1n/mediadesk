package ai

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"mediadesk-go/internal/store"
)

func fakeOpenAIServer(t *testing.T) *httptest.Server {
	t.Helper()
	return httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/chat/completions" {
			http.NotFound(w, r)
			return
		}
		var body struct {
			Messages []map[string]any `json:"messages"`
			Stream   bool             `json:"stream"`
		}
		_ = json.NewDecoder(r.Body).Decode(&body)
		hasToolResult := false
		for _, m := range body.Messages {
			if m["role"] == "tool" {
				hasToolResult = true
			}
		}
		if body.Stream {
			w.Header().Set("content-type", "text/event-stream")
			if hasToolResult {
				_, _ = w.Write([]byte("data: {\"choices\":[{\"delta\":{\"content\":\"已查到项目并完成\"}}]}\n\n"))
				_, _ = w.Write([]byte("data: {\"choices\":[],\"usage\":{\"prompt_tokens\":10,\"completion_tokens\":5,\"total_tokens\":15}}\n\n"))
				_, _ = w.Write([]byte("data: [DONE]\n\n"))
				return
			}
			if strings.Contains(body.Messages[len(body.Messages)-1]["content"].(string), "回复 OK") {
				_, _ = w.Write([]byte("data: {\"choices\":[{\"delta\":{\"content\":\"OK\"}}]}\n\n"))
				_, _ = w.Write([]byte("data: [DONE]\n\n"))
				return
			}
			_, _ = w.Write([]byte("data: {\"choices\":[{\"delta\":{\"content\":\"\",\"tool_calls\":[{\"id\":\"call_1\",\"index\":0,\"type\":\"function\",\"function\":{\"name\":\"list_projects\",\"arguments\":\"{}\"}}]}}]}\n\n"))
			_, _ = w.Write([]byte("data: [DONE]\n\n"))
			return
		}
		w.Header().Set("content-type", "application/json")
		if hasToolResult {
			_, _ = w.Write([]byte(`{"choices":[{"message":{"role":"assistant","content":"已查到项目并完成"}}],"usage":{"prompt_tokens":10,"completion_tokens":5,"total_tokens":15}}`))
			return
		}
		last := body.Messages[len(body.Messages)-1]
		content, _ := last["content"].(string)
		if strings.Contains(content, "回复 OK") {
			_, _ = w.Write([]byte(`{"choices":[{"message":{"role":"assistant","content":"OK"}}],"usage":{"prompt_tokens":3,"completion_tokens":1,"total_tokens":4}}`))
			return
		}
		_, _ = w.Write([]byte(`{"choices":[{"message":{"role":"assistant","content":"","tool_calls":[{"id":"call_1","type":"function","function":{"name":"list_projects","arguments":"{}"}}]}}],"usage":{"prompt_tokens":20,"completion_tokens":10,"total_tokens":30}}`))
	}))
}

func newTestAIService(t *testing.T, baseURL string) *Service {
	t.Helper()
	workspace := t.TempDir()
	userData := t.TempDir()
	st, err := store.Open(workspace)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st.Close() })
	secrets := store.NewSecrets(userData)
	_ = secrets.Set("testprov", map[string]any{"type": "api_key", "key": "sk-test"})
	_ = st.SetSetting("models.custom_providers", []map[string]any{{
		"id": "testprov", "name": "Test", "baseUrl": baseURL, "modelIds": []string{"test-model"},
	}})
	_ = st.SetSetting("models.default", map[string]any{
		"chat": map[string]any{"provider": "testprov", "id": "test-model"},
	})
	svc := NewService(st, secrets, userData)
	return svc
}

func TestParseShareAndDeaiScan(t *testing.T) {
	parsed := ParseShare("看看这个 https://www.douyin.com/video/1234567890123456789 好东西")
	if parsed["platform"] != "douyin" {
		t.Fatalf("platform=%v", parsed["platform"])
	}
	if parsed["url"] == "" {
		t.Fatal("url missing")
	}
	scan := ScanDeai("值得注意的是，首先要明确目标，其次再谈执行。在这个背景下，综上所述，这件事就成了。")
	if len(scan.Hits) == 0 || scan.Risk == "clean" {
		t.Fatalf("deai scan missed hits: %+v", scan)
	}
	clean := ScanDeai("今天去店里看了看新到的货，聊了两句，感觉还不错。")
	if clean.Risk != "clean" {
		t.Fatalf("clean text flagged: %+v", clean)
	}
}
