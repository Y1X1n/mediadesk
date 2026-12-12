package api

import (
	"context"
	"errors"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"time"
)

// Validate the path without launching user-specified software. A directory
// or a missing file should never displace a previously working setting.
func localToolPath(value string) (string, error) {
	const hint = "请选择本机现有的 yt-dlp 可执行文件，填写完整路径，不能选择文件夹。"
	path := filepath.Clean(strings.TrimSpace(value))
	if !filepath.IsAbs(path) || strings.HasPrefix(path, `\\`) || (runtime.GOOS == "windows" && !strings.EqualFold(filepath.Ext(path), ".exe")) {
		return "", errors.New(hint)
	}
	f, err := os.Stat(path)
	if err != nil || !f.Mode().IsRegular() {
		return "", errors.New(hint)
	}
	if _, err = exec.LookPath(path); err != nil {
		return "", errors.New(hint)
	}
	return path, nil
}

func checkResolver(cfg map[string]any) string {
	switch strField(cfg, "provider") {
	case "off":
		return ""
	case "custom", "tikhub":
	default:
		return "请选择支持的解析方式。"
	}
	if strings.TrimSpace(strField(cfg, "itemEndpointUrl")) == "" && strings.TrimSpace(strField(cfg, "creatorEndpointUrl")) == "" {
		return "请至少填写一个完整的作品或博主解析地址，只有 Base URL 无法解析。"
	}
	for _, name := range []string{"baseUrl", "itemEndpointUrl", "creatorEndpointUrl"} {
		value := strings.TrimSpace(strField(cfg, name))
		if value == "" {
			continue
		}
		u, err := url.Parse(value)
		if err != nil || u.Hostname() == "" || u.User != nil || (u.Scheme != "https" && u.Scheme != "http") {
			return "解析地址需使用完整的 http:// 或 https:// 地址，请勿在地址中填写账号密码。"
		}
	}
	return ""
}

func (s *Server) localInfo() map[string]any {
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	var schema int
	readable := s.Store.DB.QueryRowContext(ctx, "PRAGMA schema_version").Scan(&schema) == nil
	pinned := os.Getenv("MEDIADESK_WORKSPACE") != ""
	next := ""
	if !pinned {
		if raw, err := os.ReadFile(filepath.Join(s.UserDataDir, "workspace-root.txt")); err == nil {
			path := strings.TrimSpace(string(raw))
			if path != "" && filepath.Clean(path) != filepath.Clean(s.Store.WorkspaceRoot) {
				next = path
			}
		}
	}
	return map[string]any{
		"engine": map[string]any{
			"version": s.Version, "workspaceRoot": s.Store.WorkspaceRoot, "dbPath": s.Store.DBPath,
			"schemaVersion": s.Store.SchemaVersion, "sqlite": readable, "workspacePinned": pinned,
			"workspacePicker":   runtime.GOOS == "darwin" || runtime.GOOS == "windows",
			"nextWorkspaceRoot": nilIfEmpty(next), "restartRequired": next != "",
		},
		"encryption": map[string]any{
			"available": false, "warning": "凭据保存在本机 secrets.json，未使用系统密钥链加密。请勿分享该文件或将它加入公开备份。",
		},
	}
}

// A path is accepted only from a native picker, never from the HTTP request.
func chooseWorkspace() (string, error) {
	var cmd *exec.Cmd
	switch runtime.GOOS {
	case "windows":
		// Never interpolate paths into PowerShell. Keep the console hidden but
		// allow the native folder chooser requested by the user.
		shell := filepath.Join(os.Getenv("SystemRoot"), "System32", "WindowsPowerShell", "v1.0", "powershell.exe")
		if !filepath.IsAbs(shell) {
			return "", errors.New("找不到系统目录选择器。")
		}
		cmd = exec.Command(shell, "-NoProfile", "-STA", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", `
$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[System.Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName System.Windows.Forms
$dialog=New-Object System.Windows.Forms.FolderBrowserDialog
try {
  $dialog.Description='MediaDesk'
  $dialog.ShowNewFolderButton=$false
  if($dialog.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK){[Console]::Write($dialog.SelectedPath)}
} finally {$dialog.Dispose()}`)
	case "darwin":
		cmd = exec.Command("osascript", "-e", `POSIX path of (choose folder with prompt "选择 MediaDesk 工作区目录")`)
	default:
		return "", errors.New("当前平台不支持目录选择。")
	}
	out, err := cmd.Output()
	if exit, ok := err.(*exec.ExitError); ok && runtime.GOOS == "darwin" && (strings.Contains(string(exit.Stderr), "User canceled") || strings.Contains(string(exit.Stderr), "(-128)")) {
		return "", nil
	}
	if err != nil {
		return "", errors.New("无法打开系统目录选择器，当前工作区未更改。")
	}
	return strings.TrimSpace(string(out)), nil
}

func (s *Server) pickWorkspace(w http.ResponseWriter, choose func() (string, error)) {
	if os.Getenv("MEDIADESK_WORKSPACE") != "" {
		s.writeErr(w, "ERR_WORKSPACE_PINNED", "本次启动由 MEDIADESK_WORKSPACE 指定工作区，无法用目录选择器覆盖。")
		return
	}
	value, err := choose()
	if err != nil {
		s.writeErr(w, "ERR_IO", err.Error())
		return
	}
	if value == "" {
		result := s.localInfo()
		result["cancelled"] = true
		writeOK(w, result)
		return
	}
	path := filepath.Clean(value)
	if !filepath.IsAbs(path) || strings.ContainsAny(value, "\n\r") || strings.HasPrefix(path, `\\`) {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "请选择本机已有目录。")
		return
	}
	if fi, err := os.Stat(path); err != nil || !fi.IsDir() {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "目录不存在或无法访问。")
		return
	}
	if err := os.MkdirAll(s.UserDataDir, 0700); err != nil {
		s.writeErr(w, "ERR_IO", "无法保存目录设置。")
		return
	}
	f, err := os.CreateTemp(s.UserDataDir, "workspace-root-*.tmp")
	if err == nil {
		defer os.Remove(f.Name())
		_, err = f.WriteString(path + "\n")
		if closeErr := f.Close(); err == nil {
			err = closeErr
		}
		if err == nil {
			err = os.Rename(f.Name(), filepath.Join(s.UserDataDir, "workspace-root.txt"))
		}
	}
	if err != nil {
		s.writeErr(w, "ERR_IO", "无法保存目录设置，请检查配置目录权限。")
		return
	}
	writeOK(w, s.localInfo())
}
