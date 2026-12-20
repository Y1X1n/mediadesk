package api

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"time"

	"mediadesk-go/internal/collectors"
)

// douyin-dl agent verbs: doctor / inspect / user / login / live / transcribe.
// Every handler shells out to the installed CLI and returns its JSON envelope
// data unchanged (plus "via").

const douyinDLDefaultLoginTimeout = 180

// Login happens in the platform's persistent MediaDesk Chrome window (the same
// tab/profile the portal login and doctor check use), never in a throwaway
// browser. A session cookie detected there is saved to ~/.douyin-dl/cookies.json
// so douyin-dl's verbs share the login.
const douyinLoginPageURL = "https://www.douyin.com/"

var douyinSessionCookieKeys = []string{"sessionid", "sessionid_ss"}

var douyinReportedCookieKeys = []string{
	"sessionid", "sessionid_ss", "sid_tt", "sid_guard", "uid_tt", "ttwid",
	"odin_tt", "passport_csrf_token", "msToken", "s_v_web_id",
}

func validCookieName(name string) bool {
	if name == "" || len(name) > 128 {
		return false
	}
	for _, r := range name {
		if r <= ' ' || r == ';' || r == '=' || r == ',' || r > 0x7e {
			return false
		}
	}
	return true
}

// writeDouyinDLCookies saves name→value cookies as the agent state file the
// douyin-dl CLI reads (0700 dir, 0600 file, atomic replace).
func writeDouyinDLCookies(cookies map[string]string) (string, error) {
	path := douyinDLCookies()
	if path == "" {
		return "", errors.New("无法定位用户目录")
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return "", err
	}
	clean := map[string]string{}
	for name, value := range cookies {
		if validCookieName(name) && strings.TrimSpace(value) != "" {
			clean[name] = value
		}
	}
	if len(clean) == 0 {
		return "", errors.New("没有可保存的 Cookie")
	}
	body, err := json.MarshalIndent(clean, "", "  ")
	if err != nil {
		return "", err
	}
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, body, 0o600); err != nil {
		return "", err
	}
	if err := os.Rename(tmp, path); err != nil {
		return "", err
	}
	return path, nil
}

func douyinKeysPresent(cookies map[string]string) []string {
	present := []string{}
	for _, key := range douyinReportedCookieKeys {
		if cookies[key] != "" {
			present = append(present, key)
		}
	}
	sort.Strings(present)
	return present
}

// douyinDLCookieLoginStatus mirrors agent_mode.state.login_status: any
// non-empty session cookie counts as logged in; other cookies are device-only.
func douyinDLCookieLoginStatus() string {
	path := douyinDLCookies()
	if path == "" {
		return "none"
	}
	raw, err := os.ReadFile(path)
	if err != nil {
		return "none"
	}
	var cookies map[string]any
	if json.Unmarshal(raw, &cookies) != nil {
		return "none"
	}
	hasAny := false
	for key, value := range cookies {
		if s, ok := value.(string); ok && strings.TrimSpace(s) != "" {
			hasAny = true
			if key == "sessionid" || key == "sessionid_ss" {
				return "logged_in"
			}
		}
	}
	if hasAny {
		return "device_only"
	}
	return "none"
}

func (s *Server) handleDouyinToolsDoctor(w http.ResponseWriter) {
	data, err := runDouyinDL(25*time.Second, "agent", "doctor")
	if err != nil {
		writeDouyinDLErr(w, s, err)
		return
	}
	data["via"] = "douyin-dl"
	writeOK(w, data)
}

func (s *Server) handleDouyinToolsInspect(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	rawURL := strings.TrimSpace(strField(obj, "url"))
	if rawURL == "" {
		rawURL = strings.TrimSpace(argString(args, 0))
	}
	if rawURL == "" {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "请提供抖音链接或分享文案。")
		return
	}
	data, err := runDouyinDL(60*time.Second, "agent", "inspect", rawURL)
	if err != nil {
		writeDouyinDLErr(w, s, err)
		return
	}
	data["via"] = "douyin-dl"
	writeOK(w, data)
}

func (s *Server) handleDouyinToolsUser(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	target := strings.TrimSpace(strField(obj, "target"))
	if target == "" {
		target = strings.TrimSpace(strField(obj, "url"))
	}
	if target == "" {
		target = strings.TrimSpace(argString(args, 0))
	}
	if target == "" {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "请提供博主主页链接或 sec_uid。")
		return
	}
	data, err := runDouyinDL(90*time.Second, "agent", "user", target)
	if err != nil {
		writeDouyinDLErr(w, s, err)
		return
	}
	data["via"] = "douyin-dl"
	writeOK(w, data)
}

