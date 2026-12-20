package api

import (
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"

	"mediadesk-go/internal/collectors"
	"mediadesk-go/internal/store"
)

func fakeDouyinDLScript(t *testing.T, script string) string {
	t.Helper()
	dir := t.TempDir()
	path := filepath.Join(dir, "douyin-dl")
	if err := os.WriteFile(path, []byte("#!/bin/sh\n"+script), 0o755); err != nil {
		t.Fatal(err)
	}
	return path
}

func newDouyinToolsTestServer(t *testing.T) (*Server, http.Handler, string) {
	t.Helper()
	workspace := t.TempDir()
	st, err := store.Open(workspace)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st.Close() })
	srv := &Server{Store: st, Version: "test"}
	return srv, srv.Handler(), workspace
}

const douyinAgentFakeScript = `
if [ -n "$DY_ARGS_LOG" ]; then printf '%s\n' "$@" > "$DY_ARGS_LOG"; fi
if [ "$1" = "agent" ]; then
  case "$2" in
    doctor) printf '%s\n' '{"schema":1,"ok":true,"verb":"doctor","data":{"version":"2.1.1","cookies":{"login_status":"logged_in","exists":true},"deps":{"ffmpeg":{"available":true}},"verbs":{"hot":{"level":"anonymous","ready":true}}}}' ;;
    inspect) printf '%s\n' '{"schema":1,"ok":true,"verb":"inspect","data":{"input":"https://v.douyin.com/x","url_type":"user","capability":"cookie","suggested_verb":"user","note":"profile"}}' ;;
    user) printf '%s\n' '{"schema":1,"ok":true,"verb":"user","data":{"sec_uid":"MS4wLjABAAAA","nickname":"测试博主","follower_count":1234,"aweme_count":56}}' ;;
    login) printf '%s\n' '{"schema":1,"ok":true,"verb":"login","data":{"saved_to":"/tmp/cookies.json","login_status":"logged_in","keys_present":["sessionid"]}}' ;;
    live) printf '%s\n' '{"schema":1,"ok":true,"verb":"live","data":{"files":["room_1.mp4"],"segments":1,"duration_s":30,"stopped_reason":"max_duration"}}' ;;
    transcribe) printf '%s\n' '{"schema":1,"ok":true,"verb":"transcribe","data":{"items":[{"input":"/tmp/a.mp4","transcript_path":"/tmp/a.txt"}],"count":1,"failed":0}}' ;;
    search) printf '%s\n' '{"schema":1,"ok":true,"verb":"search","data":{"items":[{"aweme_id":"7111","desc":"搜索命中","author":{"nickname":"作者A","sec_uid":"MS4w"},"stats":{"digg":10,"comment":2,"share":1,"collect":3},"media_type":"video","share_url":"https://www.douyin.com/video/7111"}]}}' ;;
    *) printf '%s\n' '{"schema":1,"ok":false,"error":{"code":"USAGE","message":"unknown verb"}}'; exit 2 ;;
  esac
  exit 0
fi
`

