package ai

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"testing"
	"time"

	"mediadesk-go/internal/store"
)

func TestChallengeForVerifierRFC7636(t *testing.T) {
	// RFC 7636 Appendix B test vector
	verifier := "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"
	want := "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"
	if got := challengeForVerifier(verifier); got != want {
		t.Fatalf("challenge=%q want %q", got, want)
	}
	v, c := pkcePair()
	if len(v) < 40 || c == "" || challengeForVerifier(v) != c {
		t.Fatalf("pkce pair inconsistent: %q %q", v, c)
	}
}

func TestParseAuthorizationInputOAuth(t *testing.T) {
	cases := []struct{ in, code, state string }{
		{"http://localhost:53692/callback?code=abc123&state=xyz", "abc123", "xyz"},
		{"code123#state999", "code123", "state999"},
		{"code=zzz&state=sss", "zzz", "sss"},
		{"bare-code", "bare-code", ""},
		{"  ", "", ""},
	}
	for _, tc := range cases {
		code, state := parseAuthorizationInput(tc.in)
		if code != tc.code || state != tc.state {
			t.Fatalf("%q -> (%q,%q) want (%q,%q)", tc.in, code, state, tc.code, tc.state)
		}
	}
}

func fakeJWT(payload map[string]any) string {
	enc := func(b []byte) string { return base64.RawURLEncoding.EncodeToString(b) }
	header := enc([]byte(`{"alg":"none","typ":"JWT"}`))
	body, _ := json.Marshal(payload)
	return header + "." + enc(body) + "." + enc([]byte("sig"))
}

func TestCodexAccountIDAndRefresh(t *testing.T) {
	access := fakeJWT(map[string]any{
		"https://api.openai.com/auth": map[string]any{"chatgpt_account_id": "acct-123"},
	})
	if got := codexAccountID(access); got != "acct-123" {
		t.Fatalf("account id=%q", got)
	}
	// mock token endpoint for refresh
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		form, _ := url.ParseQuery(string(mustReadBody(r)))
		if form.Get("grant_type") != "refresh_token" || form.Get("refresh_token") != "old-refresh" {
			w.WriteHeader(400)
			_, _ = w.Write([]byte(`{"error":"bad grant"}`))
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{
			"access_token":  access,
			"refresh_token": "new-refresh",
			"expires_in":    3600,
		})
	}))
	defer srv.Close()
	old := codexTokenURL
	codexTokenURL = srv.URL
	defer func() { codexTokenURL = old }()

	workspace := t.TempDir()
	st, err := store.Open(workspace)
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	svc := &Service{Store: st, Secrets: store.NewSecrets(t.TempDir()), UserData: t.TempDir()}
	if err := svc.Secrets.Set("openai-codex", map[string]any{
		"type": "oauth", "access": "stale", "refresh": "old-refresh",
		"expires": float64(time.Now().Add(-time.Hour).UnixMilli()), "accountId": "acct-123",
	}); err != nil {
		t.Fatal(err)
	}
	got := svc.ensureOAuthAccess("openai-codex")
	if got != access {
		t.Fatalf("refreshed access mismatch: %q", got)
	}
	entry, _ := svc.Secrets.Get("openai-codex")
	if entry["refresh"] != "new-refresh" || entry["accountId"] != "acct-123" {
		t.Fatalf("saved entry: %v", entry)
	}
	// unexpired path returns stored access without refresh
	if again := svc.ensureOAuthAccess("openai-codex"); again != access {
		t.Fatalf("cached access: %q", again)
	}
	// CredentialStatus / providerCredential preference
	cfg, authType, _ := svc.CredentialStatus("openai-codex")
	if !cfg || authType != "oauth" {
		t.Fatalf("status: %v %q", cfg, authType)
	}
	key, at, acct := svc.providerCredential("openai-codex")
	if key != access || at != "oauth" || acct != "acct-123" {
		t.Fatalf("providerCredential: %q %q %q", key, at, acct)
	}
}

func mustReadBody(r *http.Request) []byte {
	defer r.Body.Close()
	data := make([]byte, 4096)
	n, _ := r.Body.Read(data)
	return data[:n]
}

func TestAnthropicRefreshTokenMock(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body map[string]any
		_ = json.NewDecoder(r.Body).Decode(&body)
		if body["grant_type"] != "refresh_token" || body["client_id"] != anthropicClientID {
			w.WriteHeader(400)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{
			"access_token": "acc-new", "refresh_token": "ref-new", "expires_in": 28800,
		})
	}))
	defer srv.Close()
	old := anthropicTokenURL
	anthropicTokenURL = srv.URL
	defer func() { anthropicTokenURL = old }()
	entry, err := refreshAnthropicToken(context.Background(), "ref-old")
	if err != nil {
		t.Fatal(err)
	}
	if entry["access"] != "acc-new" || entry["refresh"] != "ref-new" {
		t.Fatalf("entry: %v", entry)
	}
	expires, _ := entry["expires"].(int64)
	// skew: expires = now + 28800s - 300s => roughly 7.9h ahead, not 8h
	ahead := float64(expires-time.Now().UnixMilli()) / 1000
	if ahead < 27000 || ahead > 28800 {
		t.Fatalf("expires ahead seconds=%v", ahead)
	}
}

