package desktopshell

import (
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"testing"
	"time"
)

func TestBrowserWindowOpeningAndReuse(t *testing.T) {
	for _, tc := range []struct {
		name      string
		previous  browserSession
		status    windowState
		currentID uint64
		wantStart bool
		wantFocus bool
		wantError bool
	}{
		{name: "headless first open", wantStart: true},
		{name: "existing app window", previous: session(), status: windowPresent, currentID: 123, wantFocus: true},
		{name: "existing app during display transition", previous: session(), status: windowUnknown, currentID: 123, wantFocus: true},
		{name: "no confirmed app window", previous: session(), status: windowMissing, currentID: 123, wantStart: true},
		{name: "stale process id", previous: session(), status: windowPresent, currentID: 124, wantStart: true},
		{name: "other origin", previous: func() browserSession { s := session(); s.Origin = "http://127.0.0.1:17440/"; return s }(), status: windowPresent, currentID: 123, wantError: true},
		{name: "other workspace", previous: func() browserSession { s := session(); s.Workspace = "other"; return s }(), status: windowPresent, currentID: 123, wantError: true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			root := t.TempDir()
			s := Startup{
				cfg: Config{DataDir: root, Workspace: "workspace", Browser: "/fixture/browser"},
				state: launchState{
					Service: serviceIdentity{Addr: "127.0.0.1:17439"},
					Browser: tc.previous,
				},
			}
			started, activated := false, false
			ops := windowOps{
				identity: func(pid int) uint64 {
					if pid == 12 {
						return tc.currentID
					}
					return 456
				},
				window: func(pid int) windowState {
					if pid != 12 {
						t.Fatalf("queried unrelated process: %d", pid)
					}
					return tc.status
				},
				activate: func(pid int, identity uint64) bool {
					if pid != 12 || identity != 123 {
						t.Fatalf("activated unrelated process %d/%d", pid, identity)
					}
					activated = true
					return true
				},
				start: func(name string, argv ...string) (*exec.Cmd, error) {
					started = true
					expected := []string{"--app=http://127.0.0.1:17439/", "--user-data-dir=" + filepath.Join(root, "chrome-app-profile")}
					if name != "/fixture/browser" || !reflect.DeepEqual(argv[:2], expected) {
						t.Fatalf("opened wrong browser/profile/origin: %s %q", name, argv)
					}
					return &exec.Cmd{Process: &os.Process{Pid: 34}}, nil
				},
			}
			cmd, err := s.openWindow(ops)
			if (err != nil) != tc.wantError || started != tc.wantStart ||
				activated != tc.wantFocus || (cmd != nil) != tc.wantStart {
				t.Fatalf("started=%v, focused=%v, cmd=%v, error=%v", started, activated, cmd, err)
			}
		})
	}
}

func session() browserSession {
	return browserSession{PID: 12, Identity: 123, Origin: "http://127.0.0.1:17439/", Workspace: "workspace", Opened: time.Now().Add(-30 * time.Second).UnixMilli()}
}

func TestBrowserStartupGraceAvoidsAnotherWindow(t *testing.T) {
	p := session()
	p.Opened = time.Now().UnixMilli()
	s := Startup{cfg: Config{Workspace: p.Workspace}, state: launchState{Browser: p}}
	matches, present, err := s.windowStatus(windowOps{
		window:   func(int) windowState { return windowMissing },
		identity: func(int) uint64 { return p.Identity },
	}, p.Origin)
	if !matches || !present || err != nil {
		t.Fatalf("racing invocation could create another window: %v %v %v", matches, present, err)
	}
}