func (s *Server) handleDouyinToolsLogin(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	fromFile := strings.TrimSpace(strField(obj, "fromFile"))
	if fromFile != "" {
		if _, err := os.Stat(fromFile); err != nil {
			s.writeErr(w, "ERR_INVALID_ARGUMENT", "Cookie 文件不存在："+fromFile)
			return
		}
		data, err := runDouyinDL(60*time.Second, "agent", "login", "--from-file", fromFile)
		if err != nil {
			writeDouyinDLErr(w, s, err)
			return
		}
		data["via"] = "douyin-dl"
		writeOK(w, data)
		return
	}
	timeoutSec := douyinDLDefaultLoginTimeout
	if v, ok := obj["timeoutSec"].(float64); ok {
		timeoutSec = int(v)
	}
	if timeoutSec < 10 || timeoutSec > 900 {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "登录等待秒数应在 10–900 之间。")
		return
	}
	wait := time.Duration(timeoutSec) * time.Second
	var (
		cookies map[string]string
		err     error
	)
	switch {
	case s.douyinLoginFn != nil:
		cookies, err = s.douyinLoginFn(wait)
	case s.Collector == nil:
		s.writeErr(w, "ERR_UNSUPPORTED", "采集服务未初始化，无法打开登录标签页。")
		return
	default:
		cookies, err = s.Collector.WaitPlatformLogin(context.Background(), "douyin", douyinLoginPageURL, wait, douyinSessionCookieKeys)
	}
	if err != nil {
		if errors.Is(err, collectors.ErrLoginTimeout) {
			s.writeErr(w, "ERR_NEEDS_HUMAN_ACTION", "等待抖音登录超时（"+strconv.Itoa(timeoutSec)+" 秒）：请在已打开的 MediaDesk Chrome 标签页里完成扫码登录，然后重试。")
			return
		}
		s.writeErr(w, "ERR_IO", err.Error())
		return
	}
	savedTo, saveErr := writeDouyinDLCookies(cookies)
	if saveErr != nil {
		s.writeErr(w, "ERR_IO", "保存抖音登录态失败："+saveErr.Error())
		return
	}
	writeOK(w, map[string]any{
		"via":          "mediadesk-chrome",
		"saved_to":     savedTo,
		"login_status": "logged_in",
		"keys_present": douyinKeysPresent(cookies),
	})
}

// douyinToolOutputDir resolves an optional output directory: empty means the
// default under <workspace>/douyin-downloads; relative paths stay inside it.
func (s *Server) douyinToolOutputDir(raw, defaultRel string) string {
	base := filepath.Join(s.Store.WorkspaceRoot, "douyin-downloads")
	if strings.TrimSpace(raw) == "" {
		return filepath.Join(base, defaultRel)
	}
	raw = strings.TrimSpace(raw)
	if filepath.IsAbs(raw) {
		return filepath.Clean(raw)
	}
	return filepath.Join(base, raw)
}

func douyinBoundedInt(obj map[string]any, key string, fallback, lo, hi int) int {
	v := fallback
	if f, ok := obj[key].(float64); ok {
		v = int(f)
	}
	if v < lo {
		v = lo
	}
	if v > hi {
		v = hi
	}
	return v
}

func (s *Server) handleDouyinToolsLive(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	rawURL := strings.TrimSpace(strField(obj, "url"))
	if rawURL == "" {
		rawURL = strings.TrimSpace(argString(args, 0))
	}
	if rawURL == "" {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "请提供抖音直播间链接。")
		return
	}
	maxDuration := douyinBoundedInt(obj, "maxDurationSec", 60, 1, 7200)
	outDir := s.douyinToolOutputDir(strField(obj, "out"), filepath.Join("live", time.Now().Format("20060102-150405")))
	if err := os.MkdirAll(outDir, 0o755); err != nil {
		s.writeErr(w, "ERR_IO", "无法创建录制目录："+err.Error())
		return
	}
	data, err := runDouyinDL(
		time.Duration(maxDuration+150)*time.Second,
		"agent", "live", rawURL, "--max-duration", strconv.Itoa(maxDuration), "--out", outDir,
	)
	if err != nil {
		writeDouyinDLErr(w, s, err)
		return
	}
	data["via"] = "douyin-dl"
	data["outDir"] = outDir
	writeOK(w, data)
}

func (s *Server) handleDouyinToolsTranscribe(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	mediaPath := strings.TrimSpace(strField(obj, "path"))
	if mediaPath == "" {
		mediaPath = strings.TrimSpace(argString(args, 0))
	}
	if mediaPath == "" {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "请提供要转写的本地文件或目录路径。")
		return
	}
	if !filepath.IsAbs(mediaPath) {
		mediaPath = filepath.Join(s.Store.WorkspaceRoot, mediaPath)
	}
	if _, err := os.Stat(mediaPath); err != nil {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "路径不存在："+mediaPath)
		return
	}
	cliArgs := []string{"agent", "transcribe", mediaPath}
	if model := strings.TrimSpace(strField(obj, "model")); model != "" {
		cliArgs = append(cliArgs, "--model", model)
	}
	if language := strings.TrimSpace(strField(obj, "language")); language != "" {
		cliArgs = append(cliArgs, "--language", language)
	}
	if out := strings.TrimSpace(strField(obj, "out")); out != "" {
		cliArgs = append(cliArgs, "--out", s.douyinToolOutputDir(out, "transcripts"))
	}
	timeoutSec := douyinBoundedInt(obj, "timeoutSec", 900, 30, 3600)
	data, err := runDouyinDL(time.Duration(timeoutSec)*time.Second, cliArgs...)
	if err != nil {
		writeDouyinDLErr(w, s, err)
		return
	}
	data["via"] = "douyin-dl"
	writeOK(w, data)
}
