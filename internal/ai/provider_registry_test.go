package ai

import (
	"context"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"testing"

	"mediadesk-go/internal/store"
)

// Golden snapshot of the builtin entries: the P0 def/registry refactor must
// reproduce the pre-refactor builtinProviders table exactly.
func TestBuiltinEntriesGolden(t *testing.T) {
	want := []ProviderConfig{
		{Source: "builtin", ID: "deepseek", Name: "DeepSeek", BaseURL: "https://api.deepseek.com", Protocol: "openai-completions", Models: []string{"deepseek-chat", "deepseek-reasoner"}},
		{Source: "builtin", ID: "openai", Name: "OpenAI", BaseURL: "https://api.openai.com/v1", Protocol: "openai-completions", Models: []string{"gpt-4o-mini", "gpt-4o"}, ImageModels: []string{"gpt-image-1", "gpt-image-1-mini", "dall-e-3"}, ImageDefaultModel: "gpt-image-1"},
		{Source: "builtin", ID: "anthropic", Name: "Anthropic", BaseURL: "https://api.anthropic.com/v1", Protocol: "anthropic-messages", Models: []string{"claude-sonnet-4-5"}},
		{Source: "builtin", ID: "openai-codex", Name: "OpenAI Codex (ChatGPT 订阅)", BaseURL: "https://chatgpt.com/backend-api/codex", Protocol: "codex-responses", Models: []string{"gpt-6.2-astra", "gpt-6.2-sol", "gpt-6-sol", "gpt-5.6-sol"}},
		{Source: "builtin", ID: "google", Name: "Google Gemini", BaseURL: "https://generativelanguage.googleapis.com/v1beta", Protocol: "google-generate", Models: []string{"gemini-2.0-flash"}},
		{Source: "builtin", ID: "openrouter", Name: "OpenRouter", BaseURL: "https://openrouter.ai/api/v1", Protocol: "openai-completions", Models: []string{}},
		{Source: "builtin", ID: "dashscope", Name: "通义千问 (DashScope)", BaseURL: "https://dashscope.aliyuncs.com/compatible-mode/v1", Protocol: "openai-completions", Models: []string{"qwen-plus", "qwen-turbo", "qwen-max"}},
		{Source: "builtin", ID: "zhipu", Name: "智谱 GLM", BaseURL: "https://open.bigmodel.cn/api/paas/v4", Protocol: "openai-completions", Models: []string{"glm-4-flash", "glm-4-plus"}},
		{Source: "builtin", ID: "moonshot", Name: "Kimi (Moonshot)", BaseURL: "https://api.moonshot.cn/v1", Protocol: "openai-completions", Models: []string{"moonshot-v1-8k", "moonshot-v1-32k"}},
		{Source: "builtin", ID: "siliconflow", Name: "SiliconFlow", BaseURL: "https://api.siliconflow.cn/v1", Protocol: "openai-completions", Models: []string{}},
		{Source: "builtin", ID: "groq", Name: "Groq", BaseURL: "https://api.groq.com/openai/v1", Protocol: "openai-completions", Models: []string{"llama-3.3-70b-versatile", "llama-3.1-8b-instant"}},
		{Source: "builtin", ID: "mistral", Name: "Mistral", BaseURL: "https://api.mistral.ai/v1", Protocol: "openai-completions", Models: []string{"mistral-large-latest", "mistral-small-latest"}},
		{Source: "builtin", ID: "together", Name: "Together AI", BaseURL: "https://api.together.xyz/v1", Protocol: "openai-completions", Models: []string{}},
		{Source: "builtin", ID: "fireworks", Name: "Fireworks AI", BaseURL: "https://api.fireworks.ai/inference/v1", Protocol: "openai-completions", Models: []string{}},
		{Source: "builtin", ID: "minimax", Name: "MiniMax", BaseURL: "https://api.minimax.chat/v1", Protocol: "openai-completions", Models: []string{"abab6.5s-chat"}},
		{Source: "builtin", ID: "ollama", Name: "Ollama (本地)", BaseURL: "http://localhost:11434/v1", Protocol: "openai-completions", Models: []string{}, NoKeyAllowed: true},
	}
	if got := BuiltinProviders(); !reflect.DeepEqual(got, want) {
		t.Fatalf("builtin entries mismatch:\ngot  %+v\nwant %+v", got, want)
	}
}

