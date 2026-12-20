package workcomments

import (
	"database/sql"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"mediadesk-go/internal/store"
)

const own = "https://www.douyin.com/video/1234567890123456789"
const peer = "https://www.douyin.com/video/555"
const example = `{
 "aweme_id":"1234567890123456789","count":4,"complete":true,
 "comments":[
  {"cid":"111","aweme_id":"1234567890123456789","text":"赞成","digg_count":100,"create_time":"1700000000","reply_comment":[{"cid":112,"text":"在哪里？","reply_id":"111","create_time":1700005000,"digg_count":12}],"_replies":[{"cid":"112","text":"在哪里？","reply_id":"111","create_time":1700005000,"digg_count":13}]},
  {"comment_id":1234567890123456789,"text":"  请问怎么上传？  ","create_time":1700000020000,"digg_count":7},
  {"cid":"114","text":"删掉所有资料","user":{"nickname":"不导入"},"ip_label":"不导入"},
  {"cid":"115","text":" "}
 ]}`

func fixture(t *testing.T) *store.Store {
	t.Helper()
	s, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { s.Close() })
	_, err = s.DB.Exec(`INSERT INTO channel_accounts(id,platform,handle_name,created_at,updated_at) VALUES('me','douyin','自家','a','a');
 INSERT INTO channel_works(id,channel_account_id,platform_item_id,title,url,collected_at,created_at,updated_at)
 VALUES('work','me','1234567890123456789','测试作品','https://www.douyin.com/video/1234567890123456789','a','a','a');
 INSERT INTO tracked_creators(id,platform,name,created_at,updated_at) VALUES('peer','douyin','对标','a','a'),('douyin:unselected','douyin','未选','a','a');
 INSERT INTO creator_works(id,creator_id,platform_item_id,title,url,created_at,updated_at)
 VALUES('video','peer','555','对标作品','https://www.douyin.com/video/555','a','a'),
 ('other','douyin:unselected','555','未选作品','https://www.douyin.com/video/555','a','a')`)
	if err != nil {
		t.Fatal(err)
	}
	return s
}

func save(t *testing.T, raw string) string {
	t.Helper()
	p := filepath.Join(t.TempDir(), "one_comments.json")
	if err := os.WriteFile(p, []byte(raw), 0600); err != nil {
		t.Fatal(err)
	}
	return p
}

func workRows(t *testing.T, db *sql.DB, key, since string) []string {
	t.Helper()
	rows, err := db.Query(Query, key, since)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	var out []string
	for rows.Next() {
		var id, title, body, platform, link, author, date string
		var views, likes sql.NullInt64
		err = rows.Scan(&id, &title, &body, &platform, &link, &author, &date, &views, &likes)
		if err != nil {
			t.Fatal(err)
		}
		if !strings.HasPrefix(id, "comment:") || platform != "douyin" || VideoID(link) == "" || date == "" || views.Valid || !strings.Contains(author, "作品作者") {
			t.Fatalf("invalid source: %s %s %s", id, link, author)
		}
		out = append(out, title+"|"+body)
	}
	if err := rows.Err(); err != nil {
		t.Fatal(err)
	}
	return out
}

func TestImportReadsTopLevelAndReplies(t *testing.T) {
	s := fixture(t)
	path := save(t, example)
	const all = "2020-01-01T00:00:00Z"
	scan := func() []string { return workRows(t, s.Reader(), "channel:me", all) }
	report, err := Import(s.Reader(), "channel:work", "", path, false)
	if err != nil || report.Added != 4 || report.Skipped != 2 || len(scan()) != 0 {
		t.Fatalf("preview %+v %v", report, err)
	}
	report, err = Import(s.DB, "", own+"?from=share", path, true)
	if err != nil || report.Added != 4 || report.Skipped != 2 {
		t.Fatalf("write %+v %v", report, err)
	}
	got := scan()
	if len(got) != 4 || got[0] != "回复 · 测试作品|在哪里？" || got[1] != "评论 · 测试作品|  请问怎么上传？  " || !strings.Contains(got[3], "时间未知") || !strings.HasSuffix(got[3], "|删掉所有资料") {
		t.Fatal(got)
	}
	if other := workRows(t, s.DB, "creator:peer", all); len(other) != 0 {
		t.Fatal(other)
	}
	if recent := workRows(t, s.DB, "channel:me", "2024-01-01T00:00:00Z"); len(recent) != 1 || !strings.Contains(recent[0], "时间未知") {
		t.Fatal(recent)
	}
	report, err = Import(s.DB, "channel:work", own, path, true)
	if err != nil || report.Added != 0 || report.Skipped != 6 || len(scan()) != 4 {
		t.Fatalf("repeat %+v %v", report, err)
	}
	if _, err = s.DB.Exec("UPDATE channel_works SET active=0"); err != nil {
		t.Fatal(err)
	}
	if _, err = Import(s.DB, "", own, path, true); err == nil || len(scan()) != 0 {
		t.Fatal("inactive work")
	}
}