func TestDouyinToolsDoctorInspectUserLoginLiveTranscribe(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("shell-script fake CLI is POSIX only")
	}
	srv, handler, workspace := newDouyinToolsTestServer(t)
	home := t.TempDir()
	t.Setenv("HOME", home)
	argsLog := filepath.Join(t.TempDir(), "args.log")
	t.Setenv("DY_ARGS_LOG", argsLog)
	t.Setenv("MEDIADESK_DOUYIN_DL", fakeDouyinDLScript(t, douyinAgentFakeScript))
	argsWere := func(t *testing.T) string {
		t.Helper()
		raw, err := os.ReadFile(argsLog)
		if err != nil {
			t.Fatalf("args log missing: %v", err)
		}
		return strings.ReplaceAll(strings.TrimSpace(string(raw)), "\n", " ")
	}

	doctor := call(t, handler, "douyinTools.doctor", nil)
	if !doctor.OK {
		t.Fatalf("doctor failed: %+v", doctor.Error)
	}
	d := mustData(t, doctor)
	if d["via"] != "douyin-dl" || d["version"] != "2.1.1" {
		t.Fatalf("doctor data wrong: %+v", d)
	}

	insp := call(t, handler, "douyinTools.inspect", map[string]any{"url": "https://v.douyin.com/x"})
	if !insp.OK {
		t.Fatalf("inspect failed: %+v", insp.Error)
	}
	if mustData(t, insp)["url_type"] != "user" {
		t.Fatalf("inspect wrong: %+v", mustData(t, insp))
	}
	if got := argsWere(t); got != "agent inspect https://v.douyin.com/x" {
		t.Fatalf("inspect args: %q", got)
	}
	if bad := call(t, handler, "douyinTools.inspect", map[string]any{}); bad.OK {
		t.Fatalf("empty inspect url must be rejected")
	}

	user := call(t, handler, "douyinTools.user", map[string]any{"target": "https://www.douyin.com/user/MS4wLjABAAAA"})
	if !user.OK {
		t.Fatalf("user failed: %+v", user.Error)
	}
	if mustData(t, user)["nickname"] != "测试博主" {
		t.Fatalf("user wrong: %+v", mustData(t, user))
	}
	if got := argsWere(t); got != "agent user https://www.douyin.com/user/MS4wLjABAAAA" {
		t.Fatalf("user args: %q", got)
	}

	var gotWait time.Duration
	srv.douyinLoginFn = func(timeout time.Duration) (map[string]string, error) {
		gotWait = timeout
		return map[string]string{"sessionid": "s1", "ttwid": "t1", "weird name": "x"}, nil
	}
	login := call(t, handler, "douyinTools.login", map[string]any{"timeoutSec": 120})
	if !login.OK {
		t.Fatalf("login failed: %+v", login.Error)
	}
	loginData := mustData(t, login)
	if loginData["login_status"] != "logged_in" || loginData["via"] != "mediadesk-chrome" {
		t.Fatalf("login wrong: %+v", loginData)
	}
	if gotWait != 120*time.Second {
		t.Fatalf("login wait wrong: %s", gotWait)
	}
	savedTo, _ := loginData["saved_to"].(string)
	if savedTo != filepath.Join(home, ".douyin-dl", "cookies.json") {
		t.Fatalf("cookies path wrong: %q", savedTo)
	}
	rawCookies, readErr := os.ReadFile(savedTo)
	if readErr != nil || !strings.Contains(string(rawCookies), `"sessionid": "s1"`) || strings.Contains(string(rawCookies), "weird name") {
		t.Fatalf("saved cookies wrong: %s (%v)", rawCookies, readErr)
	}
	if info, statErr := os.Stat(savedTo); statErr != nil || info.Mode().Perm() != 0o600 {
		t.Fatalf("cookies file must be 0600: %v %v", info, statErr)
	}
	if got := argsWere(t); strings.Contains(got, "login") {
		t.Fatalf("browser login must not shell out to douyin-dl: %q", got)
	}
	statusAfter := call(t, handler, "douyinTools.status", nil)
	loggedInTool := map[string]any(nil)
	for _, raw := range mustData(t, statusAfter)["tools"].([]any) {
		if tool := raw.(map[string]any); tool["id"] == "douyin-dl" {
			loggedInTool = tool
		}
	}
	if loggedInTool == nil || loggedInTool["loggedIn"] != true || loggedInTool["loginStatus"] != "logged_in" {
		t.Fatalf("status must reflect saved cookies: %+v", loggedInTool)
	}
	srv.douyinLoginFn = func(time.Duration) (map[string]string, error) { return nil, collectors.ErrLoginTimeout }
	timedOut := call(t, handler, "douyinTools.login", map[string]any{"timeoutSec": 30})
	if timedOut.OK || timedOut.Error.Code != "ERR_NEEDS_HUMAN_ACTION" || !strings.Contains(timedOut.Error.Message, "超时") {
		t.Fatalf("timeout mapping wrong: %+v", timedOut.Error)
	}
	srv.douyinLoginFn = nil
	cookieFile := filepath.Join(t.TempDir(), "cookies-export.json")
	if err := os.WriteFile(cookieFile, []byte(`{"sessionid":"x"}`), 0o600); err != nil {
		t.Fatal(err)
	}
	imported := call(t, handler, "douyinTools.login", map[string]any{"fromFile": cookieFile})
	if !imported.OK {
		t.Fatalf("login --from-file failed: %+v", imported.Error)
	}
	if got := argsWere(t); got != "agent login --from-file "+cookieFile {
		t.Fatalf("from-file args: %q", got)
	}
	if badFile := call(t, handler, "douyinTools.login", map[string]any{"fromFile": "/no/such/cookies.json"}); badFile.OK {
		t.Fatalf("missing fromFile must be rejected")
	}

	live := call(t, handler, "douyinTools.live", map[string]any{"url": "https://live.douyin.com/123", "maxDurationSec": 30})
	if !live.OK {
		t.Fatalf("live failed: %+v", live.Error)
	}
	liveData := mustData(t, live)
	outDir, _ := liveData["outDir"].(string)
	if !strings.HasPrefix(outDir, filepath.Join(workspace, "douyin-downloads", "live")) {
		t.Fatalf("live outDir must be under workspace: %q", outDir)
	}
	if st, err := os.Stat(outDir); err != nil || !st.IsDir() {
		t.Fatalf("live outDir not created: %v", err)
	}
	if got := argsWere(t); got != "agent live https://live.douyin.com/123 --max-duration 30 --out "+outDir {
		t.Fatalf("live args: %q", got)
	}
	if bad := call(t, handler, "douyinTools.live", map[string]any{"url": "https://live.douyin.com/123", "maxDurationSec": 0}); !bad.OK {
		// maxDurationSec 0 is clamped to 1, so a valid run must succeed.
		t.Fatalf("live with 0 seconds must clamp: %+v", bad.Error)
	}

	media := filepath.Join(workspace, "clip.mp4")
	if err := os.WriteFile(media, []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	tr := call(t, handler, "douyinTools.transcribe", map[string]any{"path": "clip.mp4", "model": "base", "language": "zh"})
	if !tr.OK {
		t.Fatalf("transcribe failed: %+v", tr.Error)
	}
	if mustData(t, tr)["count"].(float64) != 1 {
		t.Fatalf("transcribe wrong: %+v", mustData(t, tr))
	}
	if got := argsWere(t); got != "agent transcribe "+media+" --model base --language zh" {
		t.Fatalf("transcribe args: %q", got)
	}
	if bad := call(t, handler, "douyinTools.transcribe", map[string]any{"path": "nope.mp4"}); bad.OK {
		t.Fatalf("missing media path must be rejected")
	}
}