func TestOAuthCallbackServer(t *testing.T) {
	handle, err := startOAuthCallback(0, "/callback", "state-xyz", "Test")
	if err != nil {
		t.Fatal(err)
	}
	defer handle.close()
	// wrong state -> 400, nothing delivered
	resp, err := http.Get(handle.redirectURI + "?code=bad&state=wrong")
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusBadRequest {
		t.Fatalf("wrong state status=%d", resp.StatusCode)
	}
	// correct code arrives on channel
	go func() {
		r, _ := http.Get(handle.redirectURI + "?code=the-code&state=state-xyz")
		if r != nil {
			r.Body.Close()
		}
	}()
	select {
	case code := <-handle.codeCh:
		if code != "the-code" {
			t.Fatalf("code=%q", code)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("callback code not delivered")
	}
}

func TestSubmitOAuthInputUnknownPrompt(t *testing.T) {
	svc := &Service{oauthSessions: map[string]*oauthSession{}}
	if svc.SubmitOAuthInput("nope", "x") {
		t.Fatal("unknown prompt must not be accepted")
	}
	fmt.Println("ok")
}

func TestEnsureOAuthAccessEarlyRefreshAndPermanentClear(t *testing.T) {
	access := fakeJWT(map[string]any{
		"https://api.openai.com/auth": map[string]any{"chatgpt_account_id": "acct-early"},
	})
	calls := 0
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls++
		body := mustReadBody(r)
		form, _ := url.ParseQuery(string(body))
		if form.Get("refresh_token") == "bad-refresh" {
			w.WriteHeader(400)
			_, _ = w.Write([]byte(`{"error":"invalid_grant"}`))
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{
			"access_token": access, "refresh_token": "fresh-refresh", "expires_in": 3600,
		})
	}))
	defer srv.Close()
	old := codexTokenURL
	codexTokenURL = srv.URL
	defer func() { codexTokenURL = old }()

	st, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	svc := &Service{Store: st, Secrets: store.NewSecrets(t.TempDir()), UserData: t.TempDir()}

	// 未到期但进入 60s 提前刷新窗口 -> 应触发刷新
	if err := svc.Secrets.Set("openai-codex", map[string]any{
		"type": "oauth", "access": "near-expiry", "refresh": "good-refresh",
		"expires": float64(time.Now().Add(30 * time.Second).UnixMilli()), "accountId": "acct-early",
	}); err != nil {
		t.Fatal(err)
	}
	if got := svc.ensureOAuthAccess("openai-codex"); got != access {
		t.Fatalf("early refresh: got %q calls=%d", got, calls)
	}
	if calls != 1 {
		t.Fatalf("refresh calls=%d want 1", calls)
	}
	// 永久拒绝 -> 清除凭据并返回空
	if err := svc.Secrets.Set("openai-codex", map[string]any{
		"type": "oauth", "access": "stale", "refresh": "bad-refresh",
		"expires": float64(time.Now().Add(-time.Hour).UnixMilli()), "accountId": "acct-early",
	}); err != nil {
		t.Fatal(err)
	}
	if got := svc.ensureOAuthAccess("openai-codex"); got != "" {
		t.Fatalf("permanent failure must return empty, got %q", got)
	}
	if _, ok := svc.Secrets.Get("openai-codex"); ok {
		t.Fatal("dead credential must be deleted after invalid_grant")
	}
}

func TestAdoptExistingCodexLogin(t *testing.T) {
	home := t.TempDir()
	// os.UserHomeDir prefers USERPROFILE on Windows (the dev machine), while
	// HOME is what it uses on macOS/Linux (the product target).
	t.Setenv("HOME", home)
	t.Setenv("USERPROFILE", home)
	st, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	svc := &Service{Store: st, Secrets: store.NewSecrets(t.TempDir()), UserData: t.TempDir()}

	// 缺文件 -> 明确错误
	if _, err := svc.AdoptExistingCodexLogin(); err == nil {
		t.Fatal("missing ~/.codex/auth.json must error")
	}
	// 写入假登录文件（JWT 带 exp）
	exp := time.Now().Add(2 * time.Hour).Unix()
	access := fakeJWT(map[string]any{
		"exp":                         float64(exp),
		"https://api.openai.com/auth": map[string]any{"chatgpt_account_id": "acct-adopt"},
	})
	if err := os.MkdirAll(filepath.Join(home, ".codex"), 0o755); err != nil {
		t.Fatal(err)
	}
	doc := map[string]any{"tokens": map[string]any{
		"access_token": access, "refresh_token": "adopt-refresh", "account_id": "acct-adopt",
	}}
	data, _ := json.Marshal(doc)
	if err := os.WriteFile(filepath.Join(home, ".codex", "auth.json"), data, 0o600); err != nil {
		t.Fatal(err)
	}
	imported, err := svc.AdoptExistingCodexLogin()
	if err != nil || !imported {
		t.Fatalf("adopt: %v imported=%v", err, imported)
	}
	entry, ok := svc.Secrets.Get("openai-codex")
	if !ok || entry["type"] != "oauth" || entry["access"] != access || entry["accountId"] != "acct-adopt" {
		t.Fatalf("adopted entry: %v", entry)
	}
	if expMS := oauthEntryExpiresMS(entry); expMS != exp*1000 {
		t.Fatalf("expires from JWT exp: got %d want %d", expMS, exp*1000)
	}
	// 凭据状态应报 oauth
	cfg, authType, _ := svc.CredentialStatus("openai-codex")
	if !cfg || authType != "oauth" {
		t.Fatalf("status after adopt: %v %q", cfg, authType)
	}
}
