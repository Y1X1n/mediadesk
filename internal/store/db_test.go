package store

import (
	"database/sql"
	"path/filepath"
	"strings"
	"testing"
)

func TestOpenFreshDatabaseMigratesToV24(t *testing.T) {
	dir := t.TempDir()
	st, err := Open(dir)
	if err != nil {
		t.Fatalf("open: %v", err)
	}
	defer st.Close()
	if st.SchemaVersion != 24 {
		t.Fatalf("schema version = %d, want 24", st.SchemaVersion)
	}
	for _, table := range []string{
		"accounts", "projects", "settings", "channel_accounts",
		"channel_daily_snapshots", "channel_works", "channel_collection_state",
		"followers_daily", "work_metric_snapshots", "creator_works", "copy_frameworks", "benchmark_comparisons", "episode_reviews", "edit_timelines", "director_workspaces", "director_evidence",
		"playbook_products", "playbook_facts", "playbook_fact_changes", "playbook_ideas",
		"playbook_references", "playbook_scripts", "playbook_reviews", "playbook_publications", "agent_runs", "playbook_accounts", "playbook_assets", "playbook_corpus",
		"sources", "jobs", "job_items", "editorial_tracks", "editorial_requests", "work_comments",
	} {
		var count int
		err := st.DB.QueryRow(
			`SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name=?`, table).Scan(&count)
		if err != nil || count != 1 {
			t.Fatalf("table %s missing (count=%d err=%v)", table, count, err)
		}
	}
}

// revertV22Columns drops the columns migration v22 adds to long-lived tables so
// an old-database simulation can re-run v22 without "duplicate column" errors.
func revertV22Columns(t *testing.T, db *sql.DB) {
	t.Helper()
	stmts := []string{
		`ALTER TABLE tracked_creators DROP COLUMN category`,
		`ALTER TABLE tracked_creators DROP COLUMN starred`,
		`ALTER TABLE creator_works DROP COLUMN source_id`,
		`ALTER TABLE creator_works DROP COLUMN collected_at`,
		`ALTER TABLE creator_works DROP COLUMN field_provenance`,
		`ALTER TABLE creator_works DROP COLUMN missing_fields`,
		`ALTER TABLE channel_works DROP COLUMN source_id`,
		`ALTER TABLE channel_works DROP COLUMN field_provenance`,
		`ALTER TABLE channel_works DROP COLUMN missing_fields`,
		`DROP INDEX IF EXISTS idx_creators_platform_uid`,
		`DROP INDEX IF EXISTS idx_creator_works_ext`,
		`DROP INDEX IF EXISTS idx_creator_works_pub`,
		`DROP INDEX IF EXISTS idx_creator_works_likes`,
		`DROP INDEX IF EXISTS idx_channel_works_ext`,
		`DROP INDEX IF EXISTS idx_channel_works_pub`,
		`DROP TABLE IF EXISTS job_items`,
		`DROP TABLE IF EXISTS jobs`,
		`DROP TABLE IF EXISTS sources`,
	}
	for _, s := range stmts {
		if _, err := db.Exec(s); err != nil {
			t.Fatalf("revert v22 (%s): %v", s, err)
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
	if _, err := st.DB.Exec(`DROP TABLE agent_runs; DROP TABLE playbook_publications; DROP TABLE playbook_reviews; DROP TABLE playbook_scripts; DROP TABLE playbook_references; DROP TABLE playbook_ideas; DROP TABLE playbook_fact_changes; DROP TABLE playbook_facts; DROP TABLE playbook_products; DROP INDEX idx_ref_created; DROP TABLE director_evidence; DROP TABLE director_workspaces; DROP TABLE edit_timelines`); err != nil {
		t.Fatal(err)
	}
	if _, err := st.DB.Exec(`DELETE FROM schema_version WHERE version >= 13`); err != nil {
		t.Fatal(err)
	}
	revertV22Columns(t, st.DB)
	if err := st.Close(); err != nil {
		t.Fatal(err)
	}

	st2, err := Open(dir)
	if err != nil {
		t.Fatalf("reopen old database: %v", err)
	}
	defer st2.Close()
	if st2.SchemaVersion != 24 {
		t.Fatalf("old database schema = %d, want 24", st2.SchemaVersion)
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
	// Reopen the same file: data must persist and version stays 24.
	st2, err := Open(filepath.Clean(dir))
	if err != nil {
		t.Fatal(err)
	}
	defer st2.Close()
	if st2.SchemaVersion != 24 {
		t.Fatalf("reopen schema = %d", st2.SchemaVersion)
	}
	var out2 map[string]any
	ok, _ = st2.GetSetting("feishu.config", &out2)
	if !ok {
		t.Fatal("setting lost after reopen")
	}
}

func TestReferenceShortSearchCanReadInNewestOrder(t *testing.T) {
	store, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	rows, err := store.DB.Query(`EXPLAIN QUERY PLAN SELECT id FROM references_items
      WHERE source NOT IN ('laowangba','discover_sync') AND lower(content_text) LIKE '%ab%'
      ORDER BY created_at DESC LIMIT 20`)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	var plan []string
	for rows.Next() {
		var a, b, c int
		var detail string
		if err = rows.Scan(&a, &b, &c, &detail); err != nil {
			t.Fatal(err)
		}
		plan = append(plan, detail)
	}
	explain := strings.Join(plan, "; ")
	if !strings.Contains(explain, "idx_ref_created") || strings.Contains(explain, "TEMP B-TREE") {
		t.Fatalf("short keyword cannot stop after newest matching rows: %s", explain)
	}
}
