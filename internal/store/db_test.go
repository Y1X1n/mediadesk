package store

import (
	"path/filepath"
	"testing"
)

func TestOpenFreshDatabaseMigratesToV9(t *testing.T) {
	dir := t.TempDir()
	st, err := Open(dir)
	if err != nil {
		t.Fatalf("open: %v", err)
	}
	defer st.Close()
	if st.SchemaVersion != 11 {
		t.Fatalf("schema version = %d, want 11", st.SchemaVersion)
	}
	for _, table := range []string{
		"accounts", "projects", "settings", "channel_accounts",
		"channel_daily_snapshots", "channel_works", "channel_collection_state",
		"followers_daily", "work_metric_snapshots", "creator_works", "copy_frameworks", "benchmark_comparisons", "episode_reviews",
	} {
		var count int
		err := st.DB.QueryRow(
			`SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name=?`, table).Scan(&count)
		if err != nil || count != 1 {
			t.Fatalf("table %s missing (count=%d err=%v)", table, count, err)
		}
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
	// Reopen the same file: data must persist and version stays 9.
	st2, err := Open(filepath.Clean(dir))
	if err != nil {
		t.Fatal(err)
	}
	defer st2.Close()
	if st2.SchemaVersion != 11 {
		t.Fatalf("reopen schema = %d", st2.SchemaVersion)
	}
	var out2 map[string]any
	ok, _ = st2.GetSetting("feishu.config", &out2)
	if !ok {
		t.Fatal("setting lost after reopen")
	}
}
