package ai

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"html"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"time"

	"mediadesk-go/internal/store"
)

// Subscription OAuth (Anthropic Claude Pro/Max, OpenAI Codex/ChatGPT) native
// implementation. Flow shapes follow the public OAuth endpoints used by
// Claude Code / Codex CLI class clients: PKCE S256, loopback callback with
// manual-paste fallback, and (Codex) device-code polling. Credentials live
// in the same local secrets file (0600) as API keys, entry type "oauth".

var (
	anthropicClientID   = "9d1c250a-e61b-44d9-88ed-5944d1962f5e"
	anthropicAuthURL    = "https://claude.ai/oauth/authorize"
	anthropicTokenURL   = "https://platform.claude.com/v1/oauth/token"
	anthropicScopes     = "org:create_api_key user:profile user:inference user:sessions:claude_code user:mcp_servers user:file_upload"
	codexClientID       = "app_EMoamEEZ73f0CkXaXp7hrann"
	codexAuthURL        = "https://auth.openai.com/oauth/authorize"
	codexTokenURL       = "https://auth.openai.com/oauth/token"
	codexDeviceUserURL  = "https://auth.openai.com/api/accounts/deviceauth/usercode"
	codexDeviceTokenURL = "https://auth.openai.com/api/accounts/deviceauth/token"
	codexScope          = "openid profile email offline_access"
)

const (
	anthropicCallbackPort = 53692
	codexCallbackPort     = 1455
	codexRedirectURI      = "http://localhost:1455/auth/callback"
	codexDeviceRedirect   = "https://auth.openai.com/deviceauth/callback"
	codexDeviceVerifyURI  = "https://auth.openai.com/codex/device"
	defaultOAuthTimeout   = 10 * time.Minute
)

var ErrOAuthUnsupported = errors.New("该厂商不支持 OAuth 订阅登录")

type oauthSession struct {
	providerID string
	requestID  string
	verifier   string
	state      string
	promptCh   chan string
}

func (s *Service) emitOAuthEvent(requestID, providerID string, event map[string]any) {
	if s.OnOAuthEvent != nil {
		s.OnOAuthEvent(requestID, providerID, event)
	}
}

func randomHexBytes(n int) string {
	b := make([]byte, n)
	if _, err := rand.Read(b); err != nil {
		return fmt.Sprintf("%d", time.Now().UnixNano())
	}
	return hex.EncodeToString(b)
}

func base64URLNoPad(b []byte) string {
	return base64.RawURLEncoding.EncodeToString(b)
}

func challengeForVerifier(verifier string) string {
	sum := sha256.Sum256([]byte(verifier))
	return base64URLNoPad(sum[:])
}

func pkcePair() (verifier, challenge string) {
	b := make([]byte, 32)
	_, _ = rand.Read(b)
	verifier = base64URLNoPad(b)
	return verifier, challengeForVerifier(verifier)
}

// CredentialStatus reports configured/authType/maskedKey for catalog cards.
func (s *Service) CredentialStatus(providerID string) (configured bool, authType string, masked string) {
	entry, ok := s.Secrets.Get(providerID)
	if ok && entry["type"] == "oauth" {
		if access, _ := entry["access"].(string); strings.TrimSpace(access) != "" {
			return true, "oauth", ""
		}
		return false, "none", ""
	}
	key := s.Secrets.KeyOf(providerID)
	if strings.TrimSpace(key) != "" {
		return true, "api_key", store.MaskKey(key)
	}
	if p, found := s.providerByID(providerID); found && p.NoKeyAllowed {
		return true, "none", ""
	}
	return false, "none", ""
}

// providerCredential returns the usable secret for a provider: a fresh OAuth
// access token when an OAuth credential exists (refreshing if needed), else
// the stored API key.
// oauthFlowKey maps a provider id to its declared OAuth flow key via the
// builtin definition registry ("" when the provider has no flow).
func oauthFlowKey(providerID string) string {
	def, ok := builtinDefByID(providerID)
	if !ok {
		return ""
	}
	return def.OAuthFlow
}

func (s *Service) providerCredential(providerID string) (string, string, string) {
	entry, ok := s.Secrets.Get(providerID)
	if ok && entry["type"] == "oauth" {
		access := s.ensureOAuthAccess(providerID)
		accountID, _ := entry["accountId"].(string)
		if access != "" {
			return access, "oauth", accountID
		}
		return "", "oauth", accountID
	}
	key := s.Secrets.KeyOf(providerID)
	if strings.TrimSpace(key) != "" {
		return key, "api_key", ""
	}
	return "", "none", ""
}

