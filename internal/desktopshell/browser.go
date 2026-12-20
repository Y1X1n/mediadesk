package desktopshell

import (
	"errors"
	"log"
	"os/exec"
	"path/filepath"
	"time"
)

type browserSession struct {
	PID       int    `json:"pid,omitempty"`
	Identity  uint64 `json:"identity,omitempty"`
	Origin    string `json:"origin,omitempty"`
	Workspace string `json:"workspace,omitempty"`
	Opened    int64  `json:"opened,omitempty"`
}

type windowState uint8

const (
	windowUnknown windowState = iota
	windowMissing
	windowPresent
)

// osWindowOps keeps subprocess orchestration testable without raising any
// visible window in an unrelated user session.
type windowOps struct {
	identity func(int) uint64
	window   func(int) windowState
	activate func(int, uint64) bool
	start    func(string, ...string) (*exec.Cmd, error)
}

var osWindowOps = windowOps{processIdentity, processWindow, activateProcess, startCommand}

func startCommand(path string, args ...string) (*exec.Cmd, error) {
	cmd := exec.Command(path, args...)
	if err := cmd.Start(); err != nil {
		return nil, err
	}
	return cmd, nil
}

func (s *Startup) OwnsOpenWindow() bool {
	owned := s.state.Browser
	return owned.Identity != 0 && processIdentity(owned.PID) == owned.Identity && processWindow(owned.PID) != windowMissing
}

// OpenWindow returns nil when an existing app window was reused.
func (s *Startup) OpenWindow() (*exec.Cmd, error) {
	return s.openWindow(osWindowOps)
}

// WaitWindow separates a successful handoff from a browser that exited
// before an owned window could be identified.
func (s *Startup) WaitWindow(cmd *exec.Cmd) (bool, error) {
	if cmd == nil {
		return true, nil
	}
	start := time.Now()
	err := cmd.Wait()
	if time.Since(start) >= 2*time.Second {
		return false, nil
	}
	if err == nil && s.OwnsOpenWindow() {
		return true, nil
	}
	return false, errors.New("专用浏览器提前退出，未能确认窗口已经打开。如有旧窗口，请关闭后重试")
}

func (s *Startup) windowStatus(ops windowOps, origin string) (matches, present bool, err error) {
	previous := s.state.Browser
	matches = previous.PID > 0 && previous.Identity != 0 && ops.identity(previous.PID) == previous.Identity
	if !matches {
		return false, false, nil
	}
	state := ops.window(previous.PID)
	present = state != windowMissing || time.Since(time.UnixMilli(previous.Opened)) < 3*time.Second
	if present && (previous.Origin != origin || previous.Workspace != s.cfg.Workspace) {
		return true, true, errors.New("专用窗口仍连接旧服务。为保留当前内容，请先关闭该窗口，再重新打开")
	}
	return matches, present, nil
}

func (s *Startup) openWindow(ops windowOps) (*exec.Cmd, error) {
	if !localAddr(s.Addr()) {
		return nil, errors.New("MediaDesk 窗口需要可用的回环服务")
	}
	origin := "http://" + s.Addr() + "/"
	previous := s.state.Browser
	matches, present, err := s.windowStatus(ops, origin)
	if err != nil {
		return nil, err
	}
	if present {
		if ops.activate(previous.PID, previous.Identity) {
			log.Printf("已请求唤回 MediaDesk 的现有窗口")
		} else {
			log.Printf("MediaDesk 的现有窗口已保留；请从 Dock 唤回")
		}
		return nil, nil
	}
	if s.cfg.Browser == "" {
		return nil, errors.New("未检测到 Chrome / Edge / Chromium（可用 MEDIADESK_CHROME_EXEC 指定）")
	}
	cmd, err := ops.start(s.cfg.Browser,
		"--app="+origin,
		"--user-data-dir="+filepath.Join(s.cfg.DataDir, "chrome-app-profile"),
		"--no-first-run", "--no-default-browser-check", "--window-size=1440,900",
		"--disable-features=Translate", "--disable-sync",
	)
	if err != nil {
		return nil, err
	}
	pid := cmd.Process.Pid
	identity := ops.identity(pid)
	if matches && ops.identity(previous.PID) == previous.Identity {
		// Chrome can hand an open request to its existing profile process.
		pid, identity = previous.PID, previous.Identity
	}
	s.state.Browser = browserSession{PID: pid, Identity: identity, Origin: origin, Workspace: s.cfg.Workspace, Opened: time.Now().UnixMilli()}
	if err := s.save(); err != nil {
		log.Printf("无法记住 MediaDesk 的专用窗口：%v", err)
	}
	return cmd, nil
}
