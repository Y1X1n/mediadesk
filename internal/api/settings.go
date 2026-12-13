package api

// 设置域：模型目录、密钥、DeepSeek/ASR/解析器配置、MCP 与飞书配置。
import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"net/url"
	"os/exec"
	"runtime"
	"strings"
	"time"

	"mediadesk-go/internal/ai"
	"mediadesk-go/internal/collectors"
	"mediadesk-go/internal/store"
)

// ---------- settings ----------

func (s *Server) handleSettingsInfo(w http.ResponseWriter) {
	writeOK(w, s.localInfo())
}

func (s *Server) modelsConfig() map[string]any {
	var cfg map[string]any
	if ok, _ := s.Store.GetSetting("models.default", &cfg); !ok || cfg == nil {
		cfg = map[string]any{"chat": nil, "utility": nil, "image": nil}
	}
	for _, field := range []string{"chat", "utility", "image"} {
		if _, present := cfg[field]; !present {
			cfg[field] = nil
		}
	}
	return cfg
}

func (s *Server) customProviders() []any {
	var list []any
	if ok, _ := s.Store.GetSetting("models.custom_providers", &list); !ok || list == nil {
		return []any{}
	}
	return list
}

// providerSupportsOAuth derives the OAuth badge from the builtin provider
// definition (auth type + declared flow), not from hardcoded ids.
func providerSupportsOAuth(id string) bool {
	def, ok := ai.BuiltinProviderDef(id)
	return ok && def.SupportsOAuth()
}

func (s *Server) catalog() map[string]any {
	providers := []any{}
	var entries []ai.ProviderConfig
	if s.AI != nil {
		entries = s.AI.CatalogProviders()
	}
	for _, p := range entries {
		kind := p.Source
		if kind == "" {
			if _, isBuiltin := ai.BuiltinProviderDef(p.ID); isBuiltin {
				kind = "builtin"
			} else {
				kind = "custom"
			}
		}
		configured, authType, masked := false, "none", ""
		if s.AI != nil {
			configured, authType, masked = s.AI.CredentialStatus(p.ID)
		} else if key := s.Secrets.KeyOf(p.ID); strings.TrimSpace(key) != "" {
			configured, authType, masked = true, "api_key", store.MaskKey(key)
		}
		imageModels := p.ImageModels
		if imageModels == nil {
			imageModels = []string{}
		}
		models := p.Models
		if models == nil {
			models = []string{}
		}
		headers := p.Headers
		if headers == nil {
			headers = map[string]string{}
		}
		providers = append(providers, map[string]any{
			"id": p.ID, "name": p.Name, "kind": kind,
			"protocol": p.Protocol, "headers": headers,
			"configured":    configured,
			"authType":      authType,
			"supportsOAuth": providerSupportsOAuth(p.ID),
			"maskedKey":     masked,
			"baseUrl":       p.BaseURL,
			"models":        models,
			"imageModels":   imageModels,
			"hidden":        p.Hidden,
		})
	}
	return map[string]any{
		"providers":       providers,
		"defaults":        s.modelsConfig(),
		"customProviders": s.customProviders(),
	}
}

func (s *Server) handleCatalog(w http.ResponseWriter) { writeOK(w, s.catalog()) }

func (s *Server) handleSaveDefaults(w http.ResponseWriter, args []json.RawMessage) {
	cfg := s.modelsConfig()
	input := argObject(args, 0)
	found := false
	for _, field := range []string{"chat", "utility", "image"} {
		value, present := input[field]
		if !present {
			continue
		}
		found = true
		if value != nil {
			m, ok := value.(map[string]any)
			if !ok || strings.TrimSpace(strField(m, "provider")) == "" || strings.TrimSpace(strField(m, "id")) == "" {
				s.writeErr(w, "ERR_INVALID_ARGUMENT", "请选择有效的模型或清除该项。")
				return
			}
		}
		cfg[field] = value
	}
	if !found {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "未提供模型设置，原配置已保留。")
		return
	}
	if err := s.Store.SetSetting("models.default", cfg); err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	writeOK(w, s.catalog())
}