func oauthEntryExpiresMS(entry map[string]any) int64 {
	switch v := entry["expires"].(type) {
	case float64:
		return int64(v)
	case int64:
		return v
	case int:
		return int64(v)
	}
	return 0
}

func (s *Service) ensureOAuthAccess(providerID string) string {
	entry, ok := s.Secrets.Get(providerID)
	if !ok || entry["type"] != "oauth" {
		return ""
	}
	access, _ := entry["access"].(string)
	expires := oauthEntryExpiresMS(entry)
	// Refresh proactively inside the last minute before expiry (the stored
	// Anthropic expiry already carries a 5-minute skew; Codex is exact).
	if access != "" && expires > 0 && time.Now().UnixMilli() < expires-60_000 {
		return access
	}
	refresh, _ := entry["refresh"].(string)
	if refresh == "" {
		if expires > 0 && time.Now().UnixMilli() >= expires {
			return ""
		}
		return access
	}
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	var refreshed map[string]any
	var err error
	switch oauthFlowKey(providerID) {
	case "anthropic":
		refreshed, err = refreshAnthropicToken(ctx, refresh)
	case "codex":
		refreshed, err = refreshCodexToken(ctx, refresh)
	default:
		return access
	}
	if err != nil {
		// Permanent rejection (expired/reused/revoked refresh token): drop the
		// dead credential so the UI falls back to "not configured" and the
		// user re-logs in, instead of failing every call cryptically.
		var httpErr *oauthHTTPError
		if errors.As(err, &httpErr) && (httpErr.status == 400 || httpErr.status == 401) {
			_ = s.Secrets.Delete(providerID)
			return ""
		}
		return access
	}
	_ = s.Secrets.Set(providerID, refreshed)
	if next, _ := refreshed["access"].(string); next != "" {
		return next
	}
	return access
}

func saveOAuthEntry(s *Service, providerID, access, refresh string, expiresMS int64, accountID string) error {
	entry := map[string]any{
		"type":    "oauth",
		"access":  access,
		"refresh": refresh,
		"expires": expiresMS,
	}
	if accountID != "" {
		entry["accountId"] = accountID
	}
	return s.Secrets.Set(providerID, entry)
}

// SubmitOAuthInput delivers a prompt answer (manual code / select choice)
// from the settings UI into the running login flow.
func (s *Service) SubmitOAuthInput(promptID, value string) bool {
	s.oauthMu.Lock()
	session, ok := s.oauthSessions[promptID]
	s.oauthMu.Unlock()
	if !ok || session == nil {
		return false
	}
	select {
	case session.promptCh <- value:
		return true
	default:
		return false
	}
}

func (s *Service) registerOAuthPrompt(session *oauthSession) string {
	promptID := randomHexBytes(12)
	s.oauthMu.Lock()
	if s.oauthSessions == nil {
		s.oauthSessions = map[string]*oauthSession{}
	}
	s.oauthSessions[promptID] = session
	s.oauthMu.Unlock()
	return promptID
}

func (s *Service) unregisterOAuthSession(session *oauthSession) {
	s.oauthMu.Lock()
	defer s.oauthMu.Unlock()
	for id, candidate := range s.oauthSessions {
		if candidate == session {
			delete(s.oauthSessions, id)
		}
	}
}

type oauthCallbackHandle struct {
	redirectURI string
	codeCh      chan string
	errCh       chan error
	server      *http.Server
}