func TestDouyinToolsSearchOptionsAndLoginError(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("shell-script fake CLI is POSIX only")
	}
	_, handler, _ := newDouyinToolsTestServer(t)
	t.Setenv("HOME", t.TempDir())
	argsLog := filepath.Join(t.TempDir(), "args.log")
	t.Setenv("DY_ARGS_LOG", argsLog)
	t.Setenv("MEDIADESK_DOUYIN_DL", fakeDouyinDLScript(t, douyinAgentFakeScript))
	ok := call(t, handler, "douyinTools.search", map[string]any{"keyword": "露营", "max": 5, "sort": "likes", "publishDays": 7})
	if !ok.OK {
		t.Fatalf("search failed: %+v", ok.Error)
	}
	raw, _ := os.ReadFile(argsLog)
	if got := strings.ReplaceAll(strings.TrimSpace(string(raw)), "\n", " "); got != "agent search 露营 --max 5 --sort likes --publish-days 7" {
		t.Fatalf("search args: %q", got)
	}
	items, _ := mustData(t, ok)["items"].([]any)
	if len(items) != 1 || items[0].(map[string]any)["aweme_id"] != "7111" {
		t.Fatalf("search items wrong: %+v", items)
	}
	if bad := call(t, handler, "douyinTools.search", map[string]any{"keyword": "露营", "sort": "hot"}); bad.OK {
		t.Fatalf("invalid sort must be rejected")
	}
	if bad := call(t, handler, "douyinTools.search", map[string]any{"keyword": "露营", "publishDays": 30}); bad.OK {
		t.Fatalf("invalid publishDays must be rejected")
	}

	// A failing verb prints its envelope and exits non-zero: the translated
	// message and RPC code must surface instead of a raw JSON line.
	t.Setenv("MEDIADESK_DOUYIN_DL", fakeDouyinDLScript(t, `
printf '%s\n' '{"schema":1,"ok":false,"verb":"search","error":{"code":"LOGIN_REQUIRED","message":"Search needs a logged-in session; none is saved.","action":{"kind":"run_command","command":"douyin-dl agent login"}}}'
exit 2
`))
	denied := call(t, handler, "douyinTools.search", map[string]any{"keyword": "露营"})
	if denied.OK {
		t.Fatalf("login error must surface")
	}
	if denied.Error.Code != "ERR_NEEDS_HUMAN_ACTION" || !strings.Contains(denied.Error.Message, "扫码登录") {
		t.Fatalf("login error wrong: %+v", denied.Error)
	}
	if strings.Contains(denied.Error.Message, `"schema"`) {
		t.Fatalf("raw envelope leaked into message: %s", denied.Error.Message)
	}
}

