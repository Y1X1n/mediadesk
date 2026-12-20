// Dedicated-Chrome CDP driver (own implementation): launches the system
// Google Chrome with a per-account profile and a loopback debugging port,
// then drives pages over the DevTools protocol. Runtime.evaluate runs in
// the page main world, which is what makes React-fiber reads possible.
package collectors

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/coder/websocket"
)

type ChromeCdpOptions struct {
	ProfileDir     string
	Port           int
	Headless       bool
	ExecutablePath string
}

func FindChromeExecutable() string {
	candidates := []string{
		os.Getenv("MEDIADESK_CHROME_PATH"),
		"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
		filepath.Join(homeDir(), "Applications/Google Chrome.app/Contents/MacOS/Google Chrome"),
		"/Applications/Chromium.app/Contents/MacOS/Chromium",
		"/usr/bin/google-chrome",
		"/usr/bin/google-chrome-stable",
		"/usr/bin/chromium",
		"/usr/bin/chromium-browser",
	}
	for _, candidate := range candidates {
		if candidate == "" {
			continue
		}
		if _, err := os.Stat(candidate); err == nil {
			return candidate
		}
	}
	return ""
}

func homeDir() string {
	home, _ := os.UserHomeDir()
	return home
}

// ChromePortForKey deterministically maps a key to a loopback debugging port.
func ChromePortForKey(key string) int {
	hash := 0
	for _, r := range key {
		hash = ((hash << 5) - hash + int(r)) | 0
	}
	if hash < 0 {
		hash = -hash
	}
	return 21000 + (hash % 20000)
}

var liveDrivers = map[*ChromeCdpDriver]bool{}
var liveMu sync.Mutex

func KillAllChromeDrivers() {
	liveMu.Lock()
	drivers := make([]*ChromeCdpDriver, 0, len(liveDrivers))
	for d := range liveDrivers {
		drivers = append(drivers, d)
	}
	liveMu.Unlock()
	for _, d := range drivers {
		d.TerminateSync()
	}
}

type cdpReply struct {
	ID        int             `json:"id"`
	SessionID string          `json:"sessionId"`
	Result    json.RawMessage `json:"result"`
	Error     *struct {
		Message string `json:"message"`
	} `json:"error"`
}

type pendingCall struct {
	ch chan cdpReply
}

type ChromeCdpDriver struct {
	options ChromeCdpOptions

	mu        sync.Mutex
	socket    *websocket.Conn
	sessionID string
	targetID  string
	child     *exec.Cmd
	launched  bool
	sequence  int
	pending   map[int]*pendingCall
	closed    bool
}

func NewChromeCdpDriver(options ChromeCdpOptions) *ChromeCdpDriver {
	return &ChromeCdpDriver{options: options, pending: map[int]*pendingCall{}}
}

func (d *ChromeCdpDriver) WasLaunchedByUs() bool { return d.launched }

func (d *ChromeCdpDriver) Sleep(ms int) {
	time.Sleep(time.Duration(ms) * time.Millisecond)
}

func (d *ChromeCdpDriver) port() int { return d.options.Port }

func (d *ChromeCdpDriver) versionURL() string {
	return fmt.Sprintf("http://127.0.0.1:%d/json/version", d.port())
}

func fetchVersion(url string) map[string]any {
	client := &http.Client{Timeout: 2 * time.Second}
	resp, err := client.Get(url)
	if err != nil {
		return nil
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil
	}
	data, err := io.ReadAll(resp.Body)
	if err != nil {
		return nil
	}
	var parsed map[string]any
	if json.Unmarshal(data, &parsed) != nil {
		return nil
	}
	return parsed
}

