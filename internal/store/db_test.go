package store

import (
	"path/filepath"
	"testing"
)

func TestOpenFreshDatabaseMigratesToV13(t *testing.T) {
	dir := t.TempDir()
	st, err := Open(dir)
	if err != nil {
		t.Fatalf("open: %v", err)
	}
	defer st.Close()
	if st.SchemaVersion != 13 {
		t.Fatalf("schema version = %d, want 13", st.SchemaVersion)
	}
	for _, table := range []string{
		"accounts", "projects", "settings", "channel_accounts",
		"channel_daily_snapshots", "channel_works", "channel_collection_state",
		"followers_daily", "work_metric_snapshots", "creator_works", "copy_frameworks", "benchmark_comparisons", "episode_reviews", "edit_timelines",
	} {
		var count int
		err := st.DB.QueryRow(
			`SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name=?`, table).Scan(&count)
		if err != nil || count != 1 {
			t.Fatalf("table %s missing (count=%d err=%v)", table, count, err)
		}
	}
}

// TestOldDatabaseGainsEditTimelineTable verifies the additive v13 migration:
// an already-migrated database that loses the new table/version row (the shape
// of a v12 workspace) is repaired on the next open without touching other data.
func TestOldDatabaseGainsEditTimelineTable(t *testing.T) {
	dir := t.TempDir()
	st, err := Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	if err := st.SetSetting("migration.probe", map[string]any{"keep": true}); err != nil {
		t.Fatal(err)
	}
	// Simulate a v12 database: no edit_timelines table and no v13 marker.
	if _, err := st.DB.Exec(`DROP TABLE edit_timelines`); err != nil {
		t.Fatal(err)
	}
	if _, err := st.DB.Exec(`DELETE FROM schema_version WHERE version = 13`); err != nil {
		t.Fatal(err)
	}
	if err := st.Close(); err != nil {
		t.Fatal(err)
	}

	st2, err := Open(dir)
	if err != nil {
		t.Fatalf("reopen old database: %v", err)
	}
	defer st2.Close()
	if st2.SchemaVersion != 13 {
		t.Fatalf("old database schema = %d, want 13", st2.SchemaVersion)
	}
	var count int
	if err := st2.DB.QueryRow(
		`SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='edit_timelines'`).Scan(&count); err != nil || count != 1 {
		t.Fatalf("edit_timelines missing after migration (count=%d err=%v)", count, err)
	}
	var probe map[string]any
	if ok, _ := st2.GetSetting("migration.probe", &probe); !ok || probe["keep"] != true {
		t.Fatalf("existing setting lost across migration: %v", probe)
	}
}

func TestSettingsRoundTripAndReopen(t *testing.T) {
	dir := t.TempDir()
	st, err := Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	if err := st.SetSetting("feishu.config", map[string]any{"webhook": "https://open.feishu.cn/open-apis/bot/v2/hook/x"}); err != nil {
		t.Fatal(err)
	}
	var out map[string]any
	ok, err := st.GetSetting("feishu.config", &out)
	if err != nil || !ok || out["webhook"] == nil {
		t.Fatalf("setting not round-tripped: ok=%v err=%v out=%v", ok, err, out)
	}
	if err := st.Close(); err != nil {
		t.Fatal(err)
	}
	// Reopen the same file: data must persist and version stays 13.
	st2, err := Open(filepath.Clean(dir))
	if err != nil {
		t.Fatal(err)
	}
	defer st2.Close()
	if st2.SchemaVersion != 13 {
		t.Fatalf("reopen schema = %d", st2.SchemaVersion)
	}
	var out2 map[string]any
	ok, _ = st2.GetSetting("feishu.config", &out2)
	if !ok {
		t.Fatal("setting lost after reopen")
	}
}
