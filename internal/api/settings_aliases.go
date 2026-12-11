package api

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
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
	if err := s.Store.SetSetting("tools.ytdlp.custom", path); err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	writeOK(w, s.toolsStatus())
}

func (s *Server) handleSettingsTestParser(w http.ResponseWriter, args []json.RawMessage) {
	cfg := s.resolverConfig()
	provider, _ := cfg["provider"].(string)
	if provider == "" || provider == "off" {
		writeOK(w, map[string]any{
			"ok": false, "message": "未配置第三方解析服务，当前使用本地解析（无需测试）",
		})
		return
	}
	if !s.aiOrErrSoft() {
		writeOK(w, map[string]any{"ok": false, "message": "AI 服务未初始化。"})
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()
	result, err := s.AI.ResolveShare(ctx, "https://www.douyin.com/video/1234567890", false)
	if err != nil {
		writeOK(w, map[string]any{"ok": false, "message": s.sanitizeSecrets(err.Error())})
		return
	}
	if status, _ := result["status"].(string); status == "ok" {
		writeOK(w, map[string]any{"ok": true, "message": "解析服务可用。"})
		return
	}
	writeOK(w, map[string]any{"ok": false, "message": "解析服务返回为空（平台数据可能变化）。"})
}

func (s *Server) aiOrErrSoft() bool { return s.AI != nil }

func (s *Server) handleSettingsTestYoutube(w http.ResponseWriter, args []json.RawMessage) {
	key := s.Secrets.KeyOf("youtube-api")
	if strings.TrimSpace(key) == "" {
		writeOK(w, map[string]any{"ok": false, "message": "尚未配置 YouTube API Key。"})
		return
	}
	req, err := http.NewRequest(http.MethodGet,
		"https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true&key="+key, nil)
	if err != nil {
		writeOK(w, map[string]any{"ok": false, "message": err.Error()})
		return
	}
	client := &http.Client{Timeout: 15 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		writeOK(w, map[string]any{"ok": false, "message": s.sanitizeSecrets(err.Error())})
		return
	}
	defer resp.Body.Close()
	data, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if resp.StatusCode != http.StatusOK {
		writeOK(w, map[string]any{
			"ok":      false,
			"message": fmt.Sprintf("YouTube 接口返回 HTTP %d：%s", resp.StatusCode, strings.TrimSpace(string(data))),
		})
		return
	}
	var payload struct {
		Items []struct {
			Snippet struct {
				Title string `json:"title"`
			} `json:"snippet"`
		} `json:"items"`
	}
	_ = json.Unmarshal(data, &payload)
	name := ""
	if len(payload.Items) > 0 {
		name = payload.Items[0].Snippet.Title
	}
	msg := "YouTube 连接成功。"
	if name != "" {
		msg = "YouTube 连接成功：" + name
	}
	writeOK(w, map[string]any{"ok": true, "message": msg})
}

// handleSettingsPickWorkspace opens a native directory picker (macOS),
// persists the choice, and reports it back. The running process keeps using
// the current workspace; the picked root takes effect on next launch
// (main.go reads workspace-root.txt). Cancellation returns current info.
func (s *Server) handleSettingsPickWorkspace(w http.ResponseWriter, args []json.RawMessage) {
	if runtime.GOOS != "darwin" {
		s.writeErr(w, "ERR_UNSUPPORTED", "当前平台暂不支持目录选择对话框；请设置环境变量 MEDIADESK_WORKSPACE 后重启应用。")
		return
	}
	script := `POSIX path of (choose folder with prompt "选择 MediaDesk 工作区目录")`
	cmd := exec.Command("osascript", "-e", script)
	out, err := cmd.Output()
	if err != nil {
		if exitErr, ok := err.(*exec.ExitError); ok && strings.Contains(string(exitErr.Stderr), "User canceled") {
			s.handleSettingsInfo(w)
			return
		}
		s.writeErr(w, "ERR_IO", "打开目录选择对话框失败："+s.sanitizeSecrets(err.Error()))
		return
	}
	picked := strings.TrimSpace(string(out))
	if picked == "" {
		s.handleSettingsInfo(w)
		return
	}
	if err := os.MkdirAll(s.UserDataDir, 0o755); err != nil {
		s.writeErr(w, "ERR_IO", err.Error())
		return
	}
	if err := os.WriteFile(filepath.Join(s.UserDataDir, "workspace-root.txt"), []byte(picked+"\n"), 0o600); err != nil {
		s.writeErr(w, "ERR_IO", err.Error())
		return
	}
	writeOK(w, map[string]any{
		"engine": map[string]any{
			"version":         s.Version,
			"workspaceRoot":   picked,
			"dbPath":          filepath.Join(picked, "mediadesk.db"),
			"schemaVersion":   s.Store.SchemaVersion,
			"sqlite":          true,
			"restartRequired": true,
		},
		"encryption": map[string]any{
			"available": true,
			"warning":   "新工作区将于下次启动时生效；当前会话仍使用原工作区。",
		},
	})
}