func (d *ChromeCdpDriver) ensureBrowser(ctx context.Context) error {
	d.mu.Lock()
	already := d.socket != nil
	d.mu.Unlock()
	if already {
		return nil
	}
	executable := d.options.ExecutablePath
	if executable == "" {
		executable = FindChromeExecutable()
	}
	if executable == "" {
		return fmt.Errorf("未找到 Google Chrome。请先安装正式版 Chrome，或设置环境变量 MEDIADESK_CHROME_PATH 指向浏览器可执行文件。")
	}
	version := fetchVersion(d.versionURL())
	if version == nil {
		if err := os.MkdirAll(d.options.ProfileDir, 0o755); err != nil {
			return err
		}
		args := []string{
			"--user-data-dir=" + d.options.ProfileDir,
			fmt.Sprintf("--remote-debugging-port=%d", d.port()),
			"--remote-debugging-address=127.0.0.1",
			"--no-first-run",
			"--no-default-browser-check",
			"--disable-backgrounding-occluded-windows",
			"--disable-renderer-backgrounding",
			"--disable-background-timer-throttling",
			"--window-size=1400,900",
		}
		if d.options.Headless {
			args = append(args, "--headless=new")
		}
		args = append(args, "about:blank")
		cmd := exec.Command(executable, args...)
		cmd.Stdout = nil
		cmd.Stderr = nil
		if err := cmd.Start(); err != nil {
			return fmt.Errorf("专用 Chrome 启动失败：%w", err)
		}
		d.child = cmd
		d.launched = true
		for i := 0; i < 40 && version == nil; i++ {
			time.Sleep(500 * time.Millisecond)
			version = fetchVersion(d.versionURL())
		}
		if version == nil {
			d.TerminateSync()
			return fmt.Errorf("专用 Chrome 启动失败：调试端口未就绪，请确认 Chrome 可以正常打开。")
		}
	}
	wsURL, _ := version["webSocketDebuggerUrl"].(string)
	if wsURL == "" {
		return fmt.Errorf("Chrome 调试地址不可用。")
	}
	conn, _, err := websocket.Dial(ctx, wsURL, nil)
	if err != nil {
		return fmt.Errorf("连接 Chrome 调试接口失败：%w", err)
	}
	conn.SetReadLimit(64 << 20)
	d.mu.Lock()
	d.socket = conn
	d.mu.Unlock()
	liveMu.Lock()
	liveDrivers[d] = true
	liveMu.Unlock()
	go d.readLoop(conn)
	return nil
}

// Keep reading the connection this loop owns. Closing it or installing a
// replacement must not redirect an old reader to a nil or unrelated socket.
func (d *ChromeCdpDriver) readLoop(conn *websocket.Conn) {
	for {
		_, data, err := conn.Read(context.Background())
		if err != nil {
			d.mu.Lock()
			if d.socket != conn {
				d.mu.Unlock()
				return
			}
			pending := d.pending
			d.pending = map[int]*pendingCall{}
			d.socket = nil
			d.sessionID = ""
			d.targetID = ""
			d.mu.Unlock()
			for _, p := range pending {
				p.ch <- cdpReply{Error: &struct {
					Message string `json:"message"`
				}{Message: "Chrome 调试连接已断开。"}}
			}
			return
		}
		var reply cdpReply
		if json.Unmarshal(data, &reply) != nil || reply.ID == 0 {
			continue
		}
		d.mu.Lock()
		if d.socket != conn {
			d.mu.Unlock()
			return
		}
		pending := d.pending[reply.ID]
		delete(d.pending, reply.ID)
		d.mu.Unlock()
		if pending != nil {
			pending.ch <- reply
		}
	}
}

func (d *ChromeCdpDriver) send(ctx context.Context, method string, params any, sessionID string, timeout time.Duration) (map[string]any, error) {
	d.mu.Lock()
	if d.socket == nil {
		d.mu.Unlock()
		return nil, fmt.Errorf("Chrome 调试连接未建立")
	}
	d.sequence++
	id := d.sequence
	ch := make(chan cdpReply, 1)
	d.pending[id] = &pendingCall{ch: ch}
	socket := d.socket
	d.mu.Unlock()

	payload := map[string]any{"id": id, "method": method, "params": params}
	if sessionID != "" {
		payload["sessionId"] = sessionID
	}
	raw, _ := json.Marshal(payload)
	writeCtx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	if err := socket.Write(writeCtx, websocket.MessageText, raw); err != nil {
		d.mu.Lock()
		delete(d.pending, id)
		d.mu.Unlock()
		return nil, err
	}
	select {
	case reply := <-ch:
		if reply.Error != nil {
			return nil, fmt.Errorf("CDP %s 失败：%s", method, reply.Error.Message)
		}
		var result map[string]any
		if len(reply.Result) > 0 {
			_ = json.Unmarshal(reply.Result, &result)
		}
		if result == nil {
			result = map[string]any{}
		}
		return result, nil
	case <-time.After(timeout):
		d.mu.Lock()
		delete(d.pending, id)
		d.mu.Unlock()
		return nil, fmt.Errorf("CDP 请求超时：%s", method)
	case <-ctx.Done():
		return nil, ctx.Err()
	}
}

func (d *ChromeCdpDriver) browserSend(ctx context.Context, method string, params any) (map[string]any, error) {
	return d.send(ctx, method, params, "", 30*time.Second)
}

