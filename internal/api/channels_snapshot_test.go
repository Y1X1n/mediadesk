package api

import (
	"encoding/json"
	"mediadesk-go/internal/store"
	"net/http"
	"testing"
	"time"
)

func quickAccount(t *testing.T) (http.Handler, *store.Store, string) {
	t.Helper()
	st, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st.Close() })
	h := (&Server{Store: st}).Handler()
	account := mustData(t, call(t, h, "analytics.upsertChannel", map[string]any{"platform": "douyin", "handleName": "合成快录"}))
	return h, st, account["id"].(string)
}

func TestQuickRecordRejectsInvalidWithoutWriting(t *testing.T) {
	h, _, id := quickAccount(t)
	for _, date := range []any{"", "2026-02-31", "2026-2-3", "2026年12月1日", "0000-01-01", store.LocalDateString(time.Now().AddDate(0, 0, 1)), 123} {
		res := call(t, h, "analytics.recordSnapshot", map[string]any{"channelAccountId": id, "statDate": date, "followers": 10})
		if res.OK || res.Error == nil || res.Error.Code != "ERR_INVALID_ARGUMENT" {
			t.Errorf("accepted invalid date %v", date)
		}
	}
	for _, value := range []any{nil, "2", false, -1, 0.5, 9007199254740992} {
		res := call(t, h, "analytics.recordSnapshot", map[string]any{"channelAccountId": id, "plays": value})
		if res.OK || res.Error == nil || res.Error.Code != "ERR_INVALID_ARGUMENT" {
			t.Errorf("accepted invalid metric %v", value)
		}
	}
	list := call(t, h, "analytics.listSnapshots", id)
	if !list.OK || string(list.Data) != "[]" {
		t.Errorf("invalid entry persisted: %s", list.Data)
	}
}

func TestQuickRecordMergeAndBackfill(t *testing.T) {
	h, st, id := quickAccount(t)
	today := store.LocalDateString(time.Now())
	past := func(days int) string { return store.LocalDateString(time.Now().AddDate(0, 0, -days)) }
	snapshot := func(d string, m map[string]any) map[string]any {
		m["channelAccountId"] = id
		m["statDate"] = d
		return mustData(t, call(t, h, "analytics.recordSnapshot", m))
	}
	snapshot(past(2), map[string]any{"followers": 998, "plays": 1198})
	first := snapshot(today, map[string]any{"reads": 42, "newFollowers": 7})
	patched := snapshot(today, map[string]any{"reads": nil, "newFollowers": 0})
	if first["id"] != patched["id"] || patched["reads"] != float64(42) || patched["newFollowers"] != float64(0) || patched["followers"] != nil {
		t.Errorf("same date must preserve omissions and zero: %+v", patched)
	}
	snapshot(past(13), map[string]any{"followers": 3, "plays": 10})
	summary := mustData(t, call(t, h, "analytics.overview", "new_followers", 7))
	c := summary["channels"].([]any)[0].(map[string]any)
	latest := c["latest"].(map[string]any)
	if summary["totalFollowers"] != float64(998) || c["followers"] != float64(998) || c["totalReads"] != float64(42) || c["totalPlays"] != float64(1198) || latest["followers"] != nil || latest["statDate"] != today {
		t.Errorf("latest actual row and per-metric summary disagree: %+v", c)
	}
	snapshot(today, map[string]any{"followers": 0})
	snapshot(past(1), map[string]any{"followers": 888})
	var current int64
	if err := st.DB.QueryRow("SELECT followers FROM channel_accounts WHERE id=?", id).Scan(&current); err != nil || current != 0 {
		t.Errorf("history overwrote current zero: %d %v", current, err)
	}
	refreshed := mustData(t, call(t, h, "analytics.overview", "followers", 7))
	if refreshed["totalFollowers"] != float64(0) {
		t.Errorf("zero is not missing: %+v", refreshed)
	}
}

func TestQuickRecordIgnoresLegacyBadDatesWithoutMigration(t *testing.T) {
	h, st, id := quickAccount(t)
	mustData(t, call(t, h, "analytics.recordSnapshot", map[string]any{"channelAccountId": id, "followers": 75}))
	for _, date := range []string{"9999-02-31", store.LocalDateString(time.Now().AddDate(0, 0, 2)), "2000-02-31", "2020-1-3"} {
		if _, err := st.DB.Exec(`INSERT INTO channel_daily_snapshots (id,channel_account_id,stat_date,followers,created_at) VALUES (?,?,?,?,?)`, date, id, date, 777, store.NowISO()); err != nil {
			t.Fatal(err)
		}
	}
	var list []Snapshot
	got := call(t, h, "analytics.listSnapshots", id)
	if !got.OK || json.Unmarshal(got.Data, &list) != nil || len(list) != 1 {
		t.Errorf("invalid days became chart points: %s", got.Data)
	}
	if summary := mustData(t, call(t, h, "analytics.overview", "followers", 7)); summary["totalFollowers"] != float64(75) {
		t.Errorf("legacy invalid day used in total: %v", summary["totalFollowers"])
	}
	var count int
	if err := st.DB.QueryRow("SELECT count(*) FROM channel_daily_snapshots").Scan(&count); err != nil || count != 5 {
		t.Fatalf("read must not migrate records: %d %v", count, err)
	}
}

func TestQuickRecordWriteIsAtomic(t *testing.T) {
	h, st, id := quickAccount(t)
	if _, err := st.DB.Exec(`CREATE TRIGGER test_reject_cache BEFORE UPDATE OF followers ON channel_accounts BEGIN SELECT RAISE(ABORT, 'synthetic fault'); END`); err != nil {
		t.Fatal(err)
	}
	result := call(t, h, "analytics.recordSnapshot", map[string]any{"channelAccountId": id, "followers": 1200})
	if result.OK {
		t.Error("failed account update was reported as success")
	}
	if got := call(t, h, "analytics.listSnapshots", id); !got.OK || string(got.Data) != "[]" {
		t.Errorf("partial write left behind: %s", got.Data)
	}
}
