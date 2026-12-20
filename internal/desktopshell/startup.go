package desktopshell

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

const instancePath = "/_mediadesk/instance"

var errAlreadyLocked = errors.New("MediaDesk 锁已被占用")

// OwnWorkspace protects the database and workers even if a second entry is
// configured with different profile data or requests the native window.
func OwnWorkspace(path string) (*os.File, error) {
	if err := os.MkdirAll(path, 0755); err != nil {
		return nil, err
	}
	f, err := lockFile(filepath.Join(path, ".mediadesk-owner.lock"), 0)
	if errors.Is(err, errAlreadyLocked) {
		err = errors.New("这个工作区已在另一个 MediaDesk 进程中打开")
	}
	return f, err
}

type Config struct {
	DataDir   string
	Workspace string
	ServeAddr string
	Port      int
	Browser   string
}

type serviceIdentity struct {
	Addr      string `json:"addr"`
	Workspace string `json:"workspace"`
	Nonce     string `json:"nonce"`
}

type launchState struct {
	Service serviceIdentity `json:"service"`
	Browser browserSession  `json:"browser"`
}

type Startup struct {
	cfg      Config
	lock     *os.File
	listener net.Listener
	state    launchState
	warm     bool
}

func canonical(path string) (string, error) {
	abs, err := filepath.Abs(path)
	if err != nil {
		return "", err
	}
	for prefix := abs; ; prefix = filepath.Dir(prefix) {
		resolved, err := filepath.EvalSymlinks(prefix)
		if err == nil {
			tail, err := filepath.Rel(prefix, abs)
			return filepath.Join(resolved, tail), err
		}
		if !errors.Is(err, os.ErrNotExist) || prefix == filepath.Dir(prefix) {
			return "", err
		}
	}
}

func Begin(cfg Config) (_ *Startup, resultErr error) {
	if cfg.ServeAddr == "" && (cfg.Port < 1 || cfg.Port > 65535) {
		return nil, fmt.Errorf("启动端口 %d 无效", cfg.Port)
	}
	if err := os.MkdirAll(cfg.DataDir, 0700); err != nil {
		return nil, err
	}
	var err error
	cfg.DataDir, err = canonical(cfg.DataDir)
	if err != nil {
		return nil, err
	}
	cfg.Workspace, err = canonical(cfg.Workspace)
	if err != nil {
		return nil, err
	}

	s := &Startup{cfg: cfg}
	s.lock, err = lockFile(filepath.Join(cfg.DataDir, "launcher.lock"), 10*time.Second)
	if errors.Is(err, errAlreadyLocked) {
		err = errors.New("另一个 MediaDesk 正在启动，请稍后重试")
	}
	if err != nil {
		return nil, err
	}
	defer func() {
		if resultErr != nil {
			s.Release()
		}
	}()

	state, err := s.load()
	if err != nil {
		return nil, err
	}
	s.state = state
	if alive(state.Service) {
		switch {
		case state.Service.Workspace != cfg.Workspace:
			return nil, errors.New("当前 MediaDesk 仍使用上次的工作区。请先退出，再打开新工作区")
		case cfg.ServeAddr != "":
			return nil, errors.New("这个 MediaDesk 工作区已经启动")
		default:
			s.warm = true
			return s, nil
		}
	}

	// A legacy service has no launcher ownership record. Never start a
	// second backend for its workspace, even if its HTTP port would fall back.
	address := cfg.ServeAddr
	if address == "" {
		address = net.JoinHostPort("127.0.0.1", strconv.Itoa(cfg.Port))
	}
	if workspace, ok := legacyWorkspace(address); ok && workspace == cfg.Workspace {
		return nil, errors.New("检测到同一工作区的 MediaDesk 已在运行。请先退出旧的进程，再重新打开")
	}

	if cfg.ServeAddr == "" && cfg.Browser == "" {
		return s, nil
	}
	s.listener, err = listen(cfg)
	if err != nil {
		return nil, err
	}
	var nonce [16]byte
	if _, err := rand.Read(nonce[:]); err != nil {
		return nil, err
	}
	s.state.Service = serviceIdentity{
		Addr: s.listener.Addr().String(), Workspace: cfg.Workspace,
		Nonce: hex.EncodeToString(nonce[:]),
	}
	if cfg.ServeAddr == "" {
		if _, _, err := s.windowStatus(osWindowOps, "http://"+s.Addr()+"/"); err != nil {
			return nil, err
		}
	}
	return s, nil
}