// OpenTarget creates (or reuses) the tab for url and waits until loaded.
func (d *ChromeCdpDriver) OpenTarget(ctx context.Context, url string) error {
	if err := d.ensureBrowser(ctx); err != nil {
		return err
	}
	d.mu.Lock()
	hasSession := d.sessionID != ""
	d.mu.Unlock()
	if hasSession {
		sessionID := d.sessionID
		_, _ = d.send(ctx, "Page.navigate", map[string]any{"url": url}, sessionID, 30*time.Second)
		time.Sleep(350 * time.Millisecond)
		_ = d.waitForLoad(ctx)
		_, _ = d.send(ctx, "Page.bringToFront", map[string]any{}, sessionID, 10*time.Second)
		return nil
	}
	created, err := d.browserSend(ctx, "Target.createTarget", map[string]any{"url": url})
	if err != nil {
		return err
	}
	targetID, _ := created["targetId"].(string)
	if targetID == "" {
		return fmt.Errorf("Chrome 创建标签页失败")
	}
	attached, err := d.browserSend(ctx, "Target.attachToTarget", map[string]any{"targetId": targetID, "flatten": true})
	if err != nil {
		return err
	}
	sessionID, _ := attached["sessionId"].(string)
	if sessionID == "" {
		return fmt.Errorf("Chrome 附着标签页失败")
	}
	d.mu.Lock()
	d.targetID = targetID
	d.sessionID = sessionID
	d.mu.Unlock()
	_, _ = d.send(ctx, "Page.enable", map[string]any{}, sessionID, 10*time.Second)
	if err := d.waitForLoad(ctx); err != nil {
		return err
	}
	_, _ = d.send(ctx, "Page.bringToFront", map[string]any{}, sessionID, 10*time.Second)
	return nil
}

// Reload reloads the attached tab and waits for the new document to load.
func (d *ChromeCdpDriver) Reload(ctx context.Context) error {
	d.mu.Lock()
	sessionID := d.sessionID
	d.mu.Unlock()
	if sessionID == "" {
		return fmt.Errorf("Chrome 采集标签页尚未打开")
	}
	if _, err := d.send(ctx, "Page.reload", map[string]any{}, sessionID, 20*time.Second); err != nil {
		return err
	}
	time.Sleep(350 * time.Millisecond)
	return d.waitForLoad(ctx)
}

func (d *ChromeCdpDriver) waitForLoad(ctx context.Context) error {
	deadline := time.Now().Add(20 * time.Second)
	for time.Now().Before(deadline) {
		var state, href string
		if err := d.Evaluate(ctx, "document.readyState", &state); err == nil && (state == "complete" || state == "interactive") {
			// A freshly created target can report a ready about:blank document
			// before the requested navigation commits; wait for a real URL.
			if err := d.Evaluate(ctx, "location.href", &href); err == nil && href != "" && href != "about:blank" {
				return nil
			}
		}
		time.Sleep(300 * time.Millisecond)
	}
	return nil
}

// Evaluate runs code in the page main world and decodes the JSON result.
func (d *ChromeCdpDriver) Evaluate(ctx context.Context, code string, out any) error {
	d.mu.Lock()
	sessionID := d.sessionID
	d.mu.Unlock()
	if sessionID == "" {
		return fmt.Errorf("Chrome 采集标签页尚未打开")
	}
	result, err := d.send(ctx, "Runtime.evaluate", map[string]any{
		"expression":    code,
		"returnByValue": true,
		"awaitPromise":  true,
	}, sessionID, 60*time.Second)
	if err != nil {
		return err
	}
	if exRaw, ok := result["exceptionDetails"]; ok && exRaw != nil {
		data, _ := json.Marshal(exRaw)
		var ex struct {
			Text      string `json:"text"`
			Exception struct {
				Description string `json:"description"`
			} `json:"exception"`
		}
		_ = json.Unmarshal(data, &ex)
		msg := ex.Exception.Description
		if msg == "" {
			msg = ex.Text
		}
		if msg == "" {
			msg = "页面脚本执行失败"
		}
		if len(msg) > 300 {
			msg = msg[:300]
		}
		return fmt.Errorf("%s", msg)
	}
	rawResult, _ := result["result"].(map[string]any)
	if rawResult == nil {
		return fmt.Errorf("页面脚本无返回")
	}
	valueRaw, _ := json.Marshal(rawResult["value"])
	if out == nil {
		return nil
	}
	return json.Unmarshal(valueRaw, out)
}