func (s *Server) handleSaveCustomProviders(w http.ResponseWriter, args []json.RawMessage) {
	var list []any
	if len(args) > 0 {
		_ = json.Unmarshal(args[0], &list)
	}
	for _, raw := range list {
		entry, _ := raw.(map[string]any)
		if entry == nil {
			continue
		}
		if proto, ok := entry["protocol"].(string); ok && strings.TrimSpace(proto) != "" {
			switch strings.TrimSpace(proto) {
			case "openai-completions", "anthropic-messages", "google-generate", "codex-responses":
			default:
				s.writeErr(w, "ERR_INVALID_ARGUMENT", "自定义供应商协议不合法。")
				return
			}
		}
		if baseURL, ok := entry["baseUrl"].(string); ok && strings.TrimSpace(baseURL) != "" {
			parsed, err := url.Parse(strings.TrimSpace(baseURL))
			if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.Host == "" {
				s.writeErr(w, "ERR_INVALID_ARGUMENT", "自定义供应商 Base URL 不合法。")
				return
			}
		}
	}
	if list == nil {
		list = []any{}
	}
	if err := s.Store.SetSetting("models.custom_providers", list); err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	writeOK(w, s.catalog())
}

// handleSaveProviderOverride applies a user override (endpoint replacement
// and/or hidden flag) for one provider. Absent fields keep their current
// override value; an empty baseUrl clears the endpoint override.
func (s *Server) handleSaveProviderOverride(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	id := strField(obj, "id")
	if id == "" {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "缺少供应商 id")
		return
	}
	if s.AI == nil {
		s.writeErr(w, "ERR_UNAVAILABLE", "AI 服务未初始化。")
		return
	}
	found := false
	for _, p := range s.AI.CatalogProviders() {
		if p.ID == id {
			found = true
			break
		}
	}
	if !found {
		s.writeErr(w, "ERR_NOT_FOUND", "供应商不存在。")
		return
	}
	var overrides map[string]map[string]any
	if ok, _ := s.Store.GetSetting("models.provider_overrides", &overrides); !ok || overrides == nil {
		overrides = map[string]map[string]any{}
	}
	current := overrides[id]
	if current == nil {
		current = map[string]any{}
	}
	if _, present := obj["baseUrl"]; present {
		base := strings.TrimSpace(strField(obj, "baseUrl"))
		if base != "" {
			parsed, err := url.Parse(base)
			if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.Host == "" {
				s.writeErr(w, "ERR_INVALID_ARGUMENT", "Base URL 不合法。")
				return
			}
			current["baseUrl"] = strings.TrimRight(base, "/")
		} else {
			delete(current, "baseUrl")
		}
	}
	if rawModels, present := obj["models"]; present {
		arr, ok := rawModels.([]any)
		if !ok {
			s.writeErr(w, "ERR_INVALID_ARGUMENT", "models 必须是字符串数组。")
			return
		}
		if len(arr) > 500 {
			s.writeErr(w, "ERR_INVALID_ARGUMENT", "模型列表过长（最多 500 个）。")
			return
		}
		cleaned := []string{}
		for _, item := range arr {
			mid, isStr := item.(string)
			if !isStr || strings.TrimSpace(mid) == "" || len(mid) > 200 {
				s.writeErr(w, "ERR_INVALID_ARGUMENT", "模型 ID 不合法。")
				return
			}
			cleaned = append(cleaned, strings.TrimSpace(mid))
		}
		if len(cleaned) == 0 {
			delete(current, "models")
		} else {
			current["models"] = cleaned
		}
	}
	if rawHeaders, present := obj["headers"]; present {
		hmap, isMap := rawHeaders.(map[string]any)
		if !isMap {
			s.writeErr(w, "ERR_INVALID_ARGUMENT", "headers 必须是对象。")
			return
		}
		cleaned := map[string]any{}
		for hk, hv := range hmap {
			hvStr, isStr := hv.(string)
			name := strings.TrimSpace(hk)
			if !isStr || name == "" || len(name) > 100 || len(strings.TrimSpace(hvStr)) > 500 {
				s.writeErr(w, "ERR_INVALID_ARGUMENT", "Headers 键值不合法（每行一个 Name: Value）。")
				return
			}
			switch strings.ToLower(name) {
			case "authorization", "proxy-authorization", "x-api-key", "api-key", "cookie", "host", "content-length", "content-type":
				s.writeErr(w, "ERR_INVALID_ARGUMENT", "不允许自定义凭据类请求头："+name)
				return
			}
			cleaned[name] = strings.TrimSpace(hvStr)
		}
		if len(cleaned) == 0 {
			delete(current, "headers")
		} else {
			current["headers"] = cleaned
		}
	}
	if _, present := obj["hidden"]; present {
		if obj["hidden"] == true {
			current["hidden"] = true
		} else {
			delete(current, "hidden")
		}
	}
	if len(current) == 0 {
		delete(overrides, id)
	} else {
		overrides[id] = current
	}
	if err := s.Store.SetSetting("models.provider_overrides", overrides); err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	writeOK(w, s.catalog())
}

