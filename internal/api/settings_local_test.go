package api

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"mediadesk-go/internal/ai"
	"mediadesk-go/internal/store"
)

func TestSettingsLocalDefaultsRetainOtherSlots(t *testing.T) {
	h, _ := newTestServer(t)
	msg := map[string]string{"provider": "offline", "id": "demo"}
	mustData(t, call(t, h, "settings.saveDefaults", map[string]any{"chat": msg}))
	mustData(t, call(t, h, "settings.saveDefaults", map[string]any{"utility": msg}))
	for _, bad := range []any{nil, map[string]any{}, map[string]any{"chat": "oops"}, map[string]any{"chat": map[string]string{"provider": "offline"}}} {
		if call(t, h, "settings.saveDefaults", bad).OK {
			t.Fatalf("accepted invalid defaults: %v", bad)
		}
	}
	d := mustData(t, call(t, h, "settings.catalog"))["defaults"].(map[string]any)
	if len(d) != 3 || d["chat"].(map[string]any)["id"] != "demo" || d["utility"].(map[string]any)["provider"] != "offline" || d["image"] != nil {
		t.Fatalf("wrong defaults: %v", d)
	}
}

func TestSettingsLocalExecutableDoesNotReplaceOnError(t *testing.T) {
	h, _ := newTestServer(t)
	dir := t.TempDir()
	exe := filepath.Join(dir, "yt-dlp.exe")
	if err := os.WriteFile(exe, []byte("synthetic placeholder, never executed"), 0700); err != nil {
		t.Fatal(err)
	}
	mustData(t, call(t, h, "settings.saveYtdlpPath", exe))
	for _, bad := range []any{dir, "relative.exe", filepath.Join(dir, "absent.exe"), map[string]int{"unexpected": 3}} {
		if call(t, h, "settings.saveYtdlpPath", bad).OK {
			t.Fatalf("accepted invalid input: %v", bad)
		}
		v := mustData(t, call(t, h, "media.toolsStatus"))["tools"].(map[string]any)
		if v["configuredYtdlpPath"] != exe || v["ytdlpPath"] != exe {
			t.Fatal("lost working setting")
		}
	}
	if err := os.Rename(exe, exe+".moved"); err != nil {
		t.Fatal(err)
	}
	missing := mustData(t, call(t, h, "media.refreshTools"))["tools"].(map[string]any)
	if missing["configuredYtdlpPath"] != exe || missing["ytdlpPath"] == exe {
		t.Fatal("did not detect missing file")
	}
	v := mustData(t, call(t, h, "settings.saveYtdlpPath", nil))["tools"].(map[string]any)
	if v["configuredYtdlpPath"] != nil {
		t.Fatal("clearing the override did not take effect")
	}
}

func TestSettingsLocalResolverNotAConnectivityTest(t *testing.T) {
	h, _ := newTestServer(t)
	for _, v := range []string{"", "bad", "https://user:pass@example.invalid/entry", "file:///not-a-provider"} {
		if call(t, h, "settings.saveResolver", map[string]any{"provider": "custom", "itemEndpointUrl": v}).OK {
			t.Fatalf("accepted invalid config: %s", v)
		}
	}
	if mustData(t, call(t, h, "settings.resolverInfo"))["provider"] != "off" {
		t.Fatal("invalid config changed current provider")
	}
	mustData(t, call(t, h, "settings.saveResolver", map[string]any{"provider": "custom", "itemEndpointUrl": "https://resolver.example.invalid/entry"}))
	if mustData(t, call(t, h, "settings.testParser"))["ok"] != false {
		t.Fatal("missing token reported ready")
	}
	mustData(t, call(t, h, "settings.saveResolverToken", "offline-demo"))
	check := mustData(t, call(t, h, "settings.testParser"))
	if check["ok"] != true || !strings.Contains(check["message"].(string), "未联网") {
		t.Fatal("claimed network confirmation")
	}
}

type settingsTransport func(*http.Request) (*http.Response, error)

