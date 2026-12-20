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
	"mediadesk-go/internal/desktopshell"
	"mediadesk-go/internal/jobs"
	"mediadesk-go/internal/mcp"
	"mediadesk-go/internal/sources"
	"mediadesk-go/internal/store"
	workspacepkg "mediadesk-go/internal/workspace"
)

//go:embed VERSION
var buildVersion string

var appVersion = strings.TrimSpace(buildVersion)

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
	mux.Handle("/playbook-assets/", apiHandler)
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
	workspace := defaultWorkspace(userData)
	var shell *desktopshell.Startup
	var err error
	if *serveAddr != "" || !*wailsFlag {
		var browser string
		if *serveAddr == "" {
			browser = findChromeBrowser()
		}
		shell, err = desktopshell.Begin(desktopshell.Config{
			DataDir: userData, Workspace: workspace, ServeAddr: *serveAddr,
			Port: preferredChromePort(*portFlag), Browser: browser,
		})
		if err != nil {
			log.Fatalf("MediaDesk 启动失败：%v", err)
		}
		defer shell.Release()
		if shell.Warm() {
			cmd, err := shell.OpenWindow()
			shell.Release()
			if err != nil {
				log.Fatalf("打开 MediaDesk 窗口失败：%v", err)
			}
			if _, err := shell.WaitWindow(cmd); err != nil {
				log.Fatalf("打开 MediaDesk 窗口失败：%v", err)
			}
			return
		}
	}

	owner, err := desktopshell.OwnWorkspace(workspace)
	if err != nil {
		log.Fatalf("工作区未打开：%v", err)
	}
	defer owner.Close()

	st, err := store.Open(workspace)
	if err != nil {
		log.Fatalf("打开工作区数据库失败: %v", err)
	}
	defer st.Close()
	if err := workspacepkg.EnsureLayout(workspace); err != nil {
		log.Printf("初始化工作区目录失败: %v", err)
	}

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
	srv.StartDropzoneWatcher()
	if err := collectorSvc.StartBridge(); err != nil {
		log.Printf("Chrome 桥服务启动失败: %v", err)
	}
	collectorSvc.StartScheduler()
	sourcesSvc := sources.New(st, srv.Secrets)
	if err := sourcesSvc.EnsureBuiltins(); err != nil {
		log.Printf("数据源注册失败: %v", err)
	}
	srv.Sources = sourcesSvc
	jobsSvc := jobs.New(st)
	jobsSvc.Register("record_snapshot", func(ctx context.Context, j store.Job, it store.JobItem) error {
		var p struct {
			ChannelID string   `json:"channelId"`
			StatDate  string   `json:"statDate"`
			Followers *float64 `json:"followers"`
			Plays     *float64 `json:"plays"`
		}
		if err := json.Unmarshal([]byte(j.PayloadJSON), &p); err != nil {
			return err
		}
		var followers, plays *int64
		if p.Followers != nil {
			v := int64(*p.Followers)
			followers = &v
		}
		if p.Plays != nil {
			v := int64(*p.Plays)
			plays = &v
		}
		return analyticsSvc.RecordSnapshot(p.ChannelID, p.StatDate, followers, plays)
	})
	jobsSvc.Register("editorial_refresh", srv.RefreshEditorial)
	jobsSvc.Register("intel_sync", srv.RefreshEditorial)
	jobsSvc.Start(context.Background())
	srv.Jobs = jobsSvc
	mcpMgr := mcp.NewManager(st, store.NewSecrets(userData))
	mcpMgr.Edit = srv.TimelineManager()
	mcpMgr.Shortlist = srv.ShortlistHotspot
	mcpMgr.Editorial = srv.EditorialTool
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
	deskCtx, stopDesk := context.WithCancel(context.Background())
	desk := srv.Editorial()
	desk.Bind(deskCtx)
	defer func() { stopDesk(); desk.Drain() }()
	go desk.Watch(deskCtx)
	handler, err := rootHandler(srv.Handler())
	if err != nil {
		log.Fatalf("初始化静态资源失败: %v", err)
	}

	if *serveAddr != "" {
		_, done, err := shell.Serve(handler)
		shell.Release()
		if err != nil {
			log.Fatalf("MediaDesk 服务启动失败：%v", err)
		}
		log.Printf("MediaDesk Go 服务监听 http://%s/ (workspace=%s)", shell.Addr(), st.WorkspaceRoot)
		ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
		defer stop()
		select {
		case <-ctx.Done():
		case err := <-done:
			if err != nil {
				log.Print(err)
			}
		}
		return
	}

	if shell != nil {
		if shell.HasListener() {
			if err := runChromeMode(handler, shell, func() {
				mcpMgr.Close()
				collectorSvc.Close()
			}); err != nil {
				log.Fatalf("MediaDesk 窗口未打开：%v", err)
			}
			return
		}
		shell.Release()
		log.Printf("未检测到 Chrome / Edge / Chromium，回退原生窗口")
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

func runChromeMode(handler http.Handler, shell *desktopshell.Startup, cleanup func()) error {
	server, _, err := shell.Serve(handler)
	if err != nil {
		return err
	}
	defer cleanup()
	defer func() {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = server.Shutdown(ctx)
	}()
	cmd, err := shell.OpenWindow()
	shell.Release()
	if err != nil {
		return err
	}
	log.Printf("MediaDesk 已启动：http://%s/（专用 Chrome 独立窗口）", shell.Addr())
	keepServing, err := shell.WaitWindow(cmd)
	if err != nil {
		return err
	}
	if keepServing {
		waitForChromeHandoff()
	}
	return nil
}

func waitForChromeHandoff() {
	log.Printf("专用窗口由已有浏览器进程持有。按 Ctrl+C 可退出 MediaDesk 服务")
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	<-ctx.Done()
}
