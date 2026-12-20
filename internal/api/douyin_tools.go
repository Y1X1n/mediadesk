package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"time"
)

// Local Douyin collector tools integrated as optional sources (user-run):
//   - parse-video  HTTP API (default http://127.0.0.1:18080)
//   - douyin-dl    CLI (uv tool install douyin-dl-cli)
// MediaDesk only calls them and reports their real availability; nothing is assumed.

func toolEnvOr(key, def string) string {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		return v
	}
	return def
}

func parseVideoBase() string {
	return strings.TrimRight(toolEnvOr("MEDIADESK_PARSE_VIDEO_URL", "http://127.0.0.1:18080"), "/")
}

func isExecutableFile(path string) bool {
	st, err := os.Stat(path)
	return err == nil && !st.IsDir()
}

func findDouyinDL() string {
	if p := strings.TrimSpace(os.Getenv("MEDIADESK_DOUYIN_DL")); p != "" {
		if isExecutableFile(p) {
			return p
		}
		return ""
	}
	if p, err := exec.LookPath("douyin-dl"); err == nil {
		return p
	}
	if home, err := os.UserHomeDir(); err == nil {
		cand := filepath.Join(home, ".local", "bin", "douyin-dl")
		if isExecutableFile(cand) {
			return cand
		}
	}
	return ""
}

func douyinDLCookies() string {
	home, err := os.UserHomeDir()
	if err != nil {
		return ""
	}
	return filepath.Join(home, ".douyin-dl", "cookies.json")
}

func toolHTTPGet(ctx context.Context, target string) (int, []byte, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, target, nil)
	if err != nil {
		return 0, nil, err
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return 0, nil, err
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
	return resp.StatusCode, body, err
}

func toolErrText(err error, code int) string {
	if err != nil {
		return err.Error()
	}
	return fmt.Sprintf("HTTP %d", code)
}

func (s *Server) handleDouyinToolsStatus(w http.ResponseWriter) {
	tools := []map[string]any{}

	// parse-video: HTTP share-link parser
	{
		base := parseVideoBase()
		ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		code, body, err := toolHTTPGet(ctx, base+"/api/v1/health")
		cancel()
		ok := err == nil && code == 200 && strings.Contains(string(body), `"status":"ok"`)
		detail := "本地 HTTP · 分享链解析 / 无水印地址（已带代理）"
		if !ok {
			detail = "未就绪（" + toolErrText(err, code) + "）"
		}
		tools = append(tools, map[string]any{
			"id": "parse-video", "name": "parse-video", "kind": "http",
			"endpoint": base, "available": ok, "detail": detail,
		})
	}

	// douyin-dl: CLI (batch download / hot / search / user / live / transcribe)
	{
		path := findDouyinDL()
		version := ""
		available := path != ""
		if available {
			ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
			out, err := exec.CommandContext(ctx, path, "--version").Output()
			cancel()
			if err == nil {
				version = strings.TrimSpace(strings.Split(strings.TrimSpace(string(out)), "\n")[0])
			}
		}
		loginStatus := douyinDLCookieLoginStatus()
		loggedIn := loginStatus == "logged_in"
		detail := ""
		switch {
		case !available:
			detail = "未安装（uv tool install douyin-dl-cli）"
		case loggedIn:
			detail = "CLI " + version + " · 已登录"
		case loginStatus == "device_only":
			detail = "CLI " + version + " · 登录已过期（点「扫码登录」刷新）"
		default:
			detail = "CLI " + version + " · 未登录（点「扫码登录」）"
		}
		tools = append(tools, map[string]any{
			"id": "douyin-dl", "name": "douyin-dl", "kind": "cli",
			"endpoint": path, "available": available, "loggedIn": loggedIn,
			"loginStatus": loginStatus, "version": version, "detail": detail,
		})
	}

	writeOK(w, map[string]any{"tools": tools})
}

