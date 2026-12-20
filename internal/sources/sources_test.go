package sources

import (
	"context"
	"testing"

	"mediadesk-go/internal/store"
)

func newTestService(t *testing.T) (*Service, *store.Store, *store.Secrets) {
	t.Helper()
	st, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatalf("open store: %v", err)
	}
	t.Cleanup(func() { _ = st.Close() })
	secrets := store.NewSecrets(t.TempDir())
	s := New(st, secrets)
	if err := s.EnsureBuiltins(); err != nil {
		t.Fatalf("ensure builtins: %v", err)
	}
	return s, st, secrets
}

func TestEnsureBuiltinsRegistersThreeAdapters(t *testing.T) {
	s, _, _ := newTestService(t)
	list, err := s.List()
	if err != nil {
		t.Fatal(err)
	}
	ids := map[string]bool{}
	for _, v := range list {
		ids[v.ID] = true
	}
	for _, want := range []string{"extension", "import", "official"} {
		if !ids[want] {
			t.Fatalf("built-in source %s missing from registry", want)
		}
	}
	// Idempotent: a second EnsureBuiltins must not duplicate rows.
	if err := s.EnsureBuiltins(); err != nil {
		t.Fatal(err)
	}
	list2, _ := s.List()
	if len(list2) != len(list) {
		t.Fatalf("EnsureBuiltins duplicated rows: %d -> %d", len(list), len(list2))
	}
}

func TestExtensionAndImportAreActive(t *testing.T) {
	s, _, _ := newTestService(t)
	for _, id := range []string{"extension", "import"} {
		v, err := s.Test(context.Background(), id)
		if err != nil {
			t.Fatalf("test %s: %v", id, err)
		}
		if !v.Health.OK || v.AuthStatus != "active" {
			t.Fatalf("%s should be active/ok: %+v", id, v)
		}
	}
}

func TestOfficialNeverClaimsSuccessWithoutVerifiedPoC(t *testing.T) {
	s, _, secrets := newTestService(t)
	// No credentials: unauthorized, not ok.
	v, err := s.Test(context.Background(), "official")
	if err != nil {
		t.Fatal(err)
	}
	if v.Health.OK {
		t.Fatalf("official must not fabricate success without authorization")
	}
	if v.AuthStatus != "unauthorized" {
		t.Fatalf("official without key should be unauthorized: %s", v.AuthStatus)
	}
	// Even with a stored key, fields/quota are unverified -> still not ok.
	if err := secrets.Set("douyin-open", map[string]any{"key": "test-key"}); err != nil {
		t.Fatal(err)
	}
	v2, err := s.Test(context.Background(), "official")
	if err != nil {
		t.Fatal(err)
	}
	if v2.Health.OK {
		t.Fatalf("official with unverified key must still not claim success")
	}
}

func TestTestUnknownSourceErrors(t *testing.T) {
	s, _, _ := newTestService(t)
	if _, err := s.Test(context.Background(), "nope"); err == nil {
		t.Fatalf("unknown source should error")
	}
}

func TestCapabilitiesDoNotOverclaimSearch(t *testing.T) {
	s, _, _ := newTestService(t)
	list, _ := s.List()
	for _, v := range list {
		// No built-in adapter may claim third-party creator search.
		if v.Capabilities.Search {
			t.Fatalf("source %s overclaims search capability", v.ID)
		}
	}
}