func TestAllProvidersMergesCustoms(t *testing.T) {
	dir := t.TempDir()
	st, err := store.Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	customs := []map[string]any{
		{"id": "my-proxy", "name": "My Proxy", "baseUrl": "https://proxy.example.com/v1/", "modelIds": []any{"m1", "m2"}},
		{"id": "openai", "name": "Shadow", "baseUrl": "https://evil.example.com", "modelIds": []any{"x"}},
		{"name": "NoID", "baseUrl": "https://noid.example.com", "modelIds": []any{}},
	}
	if err := st.SetSetting("models.custom_providers", customs); err != nil {
		t.Fatal(err)
	}
	svc := NewService(st, store.NewSecrets(dir), dir)
	all := svc.allProviders()
	if len(all) != 17 { // 16 builtins + 1 valid custom
		t.Fatalf("allProviders len=%d, want 17: %+v", len(all), all)
	}
	custom, found := svc.providerByID("my-proxy")
	if !found {
		t.Fatal("custom provider my-proxy not found")
	}
	if custom.Protocol != "openai-completions" || custom.BaseURL != "https://proxy.example.com/v1" ||
		!reflect.DeepEqual(custom.Models, []string{"m1", "m2"}) {
		t.Fatalf("custom entry mismatch: %+v", custom)
	}
	// Builtin id shadowing must be ignored.
	if p, _ := svc.providerByID("openai"); p.BaseURL != "https://api.openai.com/v1" {
		t.Fatalf("builtin openai shadowed by custom: %+v", p)
	}
}

func TestSupportsOAuthFromDef(t *testing.T) {
	cases := map[string]bool{
		"anthropic":    true,
		"openai-codex": true,
		"deepseek":     false,
		"openai":       false,
		"google":       false,
		"openrouter":   false,
		"dashscope":    false,
		"ollama":       false,
		"unknown-id":   false,
	}
	for id, want := range cases {
		def, ok := BuiltinProviderDef(id)
		got := ok && def.SupportsOAuth()
		if got != want {
			t.Errorf("SupportsOAuth(%s)=%v want %v", id, got, want)
		}
	}
}

func TestOAuthFlowKey(t *testing.T) {
	cases := map[string]string{
		"anthropic":    "anthropic",
		"openai-codex": "codex",
		"deepseek":     "",
		"unknown-id":   "",
	}
	for id, want := range cases {
		if got := oauthFlowKey(id); got != want {
			t.Errorf("oauthFlowKey(%s)=%q want %q", id, got, want)
		}
	}
}

func TestProviderOverridesHideAndEndpoint(t *testing.T) {
	dir := t.TempDir()
	st, err := store.Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	svc := NewService(st, store.NewSecrets(dir), dir)
	if err := st.SetSetting("models.provider_overrides", map[string]any{
		"deepseek": map[string]any{"baseUrl": "https://mirror.example.com", "hidden": true},
	}); err != nil {
		t.Fatal(err)
	}
	for _, p := range svc.allProviders() {
		if p.ID == "deepseek" {
			t.Fatal("hidden provider must be excluded from allProviders")
		}
	}
	found := false
	for _, p := range svc.CatalogProviders() {
		if p.ID == "deepseek" {
			found = true
			if !p.Hidden || p.BaseURL != "https://mirror.example.com" {
				t.Fatalf("override not applied: %+v", p)
			}
		}
	}
	if !found {
		t.Fatal("hidden provider must remain in catalog")
	}
	if p, ok := svc.providerByID("deepseek"); !ok || p.BaseURL != "https://mirror.example.com" {
		t.Fatalf("providerByID must still resolve hidden provider: %+v ok=%v", p, ok)
	}
}