// EvaluateValue is Evaluate without a typed destination (returns the value).
func (d *ChromeCdpDriver) EvaluateValue(ctx context.Context, code string) (any, error) {
	var v any
	err := d.Evaluate(ctx, code, &v)
	return v, err
}

// HasCookiesForDomains reports whether any cookie exists for the domains
// (names/domains only; values are never read back into Go code paths here).
func (d *ChromeCdpDriver) HasCookiesForDomains(ctx context.Context, domains []string) bool {
	d.mu.Lock()
	sessionID := d.sessionID
	d.mu.Unlock()
	if sessionID == "" {
		return false
	}
	result, err := d.send(ctx, "Storage.getCookies", map[string]any{}, sessionID, 15*time.Second)
	if err != nil {
		return false
	}
	raw, _ := json.Marshal(result["cookies"])
	var cookies []struct {
		Domain string `json:"domain"`
	}
	if json.Unmarshal(raw, &cookies) != nil {
		return false
	}
	for _, cookie := range cookies {
		domain := strings.TrimPrefix(cookie.Domain, ".")
		for _, want := range domains {
			if domain == want || strings.HasSuffix(domain, "."+want) {
				return true
			}
		}
	}
	return false
}

// CookiesForDomains returns name→value for every cookie the browser holds on
// domains (values stay in-process and are only handed to local callers).
func (d *ChromeCdpDriver) CookiesForDomains(ctx context.Context, domains []string) map[string]string {
	out := map[string]string{}
	d.mu.Lock()
	sessionID := d.sessionID
	d.mu.Unlock()
	if sessionID == "" {
		return out
	}
	result, err := d.send(ctx, "Storage.getCookies", map[string]any{}, sessionID, 15*time.Second)
	if err != nil {
		return out
	}
	raw, _ := json.Marshal(result["cookies"])
	var cookies []struct {
		Name   string `json:"name"`
		Value  string `json:"value"`
		Domain string `json:"domain"`
	}
	if json.Unmarshal(raw, &cookies) != nil {
		return out
	}
	for _, cookie := range cookies {
		if cookie.Name == "" || cookie.Value == "" {
			continue
		}
		domain := strings.TrimPrefix(cookie.Domain, ".")
		for _, want := range domains {
			if domain == want || strings.HasSuffix(domain, "."+want) {
				out[cookie.Name] = cookie.Value
				break
			}
		}
	}
	return out
}

func (d *ChromeCdpDriver) CloseTarget(ctx context.Context) error {
	d.mu.Lock()
	targetID := d.targetID
	d.mu.Unlock()
	if targetID == "" {
		return nil
	}
	_, err := d.browserSend(ctx, "Target.closeTarget", map[string]any{"targetId": targetID})
	d.mu.Lock()
	d.sessionID = ""
	d.targetID = ""
	d.mu.Unlock()
	return err
}

func (d *ChromeCdpDriver) CloseBrowser(ctx context.Context) error {
	_, _ = d.browserSend(ctx, "Browser.close", map[string]any{})
	d.TerminateSync()
	return nil
}

func (d *ChromeCdpDriver) TerminateSync() {
	d.mu.Lock()
	socket := d.socket
	d.socket = nil
	d.sessionID = ""
	d.targetID = ""
	pending := d.pending
	d.pending = map[int]*pendingCall{}
	child := d.child
	d.child = nil
	d.mu.Unlock()
	if socket != nil {
		_ = socket.Close(websocket.StatusNormalClosure, "")
	}
	for _, p := range pending {
		p.ch <- cdpReply{Error: &struct {
			Message string `json:"message"`
		}{Message: "Chrome 驱动已关闭。"}}
	}
	if child != nil && child.Process != nil {
		_ = child.Process.Signal(os.Interrupt)
		done := make(chan struct{})
		go func() {
			_ = child.Wait()
			close(done)
		}()
		select {
		case <-done:
		case <-time.After(5 * time.Second):
			_ = child.Process.Kill()
			select {
			case <-done:
			case <-time.After(2 * time.Second):
			}
		}
	}
	liveMu.Lock()
	delete(liveDrivers, d)
	liveMu.Unlock()
}

// Call sends a CDP command on the current target session.
func (d *ChromeCdpDriver) Call(ctx context.Context, method string, params any) (map[string]any, error) {
	d.mu.Lock()
	sessionID := d.sessionID
	d.mu.Unlock()
	if sessionID == "" {
		return nil, fmt.Errorf("Chrome 采集标签页尚未打开")
	}
	return d.send(ctx, method, params, sessionID, 60*time.Second)
}