func startOAuthCallback(preferredPort int, path, expectedState, providerName string) (*oauthCallbackHandle, error) {
	codeCh := make(chan string, 1)
	errCh := make(chan error, 1)
	mux := http.NewServeMux()
	mux.HandleFunc(path, func(w http.ResponseWriter, r *http.Request) {
		query := r.URL.Query()
		if expectedState != "" && query.Get("state") != expectedState {
			w.Header().Set("Content-Type", "text/html; charset=utf-8")
			w.WriteHeader(http.StatusBadRequest)
			_, _ = w.Write([]byte("<h1>登录失败</h1><p>state 不匹配，请回到 MediaDesk 重新发起登录。</p>"))
			return
		}
		if errText := query.Get("error"); errText != "" {
			desc := query.Get("error_description")
			if desc == "" {
				desc = errText
			}
			w.Header().Set("Content-Type", "text/html; charset=utf-8")
			w.WriteHeader(http.StatusBadRequest)
			_, _ = w.Write([]byte("<h1>授权失败</h1><p>" + html.EscapeString(desc) + "</p>"))
			select {
			case errCh <- fmt.Errorf("%s authorization failed: %s", providerName, desc):
			default:
			}
			return
		}
		code := query.Get("code")
		if code == "" {
			w.Header().Set("Content-Type", "text/html; charset=utf-8")
			w.WriteHeader(http.StatusBadRequest)
			_, _ = w.Write([]byte("<h1>登录失败</h1><p>缺少授权码，请回到 MediaDesk 重新发起登录。</p>"))
			return
		}
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte("<h1>登录成功</h1><p>可以关闭此页面，回到 MediaDesk 继续。</p>"))
		select {
		case codeCh <- code:
		default:
		}
	})
	listener, err := net.Listen("tcp", fmt.Sprintf("127.0.0.1:%d", preferredPort))
	if err != nil {
		listener, err = net.Listen("tcp", "127.0.0.1:0")
		if err != nil {
			return nil, err
		}
	}
	port := listener.Addr().(*net.TCPAddr).Port
	server := &http.Server{Handler: mux}
	go func() { _ = server.Serve(listener) }()
	return &oauthCallbackHandle{
		redirectURI: fmt.Sprintf("http://localhost:%d%s", port, path),
		codeCh:      codeCh,
		errCh:       errCh,
		server:      server,
	}, nil
}

func (h *oauthCallbackHandle) close() {
	if h != nil && h.server != nil {
		_ = h.server.Close()
	}
}

func openBrowserBestEffort(rawURL string) {
	var cmd *exec.Cmd
	switch runtime.GOOS {
	case "darwin":
		cmd = exec.Command("open", rawURL)
	case "linux":
		cmd = exec.Command("xdg-open", rawURL)
	default:
		return
	}
	_ = cmd.Start()
}

func parseAuthorizationInput(input string) (code, state string) {
	value := strings.TrimSpace(input)
	if value == "" {
		return "", ""
	}
	if parsed, err := url.Parse(value); err == nil && parsed.Scheme != "" {
		return parsed.Query().Get("code"), parsed.Query().Get("state")
	}
	if strings.Contains(value, "#") {
		parts := strings.SplitN(value, "#", 2)
		return parts[0], parts[1]
	}
	if strings.Contains(value, "code=") {
		if values, err := url.ParseQuery(value); err == nil {
			return values.Get("code"), values.Get("state")
		}
	}
	return value, ""
}

func oauthHTTPClient() *http.Client { return &http.Client{Timeout: 30 * time.Second} }

type oauthHTTPError struct {
	status int
	body   string
}

func (e *oauthHTTPError) Error() string {
	return fmt.Sprintf("token 请求失败（HTTP %d）：%s", e.status, strings.TrimSpace(e.body))
}

func postOAuthJSON(ctx context.Context, url string, body map[string]any) (map[string]any, error) {
	payload, _ := json.Marshal(body)
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, url, strings.NewReader(string(payload)))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json")
	resp, err := oauthHTTPClient().Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	data, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, &oauthHTTPError{status: resp.StatusCode, body: string(data)}
	}
	var out map[string]any
	if err := json.Unmarshal(data, &out); err != nil {
		return nil, fmt.Errorf("token 响应不是合法 JSON")
	}
	return out, nil
}

func postOAuthForm(ctx context.Context, url string, form url.Values) (map[string]any, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, url, strings.NewReader(form.Encode()))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	req.Header.Set("Accept", "application/json")
	resp, err := oauthHTTPClient().Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	data, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, &oauthHTTPError{status: resp.StatusCode, body: string(data)}
	}
	var out map[string]any
	if err := json.Unmarshal(data, &out); err != nil {
		return nil, fmt.Errorf("token 响应不是合法 JSON")
	}
	return out, nil
}