func (s *Server) handleDouyinToolsParse(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	rawURL := strings.TrimSpace(strField(obj, "url"))
	if rawURL == "" {
		rawURL = strings.TrimSpace(argString(args, 0))
	}
	if rawURL == "" {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "请提供抖音分享链接或分享文案。")
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()
	target := parseVideoBase() + "/api/v1/parse?url=" + url.QueryEscape(rawURL)
	code, body, err := toolHTTPGet(ctx, target)
	if err != nil {
		s.writeErr(w, "ERR_IO", "parse-video 无法连接（"+err.Error()+"）；请先启动 parse-video serve。")
		return
	}
	var envelope struct {
		Status string `json:"status"`
		Error  *struct {
			Code    string `json:"code"`
			Message string `json:"message"`
		} `json:"error"`
		Data map[string]any `json:"data"`
	}
	_ = json.Unmarshal(body, &envelope)
	if code != 200 || envelope.Status != "success" || envelope.Data == nil {
		message := "解析失败"
		if envelope.Error != nil && envelope.Error.Message != "" {
			message = envelope.Error.Message
		}
		s.writeErr(w, "ERR_PARSE", "parse-video："+message)
		return
	}
	d := envelope.Data
	str := func(source map[string]any, key string) string {
		if source == nil {
			return ""
		}
		if v, ok := source[key].(string); ok {
			return v
		}
		return ""
	}
	author, _ := d["author"].(map[string]any)
	images := []string{}
	if arr, ok := d["images"].([]any); ok {
		for _, raw := range arr {
			if m, ok := raw.(map[string]any); ok {
				if u, ok := m["url"].(string); ok && u != "" {
					images = append(images, u)
				}
			}
		}
	}
	writeOK(w, map[string]any{
		"via":          "parse-video",
		"title":        str(d, "title"),
		"authorName":   str(author, "name"),
		"authorUid":    str(author, "uid"),
		"authorAvatar": str(author, "avatar"),
		"videoUrl":     str(d, "video_url"),
		"musicUrl":     str(d, "music_url"),
		"coverUrl":     str(d, "cover_url"),
		"images":       images,
	})
}

// systemHTTPProxy reads the macOS system HTTP proxy so subprocesses reach the
// platform through the user's existing proxy (needed when TUN fake-IP DNS is on).
func systemHTTPProxy() string {
	if runtime.GOOS != "darwin" {
		return ""
	}
	out, err := exec.Command("scutil", "--proxy").Output()
	if err != nil {
		return ""
	}
	var enabled bool
	var host, port string
	for _, line := range strings.Split(string(out), "\n") {
		parts := strings.SplitN(strings.TrimSpace(line), " : ", 2)
		if len(parts) != 2 {
			continue
		}
		key, value := strings.TrimSpace(parts[0]), strings.TrimSpace(parts[1])
		switch key {
		case "HTTPEnable":
			enabled = value == "1"
		case "HTTPProxy":
			host = value
		case "HTTPPort":
			port = value
		}
	}
	if enabled && host != "" && port != "" {
		return "http://" + host + ":" + port
	}
	return ""
}

func withSystemProxyEnv(env []string) []string {
	for _, kv := range env {
		if strings.HasPrefix(kv, "HTTPS_PROXY=") || strings.HasPrefix(kv, "https_proxy=") ||
			strings.HasPrefix(kv, "HTTP_PROXY=") || strings.HasPrefix(kv, "http_proxy=") {
			return env
		}
	}
	proxy := systemHTTPProxy()
	if proxy == "" {
		return env
	}
	return append(env, "HTTPS_PROXY="+proxy, "HTTP_PROXY="+proxy, "https_proxy="+proxy, "http_proxy="+proxy)
}

// douyinDLFailure keeps the agent envelope's error code and install hint so
// callers can translate them into a readable message and an RPC error code.
type douyinDLFailure struct {
	Code    string
	Message string
	Hint    string
}