func (s *Server) handleDiscoverModels(w http.ResponseWriter, args []json.RawMessage) {
	if s.AI == nil {
		s.writeErr(w, "ERR_UNAVAILABLE", "AI 服务未初始化。")
		return
	}
	obj := argObject(args, 0)
	providerID := strField(obj, "provider")
	if providerID == "" {
		providerID = strField(obj, "providerId")
	}
	if providerID == "" {
		providerID = argString(args, 0)
	}
	if providerID == "" {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "缺少 provider。")
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 40*time.Second)
	defer cancel()
	models, err := s.AI.DiscoverModels(ctx, providerID)
	if err != nil {
		s.writeErr(w, "ERR_PROVIDER_REQUEST", s.sanitizeSecrets(err.Error()))
		return
	}
	writeOK(w, map[string]any{"models": models})
}

func (s *Server) handleUsageLedger(w http.ResponseWriter, args []json.RawMessage) {
	if s.AI == nil {
		s.writeErr(w, "ERR_UNAVAILABLE", "模型用量暂不可读取。")
		return
	}
	days := 30
	if len(args) > 0 {
		var n int
		if json.Unmarshal(args[0], &n) == nil && n > 0 && n <= 365 {
			days = n
		} else if v, ok := argObject(args, 0)["days"].(float64); ok && v > 0 && v <= 365 {
			days = int(v)
		}
	}
	rows, err := s.AI.LoadUsageLedger(days)
	if err != nil {
		s.writeErr(w, "ERR_DB", "无法读取模型用量，请检查本地索引后重试。")
		return
	}
	var totalReq, totalIn, totalOut int64
	for _, r := range rows {
		totalReq += r.Requests
		totalIn += r.InputTokens
		totalOut += r.OutputTokens
	}
	writeOK(w, map[string]any{
		"rows": rows, "totalRequests": totalReq,
		"totalInputTokens": totalIn, "totalOutputTokens": totalOut,
		"days": days,
	})
}

func (s *Server) handleSaveKey(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	providerID := strField(obj, "providerId")
	key := strField(obj, "key")
	if providerID == "" {
		// saveResolverToken passes the token directly as a bare string argument.
		if len(args) > 0 {
			var bare string
			if json.Unmarshal(args[0], &bare) == nil && bare != "" {
				providerID = "resolver-token"
				key = bare
			}
		}
	}
	if providerID == "" || strings.TrimSpace(key) == "" {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "缺少 providerId 或 key")
		return
	}
	if err := s.Secrets.Set(providerID, map[string]any{"type": "api_key", "key": key}); err != nil {
		s.writeErr(w, "ERR_IO", err.Error())
		return
	}
	writeOK(w, map[string]any{"maskedKey": store.MaskKey(key)})
}

