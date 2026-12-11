package ai

import (
	"reflect"
	"testing"

	"mediadesk-go/internal/store"
)

// Golden snapshot of the builtin entries: the P0 def/registry refactor must
// reproduce the pre-refactor builtinProviders table exactly.
func TestBuiltinEntriesGolden(t *testing.T) {
	want := []ProviderConfig{
		{ID: "deepseek", Name: "DeepSeek", BaseURL: "https://api.deepseek.com", Protocol: "openai-completions", Models: []string{"deepseek-chat", "deepseek-reasoner"}},
		{ID: "openai", Name: "OpenAI", BaseURL: "https://api.openai.com/v1", Protocol: "openai-completions", Models: []string{"gpt-4o-mini", "gpt-4o"}, ImageModels: []string{"gpt-image-1", "gpt-image-1-mini", "dall-e-3"}, ImageDefaultModel: "gpt-image-1"},
		{ID: "anthropic", Name: "Anthropic", BaseURL: "https://api.anthropic.com/v1", Protocol: "anthropic-messages", Models: []string{"claude-sonnet-4-5"}},
		{ID: "openai-codex", Name: "OpenAI Codex (ChatGPT 订阅)", BaseURL: "https://chatgpt.com/backend-api/codex", Protocol: "codex-responses", Models: []string{"gpt-6.2-astra", "gpt-6.2-sol", "gpt-6-sol", "gpt-5.6-sol"}},
		{ID: "google", Name: "Google Gemini", BaseURL: "https://generativelanguage.googleapis.com/v1beta", Protocol: "google-generate", Models: []string{"gemini-2.0-flash"}},
		{ID: "openrouter", Name: "OpenRouter", BaseURL: "https://openrouter.ai/api/v1", Protocol: "openai-completions", Models: []string{}},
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
	if len(all) != 7 { // 6 builtins + 1 valid custom
		t.Fatalf("allProviders len=%d, want 7: %+v", len(all), all)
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
