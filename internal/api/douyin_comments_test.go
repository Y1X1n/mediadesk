package api

import (
	"context"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"

	"mediadesk-go/internal/workcomments"
)

func TestDouyinCommentsRequireSelectionAndSaveEvidence(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("POSIX test tool")
	}
	srv, handler, _ := newDouyinToolsTestServer(t)
	t.Setenv("HOME", t.TempDir())
	t.Setenv("MEDIADESK_DOUYIN_DL", fakeDouyinDLScript(t, `
out=$(sed -n 's/^path: "\(.*\)"$/\1/p' "$2")
mkdir -p "$out/sub"
if grep -q '  enabled: true' "$2";then
 grep -q '  max_comments: 5' "$2" || exit 2
 grep -q '  include_replies: true' "$2" || exit 2
fi
echo '{"aweme_id":"999","count":1,"complete":true,"comments":[{"cid":"123","text":"什么时候可以试用？","digg_count":3,"create_time":1700000000}]}' > "$out/sub/one_comments.json"
`))
	_, err := srv.Store.DB.Exec(`INSERT INTO tracked_creators(id,name,platform,created_at,updated_at) VALUES('test','账号','douyin','a','a');
 INSERT INTO creator_works(id,creator_id,platform_item_id,title,url,created_at,updated_at)
 VALUES('video','test','999','作品','https://www.douyin.com/video/999','a','a')`)
	if err != nil {
		t.Fatal(err)
	}
	for i, v := range []struct {
		link    string
		enabled bool
		added   int
	}{
		{"https://www.douyin.com/video/999", false, 0},
		{"https://www.douyin.com/user/foo", true, 0},
		{"https://www.douyin.com/video/998", true, 0},
		{"https://www.douyin.com/video/999", true, 1},
		{"https://www.douyin.com/video/999", true, 0},
	} {
		r := call(t, handler, "douyinTools.download", map[string]any{"url": v.link, "comments": v.enabled, "video": false, "includeReplies": true, "commentLimit": 5})
		if !r.OK {
			t.Fatalf("%d: %+v", i, r.Error)
		}
		data := mustData(t, r)
		report, ok := data["commentImport"].(map[string]any)
		if ok != v.enabled || ok && int(report["added"].(float64)) != v.added {
			t.Fatalf("step %d: %+v", i, data)
		}
	}
	var id, title, body, platform, link, author, date string
	var views any
	var likes int64
	if err := srv.Store.DB.QueryRow(workcomments.Query, "creator:test", "2020-01-01T00:00:00Z").Scan(&id, &title, &body, &platform, &link, &author, &date, &views, &likes); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(title, "作品") || body != "什么时候可以试用？" || likes != 3 || views != nil || date != "2023-11-14T22:13:20Z" {
		t.Fatalf("%s %s %d %v %s", title, body, likes, views, date)
	}
}
func TestScheduledCommentsNoSecretsAndFailureSemantics(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("POSIX test tool")
	}
	srv, _, workspace := newDouyinToolsTestServer(t)
	home := t.TempDir()
	t.Setenv("HOME", home)
	dir := filepath.Join(home, ".douyin-dl")
	if err := os.MkdirAll(dir, 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "cookies.json"), []byte(`{"sessionid":"synthetic-test-only"}`), 0600); err != nil {
		t.Fatal(err)
	}
	scratch := t.TempDir()
	t.Setenv("TMPDIR", scratch)
	t.Setenv("MEDIADESK_DOUYIN_DL", fakeDouyinDLScript(t, `
test "$1" = "-c" || exit 2
grep -q 'video: false' "$2" || exit 2
grep -q '  max_comments: 100' "$2" || exit 2
if grep -q 'private_query' "$2";then exit 2;fi
out=$(sed -n 's/^path: "\(.*\)"$/\1/p' "$2")
case "$RESULT" in
nothing) exit 0 ;;
login) echo 'private output'; exit 3 ;;
empty) echo '{"aweme_id":"999","count":0,"complete":true,"comments":[]}' > "$out/example_comments.json" ;;
partial) echo '{"aweme_id":"999","count":1,"complete":false,"comments":[{"cid":"15","text":"partial"}]}' > "$out/example_comments.json";exit 1;;
success) echo '{"aweme_id":"999","count":1,"complete":true,"comments":[{"cid":"16","text":"ok","user":{"nickname":"private"}}]}' > "$out/example_comments.json" ;;
esac
`))
	_, err := srv.Store.DB.Exec(`INSERT INTO channel_accounts(id,platform,handle_name,created_at,updated_at) VALUES ('our','douyin','自家','a','a');
 INSERT INTO channel_works(id,channel_account_id,platform_item_id,title,url,collected_at,created_at,updated_at) VALUES('example','our','999','作品','https://www.douyin.com/video/999','a','a','a')`)
	if err != nil {
		t.Fatal(err)
	}
	const link = "https://www.douyin.com/video/999?private_query=123"
	for _, v := range []struct {
		mode             string
		added, available int
		hasErr           bool
	}{
		{"nothing", 0, 0, true}, {"login", 0, 0, true}, {"empty", 0, 0, false}, {"partial", 1, 1, true}, {"success", 1, 1, false}, {"success", 0, 1, false},
	} {
		t.Setenv("RESULT", v.mode)
		report, err := srv.importWorkComments(context.Background(), link, 100)
		if (err != nil) != v.hasErr || report.Added != v.added || report.Available != v.available || report.Partial != (v.mode == "partial") {
			t.Fatalf("%s: %+v %v", v.mode, report, err)
		}
		if err != nil && strings.Contains(err.Error(), "private") {
			t.Fatal("unexpected output")
		}
	}
	if _, err := srv.importWorkComments(context.Background(), "https://www.douyin.com/video/888", 100); err == nil {
		t.Fatal("untracked work accepted")
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err := srv.importWorkComments(ctx, link, 100); err == nil {
		t.Fatal("cancel ignored")
	}
	entries, err := os.ReadDir(scratch)
	if err != nil || len(entries) > 0 {
		t.Fatalf("temporary files left %v %v", entries, err)
	}
	if _, err := os.Stat(filepath.Join(workspace, "douyin-downloads")); !os.IsNotExist(err) {
		t.Fatal("unexpected media files")
	}
}
