package store

import (
	"path/filepath"
	"testing"
)

func importFixture(t *testing.T) (*Store, *Store) {
	t.Helper()
	open := func(p string) *Store {
		s, err := Open(filepath.Join(t.TempDir(), p))
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { _ = s.Close() })
		return s
	}
	src := open("from space test")
	dst := open("to space test")
	_, err := src.DB.Exec(`
 INSERT INTO tracked_creators(id,platform,uid,name,created_at,updated_at) VALUES
 ('douyin:default','douyin','d','demo','created','updated'),
 ('douyin:chosen','douyin','c','creator','created','updated'),
 ('hidden','douyin','h','hidden','created','updated'),
 ('local','douyin','l','creator','created','updated');
 INSERT INTO creator_works(id,creator_id,platform_item_id,title,transcript,likes,created_at,updated_at) VALUES
 ('work','local','w','title','voice',4,'created','updated');
 INSERT INTO settings(key,value_json,updated_at) VALUES
 ('benchmark.selected.creator.douyin:chosen','true','updated'),
 ('benchmark.hidden.creator.hidden','true','updated'),
 ('benchmark.hidden.work.work','true','updated'),
 ('other.key','"private"','updated');
 INSERT INTO channel_accounts(id,platform,handle_name,auth_mode,profile_url,oauth_expires_at,created_at,updated_at)
 VALUES ('ch','douyin','handle','portal_manual','https://www.douyin.com/user/p?x=discard','discard','created','updated');
 INSERT INTO channel_works(id,channel_account_id,platform_item_id,title,views,likes,collected_at,created_at,updated_at,extra_json)
 VALUES ('w','ch','p','history',NULL,0,'collected','created','updated','{"author":"user","other":"discard","coverUrl":"discard"}');
 INSERT INTO work_metric_snapshots(channel_account_id,platform_item_id,stat_date,likes,collected_at)
 VALUES ('ch','p','today',0,'collected');
 INSERT INTO channel_daily_snapshots(id,channel_account_id,stat_date,created_at) VALUES ('day','ch','today','created');
 INSERT INTO followers_daily(channel_account_id,day,total,collected_at) VALUES ('ch','today',1,'collected');
 INSERT INTO channel_collection_state(channel_account_id,synced_at,error) VALUES ('ch','today','discard');
 `)
	if err != nil {
		t.Fatal(err)
	}
	return src, dst
}
func requireImportCount(t *testing.T, s *Store, q string, n int) {
	t.Helper()
	var got int
	if err := s.DB.QueryRow("SELECT count(*) FROM " + q).Scan(&got); err != nil || got != n {
		t.Fatalf("%s: got %d, want %d, err=%v", q, got, n, err)
	}
}
func TestAccountImport(t *testing.T) {
	src, dst := importFixture(t)
	from, to := src.WorkspaceRoot, dst.WorkspaceRoot
	preview, err := ImportAccounts(t.Context(), from, to, false)
	if err != nil || preview.Applied || preview.Eligible != 2 || preview.Added["settings"] != 3 {
		t.Fatal(preview, err)
	}
	requireImportCount(t, dst, "channel_accounts", 0)
	if _, err := ImportAccounts(t.Context(), from, from, true); err == nil {
		t.Fatal("same file")
	}
	result, err := ImportAccounts(t.Context(), from, to, true)
	if err != nil || !result.Applied {
		t.Fatal(err)
	}
	for table, count := range preview.Added {
		if count < 1 || result.Added[table] != count {
			t.Fatal(table, result)
		}
		requireImportCount(t, dst, table, count)
	}
	requireImportCount(t, dst, "tracked_creators WHERE "+CreatorCanCollect, 2)
	requireImportCount(t, dst, "channel_works WHERE views IS NULL AND likes=0 AND extra_json='{\"author\":\"user\"}'", 1)
	requireImportCount(t, dst, "channel_accounts WHERE oauth_expires_at IS NULL AND profile_url='https://www.douyin.com/user/p' AND auth_mode='portal_manual'", 1)
	requireImportCount(t, dst, "creator_works WHERE transcript='voice' AND likes=4", 1)
	requireImportCount(t, dst, "channel_collection_state WHERE error!='' AND error!='discard'", 1)
	if _, err := dst.DB.Exec("UPDATE channel_works SET likes=99; DELETE FROM settings WHERE key='benchmark.selected.creator.douyin:chosen'"); err != nil {
		t.Fatal(err)
	}
	again, err := ImportAccounts(t.Context(), from, to, true)
	if err != nil {
		t.Fatal(err)
	}
	for k, n := range again.Added {
		if n != 0 {
			t.Fatal(k, n)
		}
	}
	requireImportCount(t, dst, "tracked_creators WHERE "+CreatorCanCollect, 1)
	requireImportCount(t, dst, "channel_works WHERE likes=99", 1)
	requireImportCount(t, src, "channel_works WHERE likes=0", 1)
}
func TestAccountImportRollback(t *testing.T) {
	for _, sql := range []string{
		"INSERT INTO settings VALUES('benchmark.selected.creator.douyin:default','true','timestamp')",
		"INSERT INTO tracked_creators(id,platform,uid,name,created_at,updated_at) VALUES ('local','douyin','another','name','created','updated')",
		"CREATE TRIGGER fail_import BEFORE INSERT ON followers_daily BEGIN SELECT RAISE(ABORT,'stop'); END",
	} {
		src, dst := importFixture(t)
		if _, err := dst.DB.Exec(sql); err != nil {
			t.Fatal(err)
		}
		if _, err := ImportAccounts(t.Context(), src.WorkspaceRoot, dst.WorkspaceRoot, true); err == nil {
			t.Fatal("expected conflict", sql)
		}
		requireImportCount(t, dst, "channel_accounts", 0)
		requireImportCount(t, dst, "creator_works", 0)
		requireImportCount(t, dst, "settings WHERE key='benchmark.hidden.creator.hidden'", 0)
	}
}