func (e *douyinDLFailure) Error() string {
	switch e.Code {
	case "LOGIN_REQUIRED":
		return "需要先登录抖音：在「抖音采集工具」点「扫码登录」完成一次登录。"
	case "DEPENDENCY_MISSING":
		msg := "douyin-dl 缺少依赖：" + e.Message
		if e.Hint != "" {
			msg += "；" + e.Hint
		}
		return msg
	case "ARGUS_GATED":
		return "agent 模式不提供该类型下载，请改用「批量下载」（CLI 模式）。"
	case "USAGE":
		if e.Hint != "" {
			return e.Message + "；" + e.Hint
		}
		return e.Message
	case "UPSTREAM_EMPTY":
		return "抖音返回为空：" + e.Message
	case "INTERRUPTED":
		return "douyin-dl 已中断：" + e.Message
	}
	if e.Message != "" {
		return e.Message
	}
	return "douyin-dl 执行失败"
}

func (e *douyinDLFailure) rpcCode() string {
	switch e.Code {
	case "LOGIN_REQUIRED":
		return "ERR_NEEDS_HUMAN_ACTION"
	case "USAGE", "ARGUS_GATED":
		return "ERR_INVALID_ARGUMENT"
	default:
		return "ERR_PROVIDER_REQUEST"
	}
}

func writeDouyinDLErr(w http.ResponseWriter, s *Server, err error) {
	var failure *douyinDLFailure
	if errors.As(err, &failure) {
		s.writeErr(w, failure.rpcCode(), failure.Error())
		return
	}
	s.writeErr(w, "ERR_IO", err.Error())
}

func runDouyinDL(timeout time.Duration, args ...string) (map[string]any, error) {
	path := findDouyinDL()
	if path == "" {
		return nil, errors.New("未找到 douyin-dl（安装：uv tool install douyin-dl-cli）")
	}
	ctx, cancel := context.WithTimeout(context.Background(), timeout)
	defer cancel()
	cmd := exec.CommandContext(ctx, path, args...)
	cmd.Env = withSystemProxyEnv(os.Environ())
	out, err := cmd.Output()
	if ctx.Err() == context.DeadlineExceeded {
		return nil, fmt.Errorf("douyin-dl 执行超时（%s）", timeout.Round(time.Second))
	}
	if err != nil {
		var exitErr *exec.ExitError
		if errors.As(err, &exitErr) {
			if failure := parseDouyinDLFailure(exitErr.Stderr, out); failure != nil {
				return nil, failure
			}
			detail := strings.TrimSpace(string(exitErr.Stderr))
			if detail == "" {
				detail = "退出码 " + strconv.Itoa(exitErr.ExitCode())
			}
			return nil, fmt.Errorf("douyin-dl 失败：%s", detail)
		}
		return nil, err
	}
	line := strings.TrimSpace(string(out))
	if idx := strings.LastIndex(line, "\n"); idx >= 0 {
		line = strings.TrimSpace(line[idx+1:])
	}
	var envelope struct {
		OK    bool           `json:"ok"`
		Data  map[string]any `json:"data"`
		Error *struct {
			Code    string `json:"code"`
			Message string `json:"message"`
			Action  *struct {
				Kind    string `json:"kind"`
				Command string `json:"command"`
				Hint    string `json:"hint"`
			} `json:"action"`
		} `json:"error"`
	}
	if err := json.Unmarshal([]byte(line), &envelope); err != nil {
		return nil, errors.New("douyin-dl 返回不是有效 JSON")
	}
	if !envelope.OK {
		failure := &douyinDLFailure{Message: "douyin-dl 执行失败"}
		if envelope.Error != nil {
			failure.Code = envelope.Error.Code
			if envelope.Error.Message != "" {
				failure.Message = envelope.Error.Message
			}
			if envelope.Error.Action != nil {
				failure.Hint = envelope.Error.Action.Command
				if failure.Hint == "" {
					failure.Hint = envelope.Error.Action.Hint
				}
			}
		}
		return nil, failure
	}
	if envelope.Data == nil {
		envelope.Data = map[string]any{}
	}
	return envelope.Data, nil
}