func listen(cfg Config) (net.Listener, error) {
	if cfg.ServeAddr != "" {
		return net.Listen("tcp", cfg.ServeAddr)
	}
	for port := cfg.Port; port < cfg.Port+10 && port <= 65535; port++ {
		addr := net.JoinHostPort("127.0.0.1", strconv.Itoa(port))
		if listener, err := net.Listen("tcp", addr); err == nil {
			return listener, nil
		}
	}
	return net.Listen("tcp", "127.0.0.1:0")
}

func (s *Startup) Addr() string {
	return s.state.Service.Addr
}

func (s *Startup) Warm() bool {
	return s.warm
}

func (s *Startup) HasListener() bool {
	return s.listener != nil
}

func (s *Startup) Release() {
	if s.listener != nil {
		_ = s.listener.Close()
		s.listener = nil
	}
	if s.lock != nil {
		_ = s.lock.Close()
		s.lock = nil
	}
}

func (s *Startup) Serve(handler http.Handler) (*http.Server, <-chan error, error) {
	if s.listener == nil {
		return nil, nil, errors.New("没有可用的 MediaDesk 监听地址")
	}
	if err := s.save(); err != nil {
		return nil, nil, err
	}
	mux := http.NewServeMux()
	token := s.state.Service.Nonce
	mux.HandleFunc("GET "+instancePath, func(w http.ResponseWriter, r *http.Request) {
		if !localAddr(r.RemoteAddr) {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Cache-Control", "no-store")
		_, _ = io.WriteString(w, token)
	})
	mux.Handle("/", handler)
	server := &http.Server{Handler: mux}
	done := make(chan error, 1)
	listener := s.listener
	s.listener = nil
	go func() { done <- server.Serve(listener) }()
	return server, done, nil
}

func (s *Startup) statePath() string {
	return filepath.Join(s.cfg.DataDir, "launcher.json")
}

func (s *Startup) load() (launchState, error) {
	var state launchState
	b, err := os.ReadFile(s.statePath())
	if errors.Is(err, os.ErrNotExist) {
		return state, nil
	}
	if err != nil {
		return state, err
	}
	if err := json.Unmarshal(b, &state); err != nil {
		return state, errors.New("无法读取 MediaDesk 启动状态")
	}
	return state, nil
}

func (s *Startup) save() error {
	b, err := json.Marshal(s.state)
	if err != nil {
		return err
	}
	f, err := os.CreateTemp(s.cfg.DataDir, ".launcher-*")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	_, writeErr := f.Write(b)
	closeErr := f.Close()
	if err := errors.Join(writeErr, closeErr); err != nil {
		return err
	}
	return os.Rename(f.Name(), s.statePath())
}

func localAddr(addr string) bool {
	host, port, err := net.SplitHostPort(addr)
	if err != nil {
		return false
	}
	n, err := strconv.Atoi(port)
	return err == nil && n > 0 && n <= 65535 && net.ParseIP(host).IsLoopback()
}

var localClient = &http.Client{
	Timeout:       500 * time.Millisecond,
	Transport:     &http.Transport{DisableKeepAlives: true},
	CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
}

func localRead(addr, route string, limit int64) []byte {
	if !localAddr(addr) {
		return nil
	}
	resp, err := localClient.Get("http://" + addr + route)
	if err != nil {
		return nil
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil
	}
	b, err := io.ReadAll(io.LimitReader(resp.Body, limit+1))
	if err != nil || int64(len(b)) > limit {
		return nil
	}
	return b
}

func alive(state serviceIdentity) bool {
	decoded, err := hex.DecodeString(state.Nonce)
	return err == nil && len(decoded) == 16 && string(localRead(state.Addr, instancePath, 32)) == state.Nonce
}

func legacyWorkspace(addr string) (string, bool) {
	var health struct {
		OK   bool `json:"ok"`
		Data struct {
			Version   string `json:"version"`
			Workspace string `json:"workspaceRoot"`
		} `json:"data"`
	}
	if json.Unmarshal(localRead(addr, "/api/health", 16384), &health) != nil ||
		!health.OK || !strings.Contains(health.Data.Version, "-go.") || health.Data.Workspace == "" {
		return "", false
	}
	path, err := canonical(health.Data.Workspace)
	return path, err == nil
}
