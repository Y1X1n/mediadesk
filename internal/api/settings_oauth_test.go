package api

import (
	"encoding/json"
	"testing"
)

func TestOAuthGuardsAndCatalog(t *testing.T) {
	handler, _ := newTestServer(t)

	// catalog: anthropic + openai-codex support OAuth, none configured yet
	env := call(t, handler, "settings.catalog")
	if !env.OK {
		t.Fatalf("catalog: %+v", env.Error)
	}
	var catalog struct {
		Providers []struct {
			ID            string `json:"id"`
			AuthType      string `json:"authType"`
			SupportsOAuth bool   `json:"supportsOAuth"`
			Configured    bool   `json:"configured"`
		} `json:"providers"`
	}
	if err := json.Unmarshal(env.Data, &catalog); err != nil {
		t.Fatal(err)
	}
	byID := map[string]bool{}
	for _, p := range catalog.Providers {
		byID[p.ID] = p.SupportsOAuth
		if p.ID == "anthropic" && (p.AuthType != "none" || p.Configured) {
			t.Fatalf("anthropic initial auth state: %+v", p)
		}
	}
	if !byID["anthropic"] || !byID["openai-codex"] {
		t.Fatalf("anthropic/codex must support OAuth: %v", byID)
	}
	if byID["deepseek"] {
		t.Fatal("deepseek must not claim OAuth support")
	}

	// unsupported provider -> ERR_UNSUPPORTED (no network, no session)
	env = call(t, handler, "settings.startProviderOAuth", "deepseek")
	if env.OK || env.Error == nil || env.Error.Code != "ERR_UNSUPPORTED" {
		t.Fatalf("deepseek oauth start: %+v", env.Error)
	}
	// unknown prompt submission -> accepted:false (not an error)
	env = call(t, handler, "settings.submitProviderOAuthInput", "no-such-prompt", "code")
	if !env.OK {
		t.Fatalf("submit unknown: %+v", env.Error)
	}
	var accepted struct {
		Accepted bool `json:"accepted"`
	}
	_ = json.Unmarshal(env.Data, &accepted)
	if accepted.Accepted {
		t.Fatal("unknown prompt must not be accepted")
	}
	// missing provider id
	env = call(t, handler, "settings.startProviderOAuth", map[string]any{})
	if env.OK {
		t.Fatal("missing providerId must fail")
	}
}