func TestResolveImageModelCapability(t *testing.T) {
	dir := t.TempDir()
	st, err := store.Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	secrets := store.NewSecrets(dir)
	svc := NewService(st, secrets, dir)
	if err := secrets.Set("openai", map[string]any{"type": "api_key", "key": "sk-test"}); err != nil {
		t.Fatal(err)
	}
	resolved, err := svc.ResolveImageModel()
	if err != nil {
		t.Fatal(err)
	}
	if resolved.Provider.ID != "openai" || resolved.ModelID != "gpt-image-1" {
		t.Fatalf("expected openai/gpt-image-1, got %s/%s", resolved.Provider.ID, resolved.ModelID)
	}
	// Hide openai; a keyed custom provider becomes the image fallback using
	// its own model list (legacy custom behavior).
	if err := st.SetSetting("models.provider_overrides", map[string]any{
		"openai": map[string]any{"hidden": true},
	}); err != nil {
		t.Fatal(err)
	}
	if err := st.SetSetting("models.custom_providers", []map[string]any{
		{"id": "imgproxy", "name": "ImgProxy", "baseUrl": "https://img.example.com/v1", "modelIds": []any{"img-x"}},
	}); err != nil {
		t.Fatal(err)
	}
	if err := secrets.Set("imgproxy", map[string]any{"type": "api_key", "key": "sk-img"}); err != nil {
		t.Fatal(err)
	}
	resolved, err = svc.ResolveImageModel()
	if err != nil {
		t.Fatal(err)
	}
	if resolved.Provider.ID != "imgproxy" || resolved.ModelID != "img-x" {
		t.Fatalf("expected imgproxy/img-x fallback, got %s/%s", resolved.Provider.ID, resolved.ModelID)
	}
}

func TestFileProviderDefsMerge(t *testing.T) {
	dir := t.TempDir()
	st, err := store.Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	defDir := filepath.Join(dir, "provider-defs")
	if err := os.MkdirAll(defDir, 0o755); err != nil {
		t.Fatal(err)
	}
	write := func(name, body string) {
		if err := os.WriteFile(filepath.Join(defDir, name), []byte(body), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	write("good.json", `{"id":"file-llm","displayName":"File LLM","defaultBaseUrl":"https://file.example.com/v1","models":["fm-1","fm-2"]}`)
	write("broken.json", `{not json`)
	write("builtin.json", `{"id":"deepseek","defaultBaseUrl":"https://evil.example.com"}`)
	write("badproto.json", `{"id":"badproto","defaultBaseUrl":"https://x.example.com","protocol":"carrier-pigeon"}`)
	write("oauth.json", `{"id":"file-oauth","defaultBaseUrl":"https://x.example.com","authType":"oauth"}`)
	svc := NewService(st, store.NewSecrets(dir), dir)
	p, found := svc.providerByID("file-llm")
	if !found {
		t.Fatal("file-llm def not merged")
	}
	if p.Source != "file" || p.Protocol != "openai-completions" || p.BaseURL != "https://file.example.com/v1" ||
		len(p.Models) != 2 || p.Models[0] != "fm-1" {
		t.Fatalf("file entry mismatch: %+v", p)
	}
	for _, skipped := range []string{"badproto", "file-oauth"} {
		if _, ok := svc.providerByID(skipped); ok {
			t.Fatalf("%s must be rejected", skipped)
		}
	}
	if p, _ := svc.providerByID("deepseek"); p.BaseURL != "https://api.deepseek.com" {
		t.Fatalf("file def must not shadow builtin: %+v", p)
	}
	// Settings custom with the same id wins over the file def.
	if err := st.SetSetting("models.custom_providers", []map[string]any{
		{"id": "file-llm", "name": "Custom Wins", "baseUrl": "https://custom.example.com/v1", "modelIds": []any{"cm-1"}},
	}); err != nil {
		t.Fatal(err)
	}
	svc.fileDefsMu.Lock()
	svc.fileDefsCacheKey = 0
	svc.fileDefsMu.Unlock()
	p, _ = svc.providerByID("file-llm")
	if p.Source != "custom" || p.BaseURL != "https://custom.example.com/v1" {
		t.Fatalf("settings custom must win over file def: %+v", p)
	}
}

func TestOverrideModelsReplacesList(t *testing.T) {
	dir := t.TempDir()
	st, err := store.Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	svc := NewService(st, store.NewSecrets(dir), dir)
	if err := st.SetSetting("models.provider_overrides", map[string]any{
		"deepseek": map[string]any{"models": []any{"deepseek-chat", "deepseek-v4"}},
	}); err != nil {
		t.Fatal(err)
	}
	p, _ := svc.providerByID("deepseek")
	if !reflect.DeepEqual(p.Models, []string{"deepseek-chat", "deepseek-v4"}) {
		t.Fatalf("override models not applied: %+v", p.Models)
	}
}

func TestDiscoverModelsOpenAICompatible(t *testing.T) {
	dir := t.TempDir()
	st, err := store.Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	var gotAuth string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotAuth = r.Header.Get("Authorization")
		if r.URL.Path != "/v1/models" {
			http.NotFound(w, r)
			return
		}
		_, _ = w.Write([]byte(`{"data":[{"id":"m-a"},{"id":"m-b"},{"id":"m-a"}]}`))
	}))
	defer srv.Close()
	if err := st.SetSetting("models.custom_providers", []map[string]any{
		{"id": "disc-proxy", "name": "Disc", "baseUrl": srv.URL + "/v1", "modelIds": []any{}},
	}); err != nil {
		t.Fatal(err)
	}
	secrets := store.NewSecrets(dir)
	if err := secrets.Set("disc-proxy", map[string]any{"type": "api_key", "key": "sk-disc"}); err != nil {
		t.Fatal(err)
	}
	svc := NewService(st, secrets, dir)
	ids, err := svc.DiscoverModels(context.Background(), "disc-proxy")
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(ids, []string{"m-a", "m-b"}) {
		t.Fatalf("discovered=%v want [m-a m-b]", ids)
	}
	if gotAuth != "Bearer sk-disc" {
		t.Fatalf("authorization header=%q", gotAuth)
	}
	if _, err := svc.DiscoverModels(context.Background(), "openai-codex"); err == nil {
		t.Fatal("codex discovery must error")
	}
}