func oauthTokenEntry(token map[string]any, skewMS int64) (access, refresh string, expiresMS int64, err error) {
	access, _ = token["access_token"].(string)
	refresh, _ = token["refresh_token"].(string)
	expiresIn, _ := token["expires_in"].(float64)
	if access == "" {
		return "", "", 0, fmt.Errorf("token 响应缺少 access_token")
	}
	expiresMS = time.Now().UnixMilli() + int64(expiresIn)*1000 - skewMS
	return access, refresh, expiresMS, nil
}

// StartOAuthLogin runs the full interactive login for a subscription
// provider. Progress goes through OnOAuthEvent; manual inputs arrive via
// SubmitOAuthInput. Blocks until success, failure, or flow timeout.
func (s *Service) StartOAuthLogin(ctx context.Context, providerID string) error {
	requestID := randomHexBytes(8)
	switch oauthFlowKey(providerID) {
	case "anthropic":
		return s.loginAnthropic(ctx, requestID)
	case "codex":
		return s.loginCodex(ctx, requestID)
	default:
		return fmt.Errorf("%w：%s", ErrOAuthUnsupported, providerID)
	}
}

func (s *Service) waitCodeOrManual(ctx context.Context, session *oauthSession, cb *oauthCallbackHandle) (code string, manual string, err error) {
	if cb == nil {
		select {
		case <-ctx.Done():
			return "", "", ctx.Err()
		case value := <-session.promptCh:
			return "", value, nil
		}
	}
	select {
	case <-ctx.Done():
		return "", "", ctx.Err()
	case c := <-cb.codeCh:
		return c, "", nil
	case e := <-cb.errCh:
		return "", "", e
	case value := <-session.promptCh:
		return "", value, nil
	}
}

func (s *Service) loginAnthropic(ctx context.Context, requestID string) error {
	verifier, challenge := pkcePair()
	state := randomHexBytes(16)
	cb, _ := startOAuthCallback(anthropicCallbackPort, "/callback", state, "Anthropic")
	redirectURI := "http://localhost:53692/callback"
	if cb != nil {
		redirectURI = cb.redirectURI
		defer cb.close()
	}
	session := &oauthSession{providerID: "anthropic", requestID: requestID, verifier: verifier, state: state, promptCh: make(chan string, 1)}
	defer s.unregisterOAuthSession(session)
	params := url.Values{}
	params.Set("code", "true")
	params.Set("client_id", anthropicClientID)
	params.Set("response_type", "code")
	params.Set("redirect_uri", redirectURI)
	params.Set("scope", anthropicScopes)
	params.Set("code_challenge", challenge)
	params.Set("code_challenge_method", "S256")
	params.Set("state", state)
	authURL := anthropicAuthURL + "?" + params.Encode()
	s.emitOAuthEvent(requestID, "anthropic", map[string]any{
		"type": "auth_url", "url": authURL,
		"instructions": "在浏览器完成登录；若浏览器不在本机，也可把最终跳转地址粘贴到下方输入框。",
	})
	openBrowserBestEffort(authURL)
	promptID := s.registerOAuthPrompt(session)
	s.emitOAuthEvent(requestID, "anthropic", map[string]any{
		"type": "prompt", "promptId": promptID, "promptType": "text",
		"promptMessage": "完成登录后粘贴授权码或最终跳转 URL（也可以直接在浏览器里点完由回调自动完成）：",
		"placeholder":   redirectURI,
	})
	flowCtx, cancel := context.WithTimeout(ctx, defaultOAuthTimeout)
	defer cancel()
	code, manual, err := s.waitCodeOrManual(flowCtx, session, cb)
	if err != nil {
		return err
	}
	exchangeState := state
	if manual != "" {
		parsedCode, parsedState := parseAuthorizationInput(manual)
		if parsedState != "" && parsedState != state {
			return fmt.Errorf("OAuth state 不匹配")
		}
		code = parsedCode
		if parsedState != "" {
			exchangeState = parsedState
		}
	}
	if code == "" {
		return fmt.Errorf("缺少授权码")
	}
	s.emitOAuthEvent(requestID, "anthropic", map[string]any{"type": "progress", "message": "正在交换授权码…"})
	token, err := postOAuthJSON(flowCtx, anthropicTokenURL, map[string]any{
		"grant_type":    "authorization_code",
		"client_id":     anthropicClientID,
		"code":          code,
		"state":         exchangeState,
		"redirect_uri":  redirectURI,
		"code_verifier": verifier,
	})
	if err != nil {
		return err
	}
	access, refresh, expiresMS, err := oauthTokenEntry(token, 5*60*1000)
	if err != nil {
		return err
	}
	if err := saveOAuthEntry(s, "anthropic", access, refresh, expiresMS, ""); err != nil {
		return err
	}
	s.emitOAuthEvent(requestID, "anthropic", map[string]any{"type": "success", "message": "登录成功"})
	return nil
}