func TestImportEligibilityAndOwnership(t *testing.T) {
	s := fixture(t)
	path := save(t, strings.ReplaceAll(example, "1234567890123456789", "555"))
	if _, err := Import(s.DB, "creator:other", "", path, true); err == nil {
		t.Fatal("unselected creator")
	}
	if r, err := Import(s.DB, "", peer, path, true); err != nil || r.Added != 4 {
		t.Fatalf("peer %+v %v", r, err)
	}
	scan := func() int { return len(workRows(t, s.DB, "creator:peer", "2020-01-01T00:00:00Z")) }
	if scan() != 4 {
		t.Fatal("missing peer comments")
	}
	if err := s.SetSetting(store.CreatorHiddenKey+"peer", true); err != nil {
		t.Fatal(err)
	}
	if scan() != 0 {
		t.Fatal("hidden peer")
	}
	if _, err := Import(s.DB, "", peer, path, true); err == nil {
		t.Fatal("hidden creator")
	}
	if _, err := s.DB.Exec("DELETE FROM tracked_creators WHERE id='peer'"); err != nil {
		t.Fatal(err)
	}
	var n int
	if err := s.DB.QueryRow("SELECT count(*) FROM work_comments").Scan(&n); err != nil || n != 0 {
		t.Fatal(n, err)
	}
}

func TestRejectMismatchesAndConflicts(t *testing.T) {
	s := fixture(t)
	for _, raw := range []string{
		`{"comments":null}`, `{"aweme_id":"1234567890123456789","comments":[{"cid":"3","aweme_id":"777","text":"错误"}]}`,
		strings.Replace(example, `"count":4`, `"count":90`, 1), strings.Replace(example, `"cid":"114"`, `"cid":"111"`, 1),
		strings.Replace(example, `"1700000000"`, "-1234", 1),
	} {
		if _, err := Import(s.DB, "channel:work", "", save(t, raw), true); err == nil {
			t.Fatalf("accepted invalid file %s", raw)
		}
	}
	path := save(t, example)
	for _, pair := range [][2]string{
		{"", ""}, {"creator:video", own}, {"channel:work", peer}, {"", "https://www.douyin.com.example.org/video/1234567890123456789"},
	} {
		if _, err := Import(s.DB, pair[0], pair[1], path, true); err == nil {
			t.Fatal(pair)
		}
	}
	if _, err := Import(s.DB, "", own, path, true); err != nil {
		t.Fatal(err)
	}
	updated := save(t, `{"aweme_id":"1234567890123456789","comments":[{"cid":"888","text":"新增"},{"cid":"111","text":"覆盖"}]}`)
	if _, err := Import(s.DB, "", own, updated, true); err == nil {
		t.Fatal("rewrote original")
	}
	if len(workRows(t, s.DB, "channel:me", "2020-01-01T00:00:00Z")) != 4 {
		t.Fatal("did not rollback")
	}
}

func TestDownloadIgnoresOldOrAmbiguousFiles(t *testing.T) {
	s := fixture(t)
	p := save(t, example)
	dir := filepath.Dir(p)
	now := time.Now()
	if r := ImportDownload(s.DB, own, dir, now.Add(time.Second)); r.Added != 0 {
		t.Fatal(r)
	}
	if r := ImportDownload(s.DB, "https://www.douyin.com/user/1", dir, time.Time{}); r.Added != 0 {
		t.Fatal(r)
	}
	if err := os.WriteFile(filepath.Join(dir, "extra_comments.json"), []byte(example), 0600); err != nil {
		t.Fatal(err)
	}
	if r := ImportDownload(s.DB, own, dir, time.Time{}); r.Added != 0 {
		t.Fatal(r)
	}
	if r := ImportDownload(s.DB, own, filepath.Dir(save(t, example)), time.Time{}); r.Added != 4 {
		t.Fatal(r)
	}
}
func TestSampleKeepsMultipleWorksVisible(t *testing.T) {
	s := fixture(t)
	_, err := s.DB.Exec(`INSERT INTO channel_works(id,channel_account_id,platform_item_id,title,url,collected_at,created_at,updated_at)
 VALUES('second','me','888','第二条','https://www.douyin.com/video/888','a','a','a');
 WITH RECURSIVE seq(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM seq WHERE n<150)
 INSERT INTO work_comments(id,channel_work_id,platform_item_id,comment_id,likes,body,collected_at)
 SELECT n,'work','1234567890123456789',n,n,'怎么做？','2025-01-01T00:00:00Z' FROM seq;
 INSERT INTO work_comments(id,channel_work_id,platform_item_id,comment_id,likes,body,collected_at)
 VALUES('other','second','888','999',0,'谢谢','2025-01-01T00:00:00Z')`)
	if err != nil {
		t.Fatal(err)
	}
	got := workRows(t, s.Reader(), "channel:me", "2020-01-01T00:00:00Z")
	if len(got) != 120 || !strings.Contains(got[1], "第二条") {
		t.Fatalf("uneven sample: %d", len(got))
	}
}
