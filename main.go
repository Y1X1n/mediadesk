// MediaDesk Go — single-binary desktop app (Wails shell + embedded frontend).
// Modes:
//
//	(default)   native window via Wails WebView
//	--serve     headless HTTP server on loopback (development / smoke tests)
package main

import (
	"embed"
	"flag"
	"fmt"
	"io/fs"
	"log"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"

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

func defaultWorkspace() string {
	if v := os.Getenv("MEDIADESK_WORKSPACE"); v != "" {
		return v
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
	flag.Parse()

	st, err := store.Open(defaultWorkspace())
	if err != nil {
		log.Fatalf("打开工作区数据库失败: %v", err)
	}
	defer st.Close()

	userData := defaultUserDataDir()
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
	aiSvc.OnEvent = srv.BroadcastCopilot
	aiSvc.Host = ai.HostFuncs{
		RenderWechat:   srv.AIRenderWechat,
		ExportPlatform: srv.AIExportPlatform,
		Transcribe:     srv.AITranscribe,
		ExportJianying: srv.AIExportJianying,
	}
	if err := collectorSvc.StartBridge(); err != nil {
		log.Printf("Chrome 桥服务启动失败: %v", err)
	}
	collectorSvc.StartScheduler()
	mcpMgr := mcp.NewManager(st, store.NewSecrets(userData))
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