func refreshAnthropicToken(ctx context.Context, refreshToken string) (map[string]any, error) {
	token, err := postOAuthJSON(ctx, anthropicTokenURL, map[string]any{
		"grant_type":    "refresh_token",
		"client_id":     anthropicClientID,
		"refresh_token": refreshToken,
	})
	if err != nil {
		return nil, err
	}
	access, refresh, expiresMS, err := oauthTokenEntry(token, 5*60*1000)
	if err != nil {
		return nil, err
	}
	if refresh == "" {
		refresh = refreshToken
	}
	return map[string]any{"type": "oauth", "access": access, "refresh": refresh, "expires": expiresMS}, nil
}

// ---------- OpenAI Codex (ChatGPT subscription) ----------

// RevokeOAuthIfAny best-effort revokes a stored OAuth refresh token before
// logout deletes it (Codex CLI pattern). Failures are silent by design.
func (s *Service) RevokeOAuthIfAny(providerID string) {
	entry, ok := s.Secrets.Get(providerID)
	if !ok || entry["type"] != "oauth" {
		return
	}
	token, _ := entry["refresh"].(string)
	if token == "" {
		token, _ = entry["access"].(string)
	}
	if token == "" {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	switch oauthFlowKey(providerID) {
	case "anthropic":
		_, _ = postOAuthJSON(ctx, anthropicRevokeURL, map[string]any{
			"client_id": anthropicClientID, "token": token, "token_type_hint": "refresh_token",
		})
	case "codex":
		_, _ = postOAuthForm(ctx, codexRevokeURL, url.Values{
			"client_id": {codexClientID}, "token": {token}, "token_type_hint": {"refresh_token"},
		})
	}
}

var anthropicRevokeURL = "https://platform.claude.com/v1/oauth/revoke"
var codexRevokeURL = "https://auth.openai.com/oauth/revoke"

// AdoptExistingCodexLogin imports the machine-local Codex CLI sign-in
// (~/.codex/auth.json, plain file) into our credential store, the same
// discovery pattern local agent gateways use. File-to-file only: no OS
// keychain access. The stored entry then refreshes through the normal
// OAuth refresh path.
func (s *Service) AdoptExistingCodexLogin() (bool, error) {
	home, err := os.UserHomeDir()
	if err != nil || home == "" {
		return false, fmt.Errorf("无法确定主目录")
	}
	path := filepath.Join(home, ".codex", "auth.json")
	data, err := os.ReadFile(path)
	if err != nil {
		return false, fmt.Errorf("未找到本机 Codex 登录文件（~/.codex/auth.json），请先在 Codex CLI 里完成登录")
	}
	var doc struct {
		Tokens struct {
			AccessToken  string `json:"access_token"`
			RefreshToken string `json:"refresh_token"`
			AccountID    string `json:"account_id"`
		} `json:"tokens"`
	}
	if json.Unmarshal(data, &doc) != nil || strings.TrimSpace(doc.Tokens.AccessToken) == "" {
		return false, fmt.Errorf("Codex 登录文件里没有可用令牌")
	}
	accountID := doc.Tokens.AccountID
	if accountID == "" {
		accountID = codexAccountID(doc.Tokens.AccessToken)
	}
	if accountID == "" {
		return false, fmt.Errorf("Codex 登录文件缺少账号 ID")
	}
	if err := saveOAuthEntry(s, "openai-codex", doc.Tokens.AccessToken, doc.Tokens.RefreshToken, jwtExpiryMS(doc.Tokens.AccessToken), accountID); err != nil {
		return false, err
	}
	return true, nil
}

func jwtExpiryMS(token string) int64 {
	payload := decodeJWTPayload(token)
	if payload == nil {
		return 0
	}
	switch exp := payload["exp"].(type) {
	case float64:
		return int64(exp) * 1000
	case string:
		if n, err := parsePositiveInt(exp); err == nil {
			return int64(n) * 1000
		}
	}
	return 0
}
