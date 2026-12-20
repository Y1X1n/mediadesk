package ai

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"

	"mediadesk-go/internal/store"
)

func TestDeclaredAnalysisUsesOnlyExplicitSelections(t *testing.T) {
	dir := t.TempDir()
	st, err := store.Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	svc := NewService(st, store.NewSecrets(dir), dir)
	chat := map[string]string{"provider": "deepseek", "id": "deepseek-chat"}
	utility := map[string]string{"provider": "openai", "id": "gpt-4o"}
	selectModels := func(second any) {
		t.Helper()
		if err := st.SetSetting("models.default", map[string]any{"chat": chat, "utility": second}); err != nil {
			t.Fatal(err)
		}
	}
	if err := svc.Secrets.Set("deepseek", map[string]any{"key": "test"}); err != nil {
		t.Fatal(err)
	}
	if _, ok := svc.ConfiguredUtility(); ok {
		t.Fatal("key alone enabled analysis")
	}
	selectModels(nil)
	first, ok := svc.ConfiguredUtility()
	if !ok || first.Host != "api.deepseek.com" || first.Model != chat["id"] {
		t.Fatal("explicit primary selection not used", first)
	}
	selectModels(utility)
	if _, ok := svc.ConfiguredUtility(); ok {
		t.Fatal("missing credentials redirected analysis to primary")
	}
	if err := svc.Secrets.Set("openai", map[string]any{"key": "test"}); err != nil {
		t.Fatal(err)
	}
	second, ok := svc.ConfiguredUtility()
	if !ok || second.Host != "api.openai.com" || second.Model != utility["id"] || second.Proof == first.Proof {
		t.Fatal("analysis selection ignored", second)
	}
	if dest := svc.WriterSetup().Target; dest == nil || dest.Proof != first.Proof {
		t.Fatal("writer ignored primary model", dest)
	}
	if err := st.SetSetting("models.default", map[string]any{"utility": utility}); err != nil {
		t.Fatal(err)
	}
	if dest := svc.WriterSetup().Target; dest == nil || dest.Proof != second.Proof {
		t.Fatal("writer ignored sole selection", dest)
	}
	selectModels(map[string]string{"provider": "missing", "id": "unknown"})
	if _, ok := svc.ConfiguredUtility(); ok {
		t.Fatal("unavailable analysis provider redirected to primary")
	}
}

func TestDeclaredCompletionDoesNotFollowRedirects(t *testing.T) {
	var opened atomic.Int32
	unapproved := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		opened.Add(1)
		w.WriteHeader(http.StatusNoContent)
	}))
	defer unapproved.Close()
	for _, proto := range []string{"openai-chat", "anthropic-messages", "google-generate", "codex-responses"} {
		t.Run(proto, func(t *testing.T) {
			var sent atomic.Int32
			declared := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				sent.Add(1)
				http.Redirect(w, r, unapproved.URL, http.StatusTemporaryRedirect)
			}))
			defer declared.Close()
			s := &Service{}
			_, _, err := s.Complete(context.Background(), ResolvedModel{
				Provider: ProviderConfig{Protocol: proto, BaseURL: declared.URL}, ModelID: "fixture", APIKey: "fixture",
			}, chatRequest{
				Messages: []Message{{Role: "user", Content: "temporary fixture"}}, MaxTokens: 64, declaredEndpoint: true,
			})
			if !errors.Is(err, errDeclaredEndpointRedirect) || sent.Load() != 1 || opened.Load() != 0 {
				t.Fatalf("declared=%d other=%d err=%v", sent.Load(), opened.Load(), err)
			}
		})
	}
}