func (s *Server) handleSaveYoutubeKey(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	key := strings.TrimSpace(strField(obj, "key"))
	if key == "" {
		key = strings.TrimSpace(argString(args, 0))
	}
	if key == "" {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "缺少 key")
		return
	}
	if err := s.Secrets.Set("youtube-api", map[string]any{"type": "api_key", "key": key}); err != nil {
		s.writeErr(w, "ERR_IO", err.Error())
		return
	}
	writeOK(w, map[string]any{"maskedKey": store.MaskKey(key)})
}

func (s *Server) handleDeleteKey(w http.ResponseWriter, args []json.RawMessage) {
	providerID := ""
	if len(args) > 0 {
		_ = json.Unmarshal(args[0], &providerID)
	}
	if providerID != "" {
		_ = s.Secrets.Delete(providerID)
	}
	writeOK(w, s.catalog())
}

func (s *Server) deepseekConfig() map[string]any {
	var cfg map[string]any
	if ok, _ := s.Store.GetSetting("tools.deepseek", &cfg); !ok || cfg == nil {
		cfg = map[string]any{"enabled": false, "baseUrl": ""}
	}
	return cfg
}

func (s *Server) deepseekInfo() map[string]any {
	cfg := s.deepseekConfig()
	return map[string]any{
		"enabled":       cfg["enabled"],
		"baseUrl":       cfg["baseUrl"],
		"keyConfigured": s.Secrets.HasKey("deepseek"),
	}
}

func (s *Server) handleSaveDeepseek(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	cfg := map[string]any{"enabled": obj["enabled"] == true, "baseUrl": strField(obj, "baseUrl")}
	if cfg["baseUrl"] != "" {
		if _, err := time.Parse(time.RFC3339, "2006-01-02T15:04:05Z07:00"); err == nil {
			_ = err
		}
	}
	if err := s.Store.SetSetting("tools.deepseek", cfg); err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	writeOK(w, s.deepseekInfo())
}

func (s *Server) asrConfig() map[string]any {
	var cfg map[string]any
	if ok, _ := s.Store.GetSetting("tools.asr", &cfg); !ok || cfg == nil {
		cfg = map[string]any{"mode": "whisper", "baseUrl": "https://api.openai.com", "model": "whisper-1"}
	}
	return cfg
}

func (s *Server) asrInfo() map[string]any {
	cfg := s.asrConfig()
	mode, _ := cfg["mode"].(string)
	keyID := "openai"
	if mode == "deepseek" {
		keyID = "deepseek"
	}
	return map[string]any{
		"mode":          mode,
		"baseUrl":       cfg["baseUrl"],
		"model":         cfg["model"],
		"keyConfigured": s.Secrets.HasKey(keyID),
	}
}

func (s *Server) handleSaveAsr(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	cfg := map[string]any{
		"mode":    strField(obj, "mode"),
		"baseUrl": strField(obj, "baseUrl"),
		"model":   strField(obj, "model"),
	}
	if cfg["mode"] != "deepseek" && cfg["mode"] != "whisper" {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "ASR 模式必须是 deepseek 或 whisper")
		return
	}
	if err := s.Store.SetSetting("tools.asr", cfg); err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	writeOK(w, s.asrInfo())
}

func (s *Server) resolverConfig() map[string]any {
	var cfg map[string]any
	if ok, _ := s.Store.GetSetting("resolver.config", &cfg); !ok || cfg == nil {
		cfg = map[string]any{
			"provider": "off", "baseUrl": "https://api.tikhub.io",
			"itemEndpointUrl": "", "creatorEndpointUrl": "",
		}
	}
	return cfg
}

func (s *Server) resolverInfo() map[string]any {
	cfg := s.resolverConfig()
	return map[string]any{
		"provider":           cfg["provider"],
		"baseUrl":            cfg["baseUrl"],
		"itemEndpointUrl":    cfg["itemEndpointUrl"],
		"creatorEndpointUrl": cfg["creatorEndpointUrl"],
		"tokenConfigured":    s.Secrets.HasKey("resolver-token"),
	}
}