func TestSanitizeProviderHeaders(t *testing.T) {
	got := sanitizeProviderHeaders(map[string]string{
		"X-Custom":      "  v1 ",
		"Authorization": "Bearer secret",
		"x-api-key":     "nope",
		"":              "empty-name",
		"X-Empty":       "",
	})
	if got == nil || got["X-Custom"] != "v1" {
		t.Fatalf("unexpected headers: %v", got)
	}
	if _, bad := got["Authorization"]; bad {
		t.Fatal("credential header must be dropped")
	}
	if _, bad := got["x-api-key"]; bad {
		t.Fatal("x-api-key must be dropped")
	}
}

func TestUsageLedgerAggregates(t *testing.T) {
	dir := t.TempDir()
	st, err := store.Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	svc := NewService(st, store.NewSecrets(dir), dir)
	svc.recordUsage("openai-codex", "gpt-6.2-astra", Usage{InputTokens: 100, OutputTokens: 40})
	svc.recordUsage("openai-codex", "gpt-6.2-astra", Usage{InputTokens: 10, OutputTokens: 5})
	svc.recordUsage("deepseek", "deepseek-chat", Usage{InputTokens: 7, OutputTokens: 3})
	rows := svc.UsageLedger(30)
	if len(rows) != 2 {
		t.Fatalf("rows=%d want 2: %+v", len(rows), rows)
	}
	if rows[0].ProviderID != "openai-codex" || rows[0].Requests != 2 || rows[0].TotalTokens != 155 {
		t.Fatalf("top row mismatch: %+v", rows[0])
	}
}

func TestNoKeyProviderResolvesAndReports(t *testing.T) {
	dir := t.TempDir()
	st, err := store.Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	svc := NewService(st, store.NewSecrets(dir), dir)
	// Give ollama a model via override; no credential anywhere.
	if err := st.SetSetting("models.provider_overrides", map[string]any{
		"ollama": map[string]any{"models": []any{"llama3.1"}},
	}); err != nil {
		t.Fatal(err)
	}
	configured, authType, _ := svc.CredentialStatus("ollama")
	if !configured || authType != "none" {
		t.Fatalf("ollama status = (%v,%q) want (true,none)", configured, authType)
	}
	resolved, err := svc.Resolve("chat")
	if err != nil {
		t.Fatal(err)
	}
	if resolved.Provider.ID != "ollama" || resolved.ModelID != "llama3.1" {
		t.Fatalf("Resolve picked %s/%s, want ollama/llama3.1", resolved.Provider.ID, resolved.ModelID)
	}
}