func (f settingsTransport) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }
func TestSettingsYouTubeSyntheticErrorsAndRedaction(t *testing.T) {
	h, _ := newTestServer(t)
	const k = "offline+secret-value&test"
	old := http.DefaultTransport
	defer func() { http.DefaultTransport = old }()
	visits := 0
	code, body := 403, k
	http.DefaultTransport = settingsTransport(func(r *http.Request) (*http.Response, error) {
		visits++
		query := r.URL.Query()
		if query.Get("key") != k || query.Has("mine") || r.URL.Host != "www.googleapis.com" {
			t.Fatal("unexpected probe")
		}
		if code == 0 {
			return nil, errors.New("offline: " + k)
		}
		return &http.Response{StatusCode: code, Body: io.NopCloser(strings.NewReader(body)), Header: make(http.Header)}, nil
	})
	if mustData(t, call(t, h, "settings.testYoutube"))["ok"] != false || visits != 0 {
		t.Fatal("attempt with no key")
	}
	for _, v := range []any{k, map[string]string{"key": k}} {
		mustData(t, call(t, h, "settings.saveYoutubeKey", v))
		if mustData(t, call(t, h, "settings.youtubeInfo"))["configured"] != true {
			t.Fatal("key not configured")
		}
	}
	for _, fixture := range []struct {
		status int
		data   string
		ok     bool
	}{{403, k, false}, {0, k, false}, {200, "bad", false}, {200, `{"items":[]}`, true}} {
		code, body = fixture.status, fixture.data
		result := mustData(t, call(t, h, "settings.testYoutube"))
		if result["ok"] != fixture.ok || strings.Contains(result["message"].(string), k) {
			t.Fatal("invalid result or echoed credential")
		}
	}
	if visits != 4 {
		t.Fatalf("expected four intercepted calls, got %d", visits)
	}
}

func localSettingsServer(t *testing.T) *Server {
	t.Helper()
	user := t.TempDir()
	workspace, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { workspace.Close() })
	sec := store.NewSecrets(user)
	return &Server{Store: workspace, UserDataDir: user, Secrets: sec, AI: ai.NewService(workspace, sec, user), Version: "synthetic"}
}
func TestSettingsWorkspacePinCancelAndNextLaunch(t *testing.T) {
	s := localSettingsServer(t)
	root := s.Store.WorkspaceRoot
	path := filepath.Join(s.UserDataDir, "workspace-root.txt")
	next := t.TempDir()
	invoke := func(v string, ok bool) map[string]any {
		t.Helper()
		w := httptest.NewRecorder()
		s.pickWorkspace(w, func() (string, error) {
			if os.Getenv("MEDIADESK_WORKSPACE") != "" {
				t.Fatal("launched picker under environment pin")
			}
			return v, nil
		})
		var env envelope
		if err := json.Unmarshal(w.Body.Bytes(), &env); err != nil || env.OK != ok {
			t.Fatalf("picker returned %s", w.Body.String())
		}
		if !ok {
			return nil
		}
		return mustData(t, env)
	}
	t.Setenv("MEDIADESK_WORKSPACE", root)
	invoke(next, false)
	t.Setenv("MEDIADESK_WORKSPACE", "")
	if invoke("", true)["cancelled"] != true {
		t.Fatal("cancellation reported as change")
	}
	if _, err := os.Stat(path); !os.IsNotExist(err) {
		t.Fatal("pin or cancellation wrote a path")
	}
	engine := invoke(next, true)["engine"].(map[string]any)
	if engine["workspaceRoot"] != root || engine["nextWorkspaceRoot"] != next || engine["restartRequired"] != true {
		t.Fatal("current/next directory mixed")
	}
	invoke("", true)
	invoke(filepath.Join(root, "missing"), false)
	raw, err := os.ReadFile(path)
	if err != nil || strings.TrimSpace(string(raw)) != next || s.Store.WorkspaceRoot != root {
		t.Fatal("pending directory was damaged")
	}
	if invoke(root, true)["engine"].(map[string]any)["restartRequired"] != false {
		t.Fatal("choosing active root left a pending change")
	}
}

func TestSettingsFailedIndexIsNotEmptyUsage(t *testing.T) {
	s := localSettingsServer(t)
	if s.localInfo()["engine"].(map[string]any)["sqlite"] != true {
		t.Fatal("healthy index not recognized")
	}
	if err := s.Store.DB.Close(); err != nil {
		t.Fatal(err)
	}
	if s.localInfo()["engine"].(map[string]any)["sqlite"] != false {
		t.Fatal("closed index reported readable")
	}
	if call(t, s.Handler(), "settings.usageLedger", map[string]int{"days": 30}).OK {
		t.Fatal("closed index reported empty ledger")
	}
}
