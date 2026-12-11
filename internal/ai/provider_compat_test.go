package ai

import (
	"reflect"
	"testing"
)

func resolvedDeepSeekReasoner() ResolvedModel {
	return ResolvedModel{
		Provider: ProviderConfig{ID: "deepseek", Protocol: "openai-completions"},
		ModelID:  "deepseek-reasoner",
	}
}

func TestCompatDeepSeekMatches(t *testing.T) {
	var m CompatModule = deepseekCompat{}
	cases := []struct {
		provider, model string
		want            bool
	}{
		{"deepseek", "deepseek-reasoner", true},
		{"deepseek", "deepseek-chat", false},
		{"openai", "deepseek-reasoner", false},
		{"", "", false},
		{"deepseek", "", false},
	}
	for _, c := range cases {
		if got := m.Matches(c.provider, c.model); got != c.want {
			t.Errorf("Matches(%q,%q)=%v want %v", c.provider, c.model, got, c.want)
		}
	}
}

func TestCompatDeepSeekUtilityStripsToolsAndFloorsTokens(t *testing.T) {
	payload := map[string]any{
		"model":      "deepseek-reasoner",
		"max_tokens": 64,
		"tools":      []any{map[string]any{"type": "function"}},
	}
	out := normalizePayload(payload, resolvedDeepSeekReasoner(), "utility")
	if _, has := out["tools"]; has {
		t.Fatalf("utility payload must not carry tools for reasoner: %v", out)
	}
	if out["max_tokens"] != deepseekReasonerMaxTokensFloor {
		t.Fatalf("max_tokens floor=%v want %d", out["max_tokens"], deepseekReasonerMaxTokensFloor)
	}
	// Input immutability: caller's map untouched.
	if payload["max_tokens"] != 64 {
		t.Fatalf("input payload mutated: %v", payload)
	}
	if _, has := payload["tools"]; !has {
		t.Fatalf("input tools deleted: %v", payload)
	}
}

func TestCompatDeepSeekChatKeepsTools(t *testing.T) {
	payload := map[string]any{
		"max_tokens": 2048,
		"tools":      []any{map[string]any{"type": "function"}},
	}
	out := normalizePayload(payload, resolvedDeepSeekReasoner(), "chat")
	if _, has := out["tools"]; !has {
		t.Fatalf("chat payload should keep tools: %v", out)
	}
	if out["max_tokens"] != 2048 {
		t.Fatalf("max_tokens above floor must stay 2048, got %v", out["max_tokens"])
	}
}

func TestCompatGenericCleanup(t *testing.T) {
	payload := map[string]any{
		"tools":      []any{},
		"max_tokens": 0,
	}
	resolved := ResolvedModel{Provider: ProviderConfig{ID: "openai", Protocol: "openai-completions"}, ModelID: "gpt-4o-mini"}
	out := normalizePayload(payload, resolved, "chat")
	if _, has := out["tools"]; has {
		t.Fatalf("empty tools must be stripped: %v", out)
	}
	if _, has := out["max_tokens"]; has {
		t.Fatalf("non-positive max_tokens must be stripped: %v", out)
	}
	if !reflect.DeepEqual(payload["tools"], []any{}) {
		t.Fatalf("input mutated by generic cleanup: %v", payload)
	}
}
