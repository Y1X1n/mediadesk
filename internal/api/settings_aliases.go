package api

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os/exec"
	"runtime"
	"strings"
	"time"

	"mediadesk-go/internal/store"
)

// ---------- settings compatibility aliases used by the settings page ----------

func (s *Server) handleSettingsCopyMcpConfig(w http.ResponseWriter, args []json.RawMessage) {
	info := s.mcpInfo()
	port := 18765
	if v, ok := info["port"].(int); ok && v > 0 {
		port = v
	}
	if v, ok := info["actualPort"].(int); ok && v > 0 {
		port = v
	}
	token := s.Secrets.KeyOf("mcp-token")
	config := map[string]any{
		"mcpServers": map[string]any{
			"mediadesk": map[string]any{
				"url":     fmt.Sprintf("http://127.0.0.1:%d/", port),
				"headers": map[string]any{"Authorization": "Bearer " + token},
			},
		},
	}
	data, _ := json.MarshalIndent(config, "", "  ")
	configText := string(data)
	copyToClipboard(configText)
	writeOK(w, map[string]any{"config": configText})
}

func copyToClipboard(text string) {
	var cmd *exec.Cmd
	switch runtime.GOOS {
	case "darwin":
		cmd = exec.Command("pbcopy")
	case "windows":
		cmd = exec.Command("cmd", "/c", "clip")
	default:
		cmd = exec.Command("sh", "-c", "xclip -selection clipboard || wl-copy || xsel --clipboard --input")
	}
	stdin, err := cmd.StdinPipe()
	if err != nil {
		return
	}
	if err := cmd.Start(); err != nil {
		return
	}
	_, _ = stdin.Write([]byte(text))
	_ = stdin.Close()
	_ = cmd.Wait()
}

func (s *Server) handleSettingsSaveAsrKey(w http.ResponseWriter, args []json.RawMessage) {
	key := argString(args, 0)
	if key == "" {
		key = strField(argObject(args, 0), "key")
	}
	key = strings.TrimSpace(key)
	if key == "" {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "API Key 不能为空。")
		return
	}
	if err := s.Secrets.Set("asr-whisper", map[string]any{"type": "api_key", "key": key}); err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	writeOK(w, map[string]any{"maskedKey": store.MaskKey(key)})
}

func (s *Server) handleSettingsSaveYtdlpPath(w http.ResponseWriter, args []json.RawMessage) {
	path := argString(args, 0)
	if path == "" {
		path = strField(argObject(args, 0), "path")
	}
	path = strings.TrimSpace(path)
	if path != "" {
		value, err := localToolPath(path)
		if err != nil {
			s.writeErr(w, "ERR_INVALID_ARGUMENT", err.Error())
			return
		}
		path = value
	} else if len(args) == 0 || (string(args[0]) != "null" && string(args[0]) != "\"\"" && argObject(args, 0)["path"] != "") {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "未提供有效路径，原设置已保留。")
		return
	}
	if err := s.Store.SetSetting("tools.ytdlp.custom", path); err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	writeOK(w, s.toolsStatus())
}

func (s *Server) handleSettingsTestParser(w http.ResponseWriter, args []json.RawMessage) {
	// A public Douyin URL bypasses the configured provider. Do not use
	// that response as evidence that the user's parser or token works.
	cfg := s.resolverConfig()
	message := checkResolver(cfg)
	if strField(cfg, "provider") == "off" {
		message = "未启用第三方解析，不需要检查。"
	}
	if message == "" && !s.Secrets.HasKey("resolver-token") {
		message = "尚未配置解析 Token，第三方解析不会启用。"
	}
	if message != "" {
		writeOK(w, map[string]any{"ok": false, "message": message})
		return
	}
	writeOK(w, map[string]any{"ok": true, "message": "已填写解析地址和 Token。仅检查了本机配置，未联网验证服务。"})
}

func (s *Server) handleSettingsTestYoutube(w http.ResponseWriter, args []json.RawMessage) {
	key := s.Secrets.KeyOf("youtube-api")
	if strings.TrimSpace(key) == "" {
		writeOK(w, map[string]any{"ok": false, "message": "尚未配置 YouTube API Key。"})
		return
	}
	// Query a public channel, not mine=true (which requires OAuth).
	req, err := http.NewRequest(http.MethodGet, "https://www.googleapis.com/youtube/v3/channels?part=snippet&forUsername=YouTube&key="+url.QueryEscape(key), nil)
	if err != nil {
		writeOK(w, map[string]any{"ok": false, "message": "无法创建 YouTube 请求。"})
		return
	}
	client := &http.Client{Timeout: 15 * time.Second, CheckRedirect: func(_ *http.Request, _ []*http.Request) error { return http.ErrUseLastResponse }}
	resp, err := client.Do(req)
	if err != nil {
		writeOK(w, map[string]any{"ok": false, "message": "无法连接 YouTube，请检查网络后重试。"})
		return
	}
	defer resp.Body.Close()
	// Do not echo a URL, raw HTTP body or API key into the UI.
	if resp.StatusCode != http.StatusOK {
		writeOK(w, map[string]any{"ok": false, "message": fmt.Sprintf("YouTube 返回 HTTP %d，请检查密钥、API 权限与配额。", resp.StatusCode)})
		return
	}
	var result struct {
		Items []json.RawMessage `json:"items"`
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if err != nil || json.Unmarshal(data, &result) != nil || result.Items == nil {
		writeOK(w, map[string]any{"ok": false, "message": "YouTube 响应格式异常，无法确认连接。"})
		return
	}
	writeOK(w, map[string]any{"ok": true, "message": "YouTube 公开数据接口连接成功。"})
}

func (s *Server) handleSettingsPickWorkspace(w http.ResponseWriter, args []json.RawMessage) {
	s.pickWorkspace(w, chooseWorkspace)
}