func TestDouyinToolsDownloadWithFakeCLI(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("shell-script fake CLI is POSIX only")
	}
	_, handler, workspace := newDouyinToolsTestServer(t)
	home := t.TempDir()
	t.Setenv("HOME", home)
	if err := os.MkdirAll(filepath.Join(home, ".douyin-dl"), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(home, ".douyin-dl", "cookies.json"),
		[]byte(`{"sessionid":"secret-session","ttwid":"t1"}`), 0o600); err != nil {
		t.Fatal(err)
	}
	cfgCopy := filepath.Join(t.TempDir(), "cfg.log")
	t.Setenv("DY_CFG_LOG", cfgCopy)
	// The fake CLI mode: read `-c <cfg>`, copy it, create outputs in `path:`.
	script := `
if [ "$1" = "-c" ]; then
  cp "$2" "$DY_CFG_LOG"
  out=$(sed -n 's/^path: "\(.*\)"$/\1/p' "$2")
  mkdir -p "$out/sub"
  printf 'video' > "$out/sub/001.mp4"
  printf '{}' > "$out/sub/001_data.json"
  printf 'banner\n=== Overall Summary ===\nok\n'
  exit 0
fi
exit 2
`
	t.Setenv("MEDIADESK_DOUYIN_DL", fakeDouyinDLScript(t, script))
	res := call(t, handler, "douyinTools.download", map[string]any{
		"url": "https://www.douyin.com/user/MS4wLjABAAAA", "mode": "post", "limit": 3, "video": false, "json": true,
	})
	if !res.OK {
		t.Fatalf("download failed: %+v", res.Error)
	}
	data := mustData(t, res)
	outDir, _ := data["path"].(string)
	if !strings.HasPrefix(outDir, filepath.Join(workspace, "douyin-downloads")) {
		t.Fatalf("download dir must live under workspace: %q", outDir)
	}
	if data["count"].(float64) != 2 {
		t.Fatalf("files count wrong: %+v", data)
	}
	files, _ := data["files"].([]any)
	if len(files) != 2 || files[0] != "sub/001.mp4" || files[1] != "sub/001_data.json" {
		t.Fatalf("files wrong: %+v", files)
	}
	if !strings.Contains(data["output"].(string), "Overall Summary") {
		t.Fatalf("output tail missing: %+v", data["output"])
	}
	raw, err := os.ReadFile(cfgCopy)
	if err != nil {
		t.Fatalf("config not copied: %v", err)
	}
	cfg := string(raw)
	for _, want := range []string{
		`link:` + "\n" + `  - "https://www.douyin.com/user/MS4wLjABAAAA"`,
		`mode: ["post"]`,
		"number:\n  post: 3",
		"video: false", "json: true",
		`cookies:`, `"sessionid": "secret-session"`, `"ttwid": "t1"`,
	} {
		if !strings.Contains(cfg, want) {
			t.Fatalf("config missing %q:\n%s", want, cfg)
		}
	}
	// The workspace output dir must not receive cookie files or configs.
	entries, _ := os.ReadDir(outDir)
	for _, entry := range entries {
		if strings.Contains(entry.Name(), "cookie") || strings.HasSuffix(entry.Name(), ".yml") {
			t.Fatalf("secret file leaked into workspace output: %s", entry.Name())
		}
	}

	if bad := call(t, handler, "douyinTools.download", map[string]any{"url": "https://www.douyin.com/video/1", "mode": "nope"}); bad.OK {
		t.Fatalf("invalid mode must be rejected")
	}
	if bad := call(t, handler, "douyinTools.download", map[string]any{}); bad.OK {
		t.Fatalf("missing url must be rejected")
	}

	t.Setenv("MEDIADESK_DOUYIN_DL", fakeDouyinDLScript(t, `
printf '登录态失效，需要重新登录\n'
exit 3
`))
	expired := call(t, handler, "douyinTools.download", map[string]any{"url": "https://www.douyin.com/video/1"})
	if expired.OK {
		t.Fatalf("exit code 3 must fail")
	}
	if expired.Error.Code != "ERR_NEEDS_HUMAN_ACTION" || !strings.Contains(expired.Error.Message, "重新扫码登录") {
		t.Fatalf("exit 3 mapping wrong: %+v", expired.Error)
	}
}

