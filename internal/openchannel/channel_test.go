package openchannel

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"mediadesk-go/internal/analytics"
	"mediadesk-go/internal/store"
)

const first = `{"ItemInfo":{"BaseInfo":{"OpenUserId":"identity-do-not-store","Id":7891234567891234567,"CreateTime":1735627200,"Desc":"caption","ItemTitle":""},
"StatisticsInfo":{"CommentCountI64":8,"DiggCountI64":12,"CollectCount":0,"ShareCountI64":3},"ShareInfo":{"Url":"https://example.invalid/private"}}}`

func page(items ...string) []byte {
	return []byte(`{"ok":true,"data":{"err_no":0,"data":{"HasMore":true,"AwemeList":[` + strings.Join(items, ",") + `]}}}`)
}

func TestParse(t *testing.T) {
	b, err := parse(page(first))
	if err != nil {
		t.Fatal(err)
	}
	r := b.rows[0]
	if *r.ID != "7891234567891234567" || *r.URL != "https://www.douyin.com/video/7891234567891234567" || r.Title != "caption" || *r.PublishedAt != "2024-12-31T06:40:00.000Z" || r.Views != nil || *r.Comments != 8 || *r.Likes != 12 || *r.Collects != 0 || *r.Shares != 3 {
		t.Fatal(r, *r.PublishedAt)
	}
	for _, invalid := range [][]byte{
		page(), page(first, first), page(first, strings.Replace(first, "identity-do-not-store", "other", 1)),
		page(strings.Replace(first, "7891234567891234567", "12.3", 1)),
		page(strings.Replace(first, "identity-do-not-store", "", 1)),
		page(strings.Replace(first, `"CollectCount":0`, `"CollectCount":-1`, 1)),
		[]byte(strings.Replace(string(page(first)), `"err_no":0`, `"err_no":1`, 1)),
		[]byte(strings.Replace(string(page(first)), `"ok":true`, `"ok":false`, 1)),
	} {
		if _, err := parse(invalid); err == nil || strings.Contains(err.Error(), "identity-do-not-store") {
			t.Fatal(err)
		}
	}
}

func createFixture(t *testing.T) (*store.Store, string) {
	t.Helper()
	st, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = st.Close() })
	file := filepath.Join(t.TempDir(), "sample.json")
	if err := os.WriteFile(file, page(first), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := st.DB.Exec(`INSERT INTO channel_accounts(id,platform,handle_name,auth_mode,created_at,updated_at) VALUES ('old','douyin','handle','portal_manual','created','updated')`); err != nil {
		t.Fatal(err)
	}
	return st, file
}

func expectCount(t *testing.T, st *store.Store, table string, want int) {
	t.Helper()
	var n int
	if err := st.DB.QueryRow("SELECT count(*) FROM " + table).Scan(&n); err != nil || n != want {
		t.Fatalf("%s got %d want %d err=%v", table, n, want, err)
	}
}

func TestBindingAndPageRefresh(t *testing.T) {
	st, file := createFixture(t)
	ctx := t.Context()
	dry, err := Import(ctx, st.WorkspaceRoot, file, "handle", false)
	if err != nil || dry.Applied || dry.Existing || !dry.HasMore || dry.Count != 1 {
		t.Fatal(dry, err)
	}
	expectCount(t, st, "channel_accounts", 1)
	result, err := Import(ctx, st.WorkspaceRoot, file, "handle", true)
	if err != nil || !result.Applied || result.Existing || result.ChannelID != dry.ChannelID {
		t.Fatal(result, err)
	}
	repeat, err := Import(ctx, st.WorkspaceRoot, file, "handle", true)
	if err != nil || !repeat.Existing {
		t.Fatal(repeat, err)
	}
	expectCount(t, st, "channel_accounts", 2)
	expectCount(t, st, "channel_accounts WHERE auth_mode='douyin_open' AND platform_uid LIKE 'sha256:%' AND platform_uid NOT LIKE '%identity-do-not-store%'", 1)
	expectCount(t, st, "channel_works WHERE channel_account_id<>'old' AND source_id='official' AND extra_json='{}' AND views IS NULL AND likes=12", 1)
	expectCount(t, st, "work_metric_snapshots WHERE views IS NULL AND likes=12", 1)
	if err := syncPage(ctx, st, "old", func(context.Context) ([]byte, error) { t.Fatal("called before checking binding"); return nil, nil }); err == nil {
		t.Fatal("unbound")
	}
	if err := syncPage(ctx, st, result.ChannelID, func(context.Context) ([]byte, error) {
		return page(strings.Replace(first, "identity-do-not-store", "other", 1)), nil
	}); err == nil {
		t.Fatal("accepted a different account")
	}
	if _, _, err := analytics.New(st).SaveCollectedChannelWorks(result.ChannelID, []any{}, nil, nil, time.Now()); err == nil {
		t.Fatal("wrong collector")
	}
	expectCount(t, st, "channel_works WHERE active=1", 1)
	second := strings.Replace(first, "7891234567891234567", "7891234567891234568", 1)
	second = strings.Replace(second, `"CommentCountI64":8,`, "", 1)
	if err := syncPage(ctx, st, result.ChannelID, func(context.Context) ([]byte, error) { return page(second), nil }); err != nil {
		t.Fatal(err)
	}
	expectCount(t, st, "channel_works WHERE active=1", 2)
	expectCount(t, st, "channel_works WHERE comments IS NULL", 1)
	expectCount(t, st, "work_metric_snapshots", 2)
	expectCount(t, st, "channel_collection_state WHERE error=''", 1)
}

func TestRollbackOnSnapshotFailure(t *testing.T) {
	st, file := createFixture(t)
	if _, err := st.DB.Exec(`CREATE TRIGGER block BEFORE INSERT ON work_metric_snapshots BEGIN SELECT RAISE(ABORT,'stop'); END`); err != nil {
		t.Fatal(err)
	}
	if _, err := Import(t.Context(), st.WorkspaceRoot, file, "handle", true); err == nil {
		t.Fatal("expected failure")
	}
	expectCount(t, st, "channel_accounts", 1)
	expectCount(t, st, "channel_works", 0)
}
