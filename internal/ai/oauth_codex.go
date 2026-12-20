package ai

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"
)

func decodeJWTPayload(token string) map[string]any {
	parts := strings.Split(token, ".")
	if len(parts) != 3 {
		return nil
	}
	raw, err := base64.RawURLEncoding.DecodeString(parts[1])
	if err != nil {
		// tolerates padded encodings
		raw, err = base64.URLEncoding.DecodeString(parts[1])
		if err != nil {
			return nil
		}
	}
	var out map[string]any
	if json.Unmarshal(raw, &out) != nil {
		return nil
	}
	return out
}

func codexAccountID(accessToken string) string {
	payload := decodeJWTPayload(accessToken)
	if payload == nil {
		return ""
	}
	claim, _ := payload["https://api.openai.com/auth"].(map[string]any)
	if claim == nil {
		return ""
	}
	accountID, _ := claim["chatgpt_account_id"].(string)
	return accountID
}

func codexEntryFromToken(token map[string]any, previousRefresh string) (map[string]any, error) {
	access, refresh, expiresMS, err := oauthTokenEntry(token, 0)
	if err != nil {
		return nil, err
	}
	if refresh == "" {
		refresh = previousRefresh
	}
	accountID := codexAccountID(access)
	if accountID == "" {
		return nil, fmt.Errorf("access token 中未找到 ChatGPT 账号 ID")
	}
	return map[string]any{
		"type": "oauth", "access": access, "refresh": refresh,
		"expires": expiresMS, "accountId": accountID,
	}, nil
}

func exchangeCodexCode(ctx context.Context, code, verifier, redirectURI string) (map[string]any, error) {
	token, err := postOAuthForm(ctx, codexTokenURL, url.Values{
		"grant_type":    {"authorization_code"},
		"client_id":     {codexClientID},
		"code":          {code},
		"code_verifier": {verifier},
		"redirect_uri":  {redirectURI},
	})
	if err != nil {
		return nil, err
	}
	return codexEntryFromToken(token, "")
}

func refreshCodexToken(ctx context.Context, refreshToken string) (map[string]any, error) {
	token, err := postOAuthForm(ctx, codexTokenURL, url.Values{
		"grant_type":    {"refresh_token"},
		"refresh_token": {refreshToken},
		"client_id":     {codexClientID},
	})
	if err != nil {
		return nil, err
	}
	return codexEntryFromToken(token, refreshToken)
}

func (s *Service) loginCodex(ctx context.Context, requestID string) error {
	session := &oauthSession{providerID: "openai-codex", requestID: requestID, promptCh: make(chan string, 1)}
	defer s.unregisterOAuthSession(session)
	flowCtx, cancel := context.WithTimeout(ctx, defaultOAuthTimeout)
	defer cancel()
	// method select
	selectPromptID := s.registerOAuthPrompt(session)
	s.emitOAuthEvent(requestID, "openai-codex", map[string]any{
		"type": "prompt", "promptId": selectPromptID, "promptType": "select",
		"promptMessage": "选择登录方式：",
		"options": []map[string]any{
			{"id": "browser", "label": "浏览器登录（推荐）"},
			{"id": "device_code", "label": "设备码登录"},
		},
	})
	var method string
	select {
	case <-flowCtx.Done():
		return flowCtx.Err()
	case method = <-session.promptCh:
	}
	if method == "device_code" {
		return s.loginCodexDevice(flowCtx, requestID, session)
	}
	return s.loginCodexBrowser(flowCtx, requestID, session)
}

func (s *Service) loginCodexBrowser(ctx context.Context, requestID string, session *oauthSession) error {
	verifier, challenge := pkcePair()
	state := randomHexBytes(16)
	session.verifier = verifier
	session.state = state
	cb, _ := startOAuthCallback(codexCallbackPort, "/auth/callback", state, "OpenAI")
	redirectURI := codexRedirectURI
	if cb != nil {
		redirectURI = cb.redirectURI
		defer cb.close()
	}
	params := url.Values{}
	params.Set("response_type", "code")
	params.Set("client_id", codexClientID)
	params.Set("redirect_uri", redirectURI)
	params.Set("scope", codexScope)
	params.Set("code_challenge", challenge)
	params.Set("code_challenge_method", "S256")
	params.Set("state", state)
	params.Set("id_token_add_organizations", "true")
	params.Set("codex_cli_simplified_flow", "true")
	params.Set("originator", "mediadesk-go")
	authURL := codexAuthURL + "?" + params.Encode()
	s.emitOAuthEvent(requestID, "openai-codex", map[string]any{
		"type": "auth_url", "url": authURL,
		"instructions": "浏览器应已打开，完成登录即可回到应用。",
	})
	openBrowserBestEffort(authURL)
	promptID := s.registerOAuthPrompt(session)
	s.emitOAuthEvent(requestID, "openai-codex", map[string]any{
		"type": "prompt", "promptId": promptID, "promptType": "text",
		"promptMessage": "Complete login in your browser, or paste the authorization code / redirect URL here:",
		"placeholder":   redirectURI,
	})
	code, manual, err := s.waitCodeOrManual(ctx, session, cb)
	if err != nil {
		return err
	}
	if manual != "" {
		parsedCode, parsedState := parseAuthorizationInput(manual)
		if parsedState != "" && parsedState != state {
			return fmt.Errorf("OAuth state 不匹配")
		}
		code = parsedCode
	}
	if code == "" {
		return fmt.Errorf("缺少授权码")
	}
	s.emitOAuthEvent(requestID, "openai-codex", map[string]any{"type": "progress", "message": "正在交换授权码…"})
	entry, err := exchangeCodexCode(ctx, code, verifier, redirectURI)
	if err != nil {
		return err
	}
	if err := s.Secrets.Set("openai-codex", entry); err != nil {
		return err
	}
	s.emitOAuthEvent(requestID, "openai-codex", map[string]any{"type": "success", "message": "登录成功"})
	return nil
}