func (s *Server) handleSaveResolver(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	cfg := map[string]any{
		"provider":           strField(obj, "provider"),
		"baseUrl":            strField(obj, "baseUrl"),
		"itemEndpointUrl":    strField(obj, "itemEndpointUrl"),
		"creatorEndpointUrl": strField(obj, "creatorEndpointUrl"),
	}
	for name, value := range cfg {
		cfg[name] = strings.TrimSpace(value.(string))
	}
	if reason := checkResolver(cfg); reason != "" {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", reason)
		return
	}
	if err := s.Store.SetSetting("resolver.config", cfg); err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	writeOK(w, s.resolverInfo())
}

func (s *Server) mcpConfig() (bool, int) {
	var cfg map[string]any
	if ok, _ := s.Store.GetSetting("mcp.config", &cfg); ok && cfg != nil {
		enabled, _ := cfg["enabled"].(bool)
		port := 18765
		if p, ok := cfg["port"].(float64); ok {
			port = int(p)
		}
		return enabled, port
	}
	return false, 18765
}

func (s *Server) mcpInfo() map[string]any {
	enabled, port := s.mcpConfig()
	running := false
	var actualPort any
	if s.MCPStatus != nil {
		var p int
		running, p = s.MCPStatus()
		if running && p > 0 {
			actualPort = p
		}
	}
	return map[string]any{
		"enabled":         enabled,
		"port":            port,
		"running":         running,
		"actualPort":      actualPort,
		"tokenConfigured": s.Secrets.HasKey("mcp-token"),
	}
}

func (s *Server) handleSaveMcp(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	port := 18765
	if p, ok := obj["port"].(float64); ok {
		port = int(p)
	}
	if port < 1024 || port > 65535 {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "MCP 端口必须是 1024-65535 的整数。")
		return
	}
	enabled := obj["enabled"] == true
	if err := s.Store.SetSetting("mcp.config", map[string]any{"enabled": enabled, "port": port}); err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	if enabled && !s.Secrets.HasKey("mcp-token") {
		b := make([]byte, 24)
		_, _ = rand.Read(b)
		token := hex.EncodeToString(b)
		_ = s.Secrets.Set("mcp-token", map[string]any{"type": "api_key", "key": token})
	}
	if s.MCPChange != nil {
		s.MCPChange(enabled, port)
	}
	writeOK(w, s.mcpInfo())
}

func (s *Server) handleRotateMcpToken(w http.ResponseWriter) {
	b := make([]byte, 24)
	_, _ = rand.Read(b)
	token := hex.EncodeToString(b)
	if err := s.Secrets.Set("mcp-token", map[string]any{"type": "api_key", "key": token}); err != nil {
		s.writeErr(w, "ERR_IO", err.Error())
		return
	}
	writeOK(w, map[string]any{"maskedKey": store.MaskKey(token)})
}

func (s *Server) handleOpenWorkspace(w http.ResponseWriter) {
	var cmdName string
	var cmdArgs []string
	switch runtime.GOOS {
	case "darwin":
		cmdName, cmdArgs = "open", []string{s.Store.WorkspaceRoot}
	case "windows":
		cmdName, cmdArgs = "explorer.exe", []string{s.Store.WorkspaceRoot}
	default:
		cmdName, cmdArgs = "xdg-open", []string{s.Store.WorkspaceRoot}
	}
	if err := exec.Command(cmdName, cmdArgs...).Start(); err != nil {
		s.writeErr(w, "ERR_IO", err.Error())
		return
	}
	writeOK(w, map[string]any{"opened": true})
}

func (s *Server) handleBridgeInfo(w http.ResponseWriter) {
	cfg, err := collectors.EnsureBridgeConfig(s.UserDataDir)
	if err != nil {
		s.writeErr(w, "ERR_IO", err.Error())
		return
	}
	writeOK(w, map[string]any{"port": cfg.Port, "token": cfg.Token})
}
