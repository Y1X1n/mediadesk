// MediaDesk Go — single-binary desktop app (embedded frontend).
// Modes:
//
//	(default)   dedicated Chrome --app window over the loopback HTTP service
//	--wails     native window via Wails WebView (fallback shell)
//	--serve     headless HTTP server on loopback (development / smoke tests)
package main

import (
	"context"
	"embed"
	"encoding/json"
	"flag"
	"fmt"
	"io/fs"
	"log"
	"net"
	"net/http"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"time"

	"github.com/wailsapp/wails/v3/pkg/application"

	"mediadesk-go/internal/ai"
	"mediadesk-go/internal/analytics"
	"mediadesk-go/internal/api"
	"mediadesk-go/internal/collectors"
	"mediadesk-go/internal/mcp"
	"mediadesk-go/internal/store"
)

const appVersion = "5.1.0-go.0.1"

//go:embed all:frontend/dist
var frontendFS embed.FS

func defaultWorkspace(userData string) string {
	if v := os.Getenv("MEDIADESK_WORKSPACE"); v != "" {
		return v
	}
	// Persisted via 设置页「选择目录」(settings.pickWorkspace).
	if data, err := os.ReadFile(filepath.Join(userData, "workspace-root.txt")); err == nil {
		if picked := strings.TrimSpace(string(data)); picked != "" {
			return picked
		}
	}
	home, _ := os.UserHomeDir()
	return filepath.Join(home, "MediaDeskWorkspace")
}

func defaultUserDataDir() string {
	if v := os.Getenv("MEDIADESK_USER_DATA"); v != "" {
		return v
	}
	base, err := os.UserConfigDir()
	if err != nil || base == "" {
		home, _ := os.UserHomeDir()
		base = filepath.Join(home, ".config")
	}
	return filepath.Join(base, "MediaDesk")
}

func rootHandler(apiHandler http.Handler) (http.Handler, error) {
	sub, err := fs.Sub(frontendFS, "frontend/dist")
	if err != nil {
		return nil, err
	}
	fileServer := http.FileServer(http.FS(sub))
	mux := http.NewServeMux()
	mux.Handle("/api/", apiHandler)
	mux.Handle("/media-covers/", apiHandler)
	mux.Handle("/project-media/", apiHandler)
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		clean := strings.TrimPrefix(r.URL.Path, "/")
		if clean != "" {
			if _, err := fs.Stat(sub, clean); err != nil {
				r2 := r.Clone(r.Context())
				r2.URL.Path = "/index.html"
				fileServer.ServeHTTP(w, r2)
				return
			}
		}
		fileServer.ServeHTTP(w, r)
	})
	return mux, nil
}