func TestDouyinToolsStatusReflectsCookieSession(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("shell-script fake CLI is POSIX only")
	}
	_, handler, _ := newDouyinToolsTestServer(t)
	home := t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("MEDIADESK_DOUYIN_DL", fakeDouyinDLScript(t, `echo "2.1.1"`))
	stateDir := filepath.Join(home, ".douyin-dl")
	if err := os.MkdirAll(stateDir, 0o700); err != nil {
		t.Fatal(err)
	}
	cookiesPath := filepath.Join(stateDir, "cookies.json")
	if err := os.WriteFile(cookiesPath, []byte(`{"ttwid":"only-device"}`), 0o600); err != nil {
		t.Fatal(err)
	}
	statusOf := func(t *testing.T) map[string]any {
		t.Helper()
		res := call(t, handler, "douyinTools.status", nil)
		if !res.OK {
			t.Fatalf("status failed: %+v", res.Error)
		}
		for _, raw := range mustData(t, res)["tools"].([]any) {
			tool := raw.(map[string]any)
			if tool["id"] == "douyin-dl" {
				return tool
			}
		}
		t.Fatalf("douyin-dl tool missing")
		return nil
	}
	deviceOnly := statusOf(t)
	if deviceOnly["loggedIn"] != false || deviceOnly["loginStatus"] != "device_only" {
		t.Fatalf("device-only cookies must not count as login: %+v", deviceOnly)
	}
	if err := os.WriteFile(cookiesPath, []byte(`{"sessionid":"s1","ttwid":"t"}`), 0o600); err != nil {
		t.Fatal(err)
	}
	loggedIn := statusOf(t)
	if loggedIn["loggedIn"] != true || loggedIn["loginStatus"] != "logged_in" {
		t.Fatalf("session cookie must count as login: %+v", loggedIn)
	}
}