func (s *Service) loginCodexDevice(ctx context.Context, requestID string, session *oauthSession) error {
	payload, _ := json.Marshal(map[string]any{"client_id": codexClientID})
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, codexDeviceUserURL, strings.NewReader(string(payload)))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	resp, err := oauthHTTPClient().Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	data, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("设备码请求失败（HTTP %d）：%s", resp.StatusCode, strings.TrimSpace(string(data)))
	}
	var device struct {
		DeviceAuthID string `json:"device_auth_id"`
		UserCode     string `json:"user_code"`
		Interval     any    `json:"interval"`
	}
	if json.Unmarshal(data, &device) != nil || device.DeviceAuthID == "" || device.UserCode == "" {
		return fmt.Errorf("设备码响应格式不正确")
	}
	intervalSeconds := 5
	switch v := device.Interval.(type) {
	case float64:
		intervalSeconds = int(v)
	case string:
		if n, err := parsePositiveInt(v); err == nil {
			intervalSeconds = n
		}
	}
	if intervalSeconds < 1 {
		intervalSeconds = 5
	}
	s.emitOAuthEvent(requestID, "openai-codex", map[string]any{
		"type": "device_code", "userCode": device.UserCode,
		"verificationUri": codexDeviceVerifyURI,
		"message":         "在浏览器打开验证地址并输入设备码完成授权",
	})
	deadline := time.Now().Add(15 * time.Minute)
	for time.Now().Before(deadline) {
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(time.Duration(intervalSeconds) * time.Second):
		}
		pollPayload, _ := json.Marshal(map[string]any{
			"device_auth_id": device.DeviceAuthID,
			"user_code":      device.UserCode,
		})
		pollReq, perr := http.NewRequestWithContext(ctx, http.MethodPost, codexDeviceTokenURL, strings.NewReader(string(pollPayload)))
		if perr != nil {
			return perr
		}
		pollReq.Header.Set("Content-Type", "application/json")
		pollResp, perr := oauthHTTPClient().Do(pollReq)
		if perr != nil {
			return perr
		}
		pollData, _ := io.ReadAll(io.LimitReader(pollResp.Body, 1<<20))
		pollResp.Body.Close()
		if pollResp.StatusCode == http.StatusOK {
			var granted struct {
				AuthorizationCode string `json:"authorization_code"`
				CodeVerifier      string `json:"code_verifier"`
			}
			if json.Unmarshal(pollData, &granted) != nil || granted.AuthorizationCode == "" || granted.CodeVerifier == "" {
				return fmt.Errorf("设备码授权响应缺少授权码")
			}
			s.emitOAuthEvent(requestID, "openai-codex", map[string]any{"type": "progress", "message": "正在交换授权码…"})
			entry, err := exchangeCodexCode(ctx, granted.AuthorizationCode, granted.CodeVerifier, codexDeviceRedirect)
			if err != nil {
				return err
			}
			if err := s.Secrets.Set("openai-codex", entry); err != nil {
				return err
			}
			s.emitOAuthEvent(requestID, "openai-codex", map[string]any{"type": "success", "message": "登录成功"})
			return nil
		}
		if pollResp.StatusCode == 403 || pollResp.StatusCode == 404 {
			continue
		}
		var errPayload struct {
			Error any `json:"error"`
		}
		_ = json.Unmarshal(pollData, &errPayload)
		codeText := ""
		switch e := errPayload.Error.(type) {
		case string:
			codeText = e
		case map[string]any:
			codeText, _ = e["code"].(string)
		}
		if codeText == "deviceauth_authorization_pending" {
			continue
		}
		if codeText == "slow_down" {
			intervalSeconds += 5
			continue
		}
		return fmt.Errorf("设备码授权失败（HTTP %d）：%s", pollResp.StatusCode, strings.TrimSpace(string(pollData)))
	}
	return fmt.Errorf("设备码登录超时（15 分钟内未完成授权）")
}

func parsePositiveInt(s string) (int, error) {
	n := 0
	for _, c := range strings.TrimSpace(s) {
		if c < '0' || c > '9' {
			return 0, fmt.Errorf("not a number")
		}
		n = n*10 + int(c-'0')
	}
	if n <= 0 {
		return 0, fmt.Errorf("not positive")
	}
	return n, nil
}