func main() {
	serveAddr := flag.String("serve", "", "serve HTTP on loopback address (e.g. 127.0.0.1:17654) instead of opening a window")
	chromeFlag := flag.Bool("chrome", false, "open the dedicated Chrome --app window (default GUI mode)")
	wailsFlag := flag.Bool("wails", false, "force the native Wails window instead of Chrome --app")
	portFlag := flag.Int("port", 0, "preferred loopback port for Chrome mode (default 17654 or $MEDIADESK_PORT)")
	flag.Parse()
	_ = *chromeFlag

	userData := defaultUserDataDir()
	st, err := store.Open(defaultWorkspace(userData))
	if err != nil {
		log.Fatalf("打开工作区数据库失败: %v", err)
	}
	defer st.Close()

	analyticsSvc := analytics.New(st)
	aiSvc := ai.NewService(st, store.NewSecrets(userData), userData)
	collectorSvc := collectors.NewService(st, store.NewSecrets(userData), userData)
	srv := &api.Server{
		Store:       st,
		Secrets:     store.NewSecrets(userData),
		UserDataDir: userData,
		Version:     appVersion,
		Collector:   collectorSvc,
		Analytics:   analyticsSvc,
	}
	srv.AI = aiSvc
	aiSvc.OnOAuthEvent = func(requestID, providerID string, event map[string]any) {
		evt := map[string]any{}
		for k, v := range event {
			evt[k] = v
		}
		evt["providerId"] = providerID
		srv.Broadcast("oauth", map[string]any{"requestId": requestID, "event": evt})
	}
	aiSvc.Host = ai.HostFuncs{
		RenderWechat:   srv.AIRenderWechat,
		ExportPlatform: srv.AIExportPlatform,
		Transcribe:     srv.AITranscribe,
	}
	srv.StartUpdateCheck()
	srv.StartHotspotBriefLoop()
	srv.StartReviewsAutoLoop()
	if err := collectorSvc.StartBridge(); err != nil {
		log.Printf("Chrome 桥服务启动失败: %v", err)
	}
	collectorSvc.StartScheduler()
	mcpMgr := mcp.NewManager(st, store.NewSecrets(userData))
	mcpMgr.Edit = srv.TimelineManager()
	srv.MCPChange = func(enabled bool, port int) { mcpMgr.Apply(enabled, port) }
	srv.MCPStatus = func() (bool, int) {
		addr := mcpMgr.Addr()
		if addr == "" {
			return false, 0
		}
		_, portStr, err := net.SplitHostPort(addr)
		if err != nil {
			return true, 0
		}
		p, _ := strconv.Atoi(portStr)
		return true, p
	}
	{
		var mcpCfg map[string]any
		if ok, _ := st.GetSetting("mcp.config", &mcpCfg); ok && mcpCfg["enabled"] == true {
			port := 18765
			if p, ok := mcpCfg["port"].(float64); ok {
				port = int(p)
			}
			mcpMgr.Apply(true, port)
		}
	}
	handler, err := rootHandler(srv.Handler())
	if err != nil {
		log.Fatalf("初始化静态资源失败: %v", err)
	}

	if *serveAddr != "" {
		log.Printf("MediaDesk Go 服务监听 http://%s/ (workspace=%s)", *serveAddr, st.WorkspaceRoot)
		log.Fatal(http.ListenAndServe(*serveAddr, handler))
	}

	if !*wailsFlag {
		if runChromeMode(handler, userData, *portFlag, func() {
			mcpMgr.Close()
			collectorSvc.Close()
		}) {
			return
		}
		log.Printf("Chrome 模式不可用，回退原生窗口")
	}

	app := application.New(application.Options{
		Name:        "MediaDesk",
		Description: "MediaDesk creator workstation (Go)",
		Assets:      application.AssetOptions{Handler: handler},
		Mac:         application.MacOptions{ActivationPolicy: application.ActivationPolicyRegular},
		OnShutdown: func() {
			mcpMgr.Close()
			collectorSvc.Close()
			_ = st.Close()
		},
	})
	app.Window.NewWithOptions(application.WebviewWindowOptions{
		Title:     "MediaDesk",
		Width:     1440,
		Height:    900,
		MinWidth:  1120,
		MinHeight: 720,
		URL:       "/",
	})
	if err := app.Run(); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}

// ---------- Chrome --app shell (release route: dedicated Chrome window) ----------

func preferredChromePort(flagPort int) int {
	if flagPort > 0 {
		return flagPort
	}
	if v := os.Getenv("MEDIADESK_PORT"); v != "" {
		if n, err := strconv.Atoi(v); err == nil && n > 0 {
			return n
		}
	}
	return 17654
}

func probeHealthy(port int) bool {
	client := &http.Client{Timeout: 600 * time.Millisecond}
	resp, err := client.Get(fmt.Sprintf("http://127.0.0.1:%d/api/health", port))
	if err != nil {
		return false
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return false
	}
	var env struct {
		OK bool `json:"ok"`
	}
	return json.NewDecoder(resp.Body).Decode(&env) == nil && env.OK
}