// parseDouyinDLFailure reads the one-line agent envelope a failing verb still
// prints even when the process exits non-zero.
func parseDouyinDLFailure(stderr, stdout []byte) *douyinDLFailure {
	for _, stream := range [][]byte{stdout, stderr} {
		for _, line := range strings.Split(string(stream), "\n") {
			line = strings.TrimSpace(line)
			if !strings.HasPrefix(line, "{") {
				continue
			}
			var envelope struct {
				OK    bool `json:"ok"`
				Error *struct {
					Code    string `json:"code"`
					Message string `json:"message"`
					Action  *struct {
						Command string `json:"command"`
						Hint    string `json:"hint"`
					} `json:"action"`
				} `json:"error"`
			}
			if json.Unmarshal([]byte(line), &envelope) != nil || envelope.OK || envelope.Error == nil {
				continue
			}
			failure := &douyinDLFailure{Code: envelope.Error.Code, Message: envelope.Error.Message}
			if envelope.Error.Action != nil {
				failure.Hint = envelope.Error.Action.Command
				if failure.Hint == "" {
					failure.Hint = envelope.Error.Action.Hint
				}
			}
			return failure
		}
	}
	return nil
}

func (s *Server) handleDouyinToolsHot(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	maxItems := 20
	if v, ok := obj["max"].(float64); ok {
		maxItems = int(v)
	}
	if maxItems < 1 {
		maxItems = 1
	}
	if maxItems > 100 {
		maxItems = 100
	}
	data, err := runDouyinDL(45*time.Second, "agent", "hot", "--max", strconv.Itoa(maxItems))
	if err != nil {
		writeDouyinDLErr(w, s, err)
		return
	}
	items, _ := data["items"].([]any)
	if items == nil {
		items = []any{}
	}
	writeOK(w, map[string]any{"via": "douyin-dl", "items": items})
}

var douyinSearchSorts = map[string]bool{"general": true, "likes": true, "latest": true}
var douyinSearchDays = map[int]bool{0: true, 1: true, 7: true, 182: true}

func (s *Server) handleDouyinToolsSearch(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	keyword := strings.TrimSpace(strField(obj, "keyword"))
	if keyword == "" {
		keyword = strings.TrimSpace(argString(args, 0))
	}
	if keyword == "" {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "请提供搜索关键词。")
		return
	}
	maxItems := 20
	if v, ok := obj["max"].(float64); ok {
		maxItems = int(v)
	}
	if maxItems < 1 {
		maxItems = 1
	}
	if maxItems > 50 {
		maxItems = 50
	}
	cliArgs := []string{"agent", "search", keyword, "--max", strconv.Itoa(maxItems)}
	if sort := strings.TrimSpace(strField(obj, "sort")); sort != "" {
		if !douyinSearchSorts[sort] {
			s.writeErr(w, "ERR_INVALID_ARGUMENT", "不支持的排序方式："+sort)
			return
		}
		cliArgs = append(cliArgs, "--sort", sort)
	}
	if v, ok := obj["publishDays"].(float64); ok && int(v) != 0 {
		days := int(v)
		if !douyinSearchDays[days] {
			s.writeErr(w, "ERR_INVALID_ARGUMENT", "不支持的时间范围："+strconv.Itoa(days)+" 天")
			return
		}
		cliArgs = append(cliArgs, "--publish-days", strconv.Itoa(days))
	}
	data, err := runDouyinDL(90*time.Second, cliArgs...)
	if err != nil {
		writeDouyinDLErr(w, s, err)
		return
	}
	items, _ := data["items"].([]any)
	if items == nil {
		items = []any{}
	}
	writeOK(w, map[string]any{"via": "douyin-dl", "items": items})
}
