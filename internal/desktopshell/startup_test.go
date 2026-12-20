package desktopshell

import (
	"fmt"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"
)

func startTestServer(t *testing.T, s *Startup) {
	t.Helper()
	server, _, err := s.Serve(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte("fixture alive"))
	}))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = server.Close() })
}

func TestHeadlessServiceReusedAtItsActualAddress(t *testing.T) {
	base := t.TempDir()
	cfg := Config{DataDir: filepath.Join(base, "profile"), Workspace: filepath.Join(base, "workspace"), ServeAddr: "127.0.0.1:0"}
	first, err := Begin(cfg)
	if err != nil {
		t.Fatal(err)
	}
	defer first.Release()
	startTestServer(t, first)
	first.Release()
	if first.state.Browser.PID != 0 {
		t.Fatal("headless launch unexpectedly opened a browser")
	}

	cfg.ServeAddr, cfg.Port = "", 65531
	second, err := Begin(cfg)
	if err != nil {
		t.Fatal(err)
	}
	defer second.Release()
	if !second.Warm() || second.HasListener() || first.Addr() != second.Addr() {
		t.Fatalf("warm launch did not reuse headless service at %s: %+v", first.Addr(), second)
	}
	second.Release()

	cfg.Workspace = filepath.Join(base, "a different workspace")
	if s, err := Begin(cfg); err == nil {
		s.Release()
		t.Fatal("reused the wrong workspace")
	}
	if _, err := os.Stat(cfg.Workspace); !os.IsNotExist(err) {
		t.Fatalf("different workspace was touched: %v", err)
	}
}

func TestConcurrentLaunchWaitsForStartupBeforeDeciding(t *testing.T) {
	base := t.TempDir()
	cfg := Config{DataDir: filepath.Join(base, "profile"), Workspace: filepath.Join(base, "work"), Port: 65532, Browser: "fixture"}
	first, err := Begin(cfg)
	if err != nil {
		t.Fatal(err)
	}
	defer first.Release()
	if first.Warm() || !first.HasListener() {
		t.Fatal("first invocation didn't reserve a listener")
	}

	type response struct {
		startup *Startup
		err     error
	}
	result := make(chan response, 1)
	go func() {
		startup, err := Begin(cfg)
		result <- response{startup, err}
	}()
	select {
	case got := <-result:
		if got.startup != nil {
			got.startup.Release()
		}
		t.Fatalf("another launch escaped startup arbitration: %v", got.err)
	case <-time.After(150 * time.Millisecond):
	}
	startTestServer(t, first)
	first.Release()
	got := <-result
	if got.err != nil {
		t.Fatal(got.err)
	}
	defer got.startup.Release()
	if !got.startup.Warm() || got.startup.HasListener() || got.startup.Addr() != first.Addr() {
		t.Fatalf("racing launch reserved another listener: %+v", got.startup)
	}
}

func TestForeignHealthDoesNotBecomeMediaDeskWindow(t *testing.T) {
	base := t.TempDir()
	cfg := Config{DataDir: filepath.Join(base, "profile"), Workspace: filepath.Join(base, "workspace"), Browser: "fixture"}
	foreign := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte(`{"ok":true}`))
	}))
	defer foreign.Close()
	foreignAddr := strings.TrimPrefix(foreign.URL, "http://")
	_, p, _ := net.SplitHostPort(foreignAddr)
	cfg.Port, _ = strconv.Atoi(p)
	s, err := Begin(cfg)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Release()
	if s.Warm() || s.Addr() == foreignAddr {
		t.Fatalf("unrelated healthy endpoint was reused: %+v", s)
	}
}

func TestLegacyProcessForSameWorkspaceRequiresExplicitQuit(t *testing.T) {
	base := t.TempDir()
	cfg := Config{DataDir: filepath.Join(base, "profile"), Workspace: filepath.Join(base, "workspace"), Browser: "fixture"}
	legacy := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = fmt.Fprintf(w, `{"ok":true,"data":{"version":"5.1.0-go.0.1","workspaceRoot":%q}}`, cfg.Workspace)
	}))
	defer legacy.Close()
	_, p, _ := net.SplitHostPort(strings.TrimPrefix(legacy.URL, "http://"))
	cfg.Port, _ = strconv.Atoi(p)
	if s, err := Begin(cfg); err == nil {
		s.Release()
		t.Fatal("allowed another backend beside an existing legacy workspace")
	}
	if _, err := os.Stat(cfg.Workspace); !os.IsNotExist(err) {
		t.Fatalf("workspace was touched: %v", err)
	}
}

func TestWorkspaceOwnerUsesFilesystemIdentity(t *testing.T) {
	base := t.TempDir()
	real := filepath.Join(base, "real")
	alias := filepath.Join(base, "alias")
	if err := os.Mkdir(real, 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(real, alias); err != nil {
		t.Skipf("symlinks unavailable: %v", err)
	}
	path1 := filepath.Join(real, "new", "nested")
	path2 := filepath.Join(alias, "new", "nested")
	want, err1 := canonical(path1)
	got, err2 := canonical(path2)
	if err1 != nil || err2 != nil || want != got {
		t.Fatalf("startup identity for a not-yet-created workspace differs: %q %q %v %v", want, got, err1, err2)
	}
	first, err := OwnWorkspace(path1)
	if err != nil {
		t.Fatal(err)
	}
	defer first.Close()
	second, err := OwnWorkspace(path2)
	if err == nil {
		second.Close()
		t.Fatal("double workspace ownership through a symlink")
	}
	if err := first.Close(); err != nil {
		t.Fatal(err)
	}
	third, err := OwnWorkspace(path2)
	if err != nil {
		t.Fatalf("dead lease prevented reopen: %v", err)
	}
	third.Close()
}