func findChromeBrowser() string {
	if v := strings.TrimSpace(os.Getenv("MEDIADESK_CHROME_EXEC")); v != "" {
		return v
	}
	if found := collectors.FindChromeExecutable(); found != "" {
		return found
	}
	candidates := []string{
		"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
		"/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
		"/Applications/Chromium.app/Contents/MacOS/Chromium",
		"/usr/bin/google-chrome",
		"/usr/bin/chromium",
		"/usr/bin/chromium-browser",
		"/usr/bin/microsoft-edge",
	}
	for _, candidate := range candidates {
		if _, err := os.Stat(candidate); err == nil {
			return candidate
		}
	}
	return ""
}

func launchChromeWindow(browser, url, userData string) (*exec.Cmd, error) {
	args := []string{
		"--app=" + url,
		"--user-data-dir=" + filepath.Join(userData, "chrome-app-profile"),
		"--no-first-run",
		"--no-default-browser-check",
		"--window-size=1440,900",
		"--disable-features=Translate",
		"--disable-sync",
	}
	cmd := exec.Command(browser, args...)
	if err := cmd.Start(); err != nil {
		return nil, err
	}
	return cmd, nil
}

// runChromeMode serves the embedded frontend on loopback and opens it in a
// dedicated Chrome --app window. Returns false only when no browser is
// available, in which case the caller falls back to the Wails window.
func runChromeMode(handler http.Handler, userData string, flagPort int, cleanup func()) bool {
	preferred := preferredChromePort(flagPort)
	browser := findChromeBrowser()
	if browser == "" {
		log.Printf("未检测到 Chrome / Edge / Chromium（可用 MEDIADESK_CHROME_EXEC 指定）")
		return false
	}
	// Already running: just open another window against the live service.
	if probeHealthy(preferred) {
		url := fmt.Sprintf("http://127.0.0.1:%d/", preferred)
		log.Printf("MediaDesk 服务已在运行，打开新窗口：%s", url)
		cmd, err := launchChromeWindow(browser, url, userData)
		if err != nil {
			log.Printf("打开 Chrome 窗口失败：%v", err)
			return false
		}
		_ = cmd.Wait()
		return true
	}
	var listener net.Listener
	var err error
	for port := preferred; port < preferred+10; port++ {
		listener, err = net.Listen("tcp", fmt.Sprintf("127.0.0.1:%d", port))
		if err == nil {
			break
		}
	}
	if listener == nil {
		listener, err = net.Listen("tcp", "127.0.0.1:0")
		if err != nil {
			log.Printf("监听回环端口失败：%v", err)
			return false
		}
	}
	port := listener.Addr().(*net.TCPAddr).Port
	server := &http.Server{Handler: handler}
	go func() {
		if serveErr := server.Serve(listener); serveErr != nil && serveErr != http.ErrServerClosed {
			log.Printf("HTTP 服务退出：%v", serveErr)
		}
	}()
	url := fmt.Sprintf("http://127.0.0.1:%d/", port)
	log.Printf("MediaDesk 已启动：%s（专用 Chrome 独立窗口，profile=%s）", url, filepath.Join(userData, "chrome-app-profile"))
	cmd, err := launchChromeWindow(browser, url, userData)
	if err != nil {
		log.Printf("打开 Chrome 窗口失败：%v", err)
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = server.Shutdown(ctx)
		return false
	}
	startedAt := time.Now()
	_ = cmd.Wait()
	if time.Since(startedAt) < 2*time.Second && probeHealthy(port) {
		// Chrome handed the window off to an already-running instance with
		// the same profile and exited immediately. The window exists, so
		// keep serving until interrupted instead of shutting down.
		log.Printf("检测到已有 Chrome 窗口在同一资料目录，服务保持运行（关闭窗口后在终端按 Ctrl+C 退出）")
		sigCh := make(chan os.Signal, 1)
		signal.Notify(sigCh, os.Interrupt, syscall.SIGTERM)
		<-sigCh
	} else if time.Since(startedAt) < 2*time.Second && !probeHealthy(port) {
		log.Printf("Chrome 窗口启动后立即退出且服务不健康，按窗口关闭处理")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_ = server.Shutdown(ctx)
	if cleanup != nil {
		cleanup()
	}
	return true
}
