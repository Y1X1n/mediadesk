package api

import (
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"

	"mediadesk-go/internal/analytics"
	"mediadesk-go/internal/collectors"
	"mediadesk-go/internal/store"
)

func newSyncDLTestServer(t *testing.T) (http.Handler, *store.Store) {
	t.Helper()
	st, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st.Close() })
	srv := &Server{Store: st, Analytics: analytics.New(st), Collector: &collectors.Service{}, Version: "test"}
	return srv.Handler(), st
}

func withDouyinCookies(t *testing.T) {
	t.Helper()
	home := t.TempDir()
	t.Setenv("HOME", home)
	dir := filepath.Join(home, ".douyin-dl")
	if err := os.MkdirAll(dir, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "cookies.json"), []byte(`{"sessionid":"s1"}`), 0o600); err != nil {
		t.Fatal(err)
	}
}

const syncFakeAwemeScript = `
if [ "$1" = "-c" ]; then
  cp "$2" "$DY_SYNC_CFG_LOG"
  out=$(sed -n 's/^path: "\(.*\)"$/\1/p' "$2")
  mkdir -p "$out/post"
  cat > "$out/post/001_data.json" <<'JSON'
{"aweme_id":"7300000000000000001","desc":"置顶新作品：晚饭怎么拍","create_time":1765900000,"aweme_type":0,
 "statistics":{"digg_count":1720,"comment_count":286,"share_count":91,"collect_count":216,"play_count":44010},
 "author":{"nickname":"城市里的晚饭","sec_uid":"MS4wLjABAAAAtest","signature":"每晚教你做一顿饭","follower_count":2350,"total_favorited":18000,"aweme_count":57,"avatar_larger":{"url_list":["https://a.example/av.jpg"]}},
 "video":{"duration":15000,"cover":{"url_list":["https://c.example/1.jpg"]}}}
JSON
  cat > "$out/post/002_data.json" <<'JSON'
{"aweme_id":"7300000000000000002","desc":"图集作品：厨房清单","create_time":1765800000,"aweme_type":68,
 "images":[{"url_list":["https://i.example/1.jpg"]}],
 "statistics":{"digg_count":120,"comment_count":6,"share_count":2,"collect_count":9},
 "author":{"nickname":"城市里的晚饭","sec_uid":"MS4wLjABAAAAtest"}}
JSON
  printf 'banner\n=== Overall Summary ===\n2 saved\n'
  exit 0
fi
exit 2
`

func TestCreatorsSyncWorksUsesDouyinDLWhenLoggedIn(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("shell-script fake CLI is POSIX only")
	}
	handler, st := newSyncDLTestServer(t)
	withDouyinCookies(t)
	cfgLog := filepath.Join(t.TempDir(), "sync-cfg.log")
	t.Setenv("DY_SYNC_CFG_LOG", cfgLog)
	t.Setenv("MEDIADESK_DOUYIN_DL", fakeDouyinDLScript(t, syncFakeAwemeScript))

	created := call(t, handler, "creators.addManual", map[string]any{
		"platform": "douyin", "name": "城市里的晚饭", "profileUrl": "https://www.douyin.com/user/MS4wLjABAAAAtest",
	})
	if !created.OK {
		t.Fatalf("addManual failed: %+v", created.Error)
	}
	id := mustData(t, created)["id"].(string)
	res := call(t, handler, "creators.syncWorks", map[string]any{"id": id})
	if !res.OK {
		t.Fatalf("syncWorks failed: %+v", res.Error)
	}
	data := mustData(t, res)
	if data["synced"].(float64) != 2 || data["inserted"].(float64) != 2 || data["source"] != "douyin-dl" {
		t.Fatalf("syncWorks result wrong: %+v", data)
	}

	cfgRaw, err := os.ReadFile(cfgLog)
	if err != nil {
		t.Fatalf("config not passed: %v", err)
	}
	cfg := string(cfgRaw)
	for _, want := range []string{
		`- "https://www.douyin.com/user/MS4wLjABAAAAtest"`,
		`mode: ["post"]`, "post: 30", "video: false", "json: true", `"sessionid": "s1"`,
	} {
		if !strings.Contains(cfg, want) {
			t.Fatalf("sync config missing %q:\n%s", want, cfg)
		}
	}

	var title, link, publishedAt string
	var likes int64
	if err := st.DB.QueryRow(`SELECT title, url, published_at, likes FROM creator_works WHERE creator_id=? AND platform_item_id='7300000000000000001'`, id).
		Scan(&title, &link, &publishedAt, &likes); err != nil {
		t.Fatalf("work row missing: %v", err)
	}
	if title != "置顶新作品：晚饭怎么拍" || link != "https://www.douyin.com/video/7300000000000000001" || likes != 1720 || !strings.HasPrefix(publishedAt, "2025-12-16T") {
		t.Fatalf("work row wrong: %s %s %s %d", title, link, publishedAt, likes)
	}
	var noteLink string
	if err := st.DB.QueryRow(`SELECT url FROM creator_works WHERE creator_id=? AND platform_item_id='7300000000000000002'`, id).Scan(&noteLink); err != nil || noteLink != "https://www.douyin.com/note/7300000000000000002" {
		t.Fatalf("gallery link wrong: %q (%v)", noteLink, err)
	}
	var name, bio, avatar string
	var followers int64
	var lastSynced *string
	if err := st.DB.QueryRow(`SELECT name, bio, avatar_url, followers, last_synced_at FROM tracked_creators WHERE id=?`, id).
		Scan(&name, &bio, &avatar, &followers, &lastSynced); err != nil {
		t.Fatalf("creator row missing: %v", err)
	}
	if name != "城市里的晚饭" || bio != "每晚教你做一顿饭" || avatar != "https://a.example/av.jpg" || followers != 2350 || lastSynced == nil {
		t.Fatalf("creator profile not refreshed: %s %s %s %d %v", name, bio, avatar, followers, lastSynced)
	}
}

func TestCreatorsSyncWorksReportsExpiredDouyinDLLogin(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("shell-script fake CLI is POSIX only")
	}
	handler, _ := newSyncDLTestServer(t)
	withDouyinCookies(t)
	t.Setenv("MEDIADESK_DOUYIN_DL", fakeDouyinDLScript(t, `
printf '登录态失效，需要重新登录\n'
exit 3
`))
	created := call(t, handler, "creators.addManual", map[string]any{
		"platform": "douyin", "name": "过期登录样本", "profileUrl": "https://www.douyin.com/user/MS4wLjABAAAAexpired",
	})
	id := mustData(t, created)["id"].(string)
	res := call(t, handler, "creators.syncWorks", map[string]any{"id": id})
	if res.OK {
		t.Fatalf("expired login must fail syncWorks")
	}
	if res.Error.Code != "ERR_PROVIDER_REQUEST" || !strings.Contains(res.Error.Message, "重新扫码登录") {
		t.Fatalf("expired login message wrong: %+v", res.Error)
	}
}
