package store

import (
	"database/sql"
	"errors"
	"testing"
)

func TestDirectorWorkspaceV13MigrationPreservesStateAndOtherRecords(t *testing.T) {
	dir := t.TempDir()
	old, err := Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer old.Close()
	sqlText := `
DROP TABLE agent_runs; DROP TABLE playbook_publications; DROP TABLE playbook_reviews;
DROP TABLE playbook_scripts; DROP TABLE playbook_references;
DROP TABLE playbook_ideas; DROP TABLE playbook_fact_changes; DROP TABLE playbook_facts; DROP TABLE playbook_products;
DROP INDEX idx_ref_created; DROP TABLE director_evidence;
DROP TABLE director_workspaces;
DELETE FROM schema_version WHERE version>=14;
INSERT INTO projects(id,title,folder_rel_path,created_at,updated_at)
VALUES('p','p','projects/p','2026-01-01','2026-01-01');
INSERT INTO references_items(id,source,title,observed_at,created_at,updated_at)
VALUES('r','manual','keep','2026-01-01','2026-01-01','2026-01-01');`
	if _, err = old.DB.Exec(sqlText); err != nil {
		t.Fatal(err)
	}
	revertV22Columns(t, old.DB)
	const legacy = "director.outline.board.p"
	if err = old.SetSetting(legacy, map[string]any{"goal": "preserved"}); err != nil {
		t.Fatal(err)
	}
	if err = old.Close(); err != nil {
		t.Fatal(err)
	}
	st, err := Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	if st.SchemaVersion != 24 {
		t.Fatal(st.SchemaVersion)
	}
	raw, err := DirectorWorkspace(st.DB, "p")
	if err != nil || string(raw) != `{"goal":"preserved"}` {
		t.Fatalf("state %s, err=%v", raw, err)
	}
	var title string
	if err = st.DB.QueryRow("SELECT title FROM references_items WHERE id='r'").Scan(&title); err != nil || title != "keep" {
		t.Fatalf("material changed: %q %v", title, err)
	}
	if err = st.DB.QueryRow("PRAGMA integrity_check").Scan(&title); err != nil || title != "ok" {
		t.Fatalf("integrity: %q %v", title, err)
	}
	if ok, e := st.GetSetting(legacy, new(map[string]any)); e != nil || !ok {
		t.Fatal("legacy backup no longer exists")
	}
}

func TestDirectorSpanStorageIsVersionedAndProjectScoped(t *testing.T) {
	st, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	if _, err = st.DB.Exec(`INSERT INTO projects(id,title,folder_rel_path,created_at,updated_at)
VALUES('p','p','projects/p','x','x'),('q','q','projects/q','x','x')`); err != nil {
		t.Fatal(err)
	}
	start, end := int64(1000), int64(2000)
	span := DirectorSpan{EvidenceID: "e1", SourceID: "ref:r", SourceRevision: "rev-a", Role: "pattern", ExcerptHash: "hash-a", StartMS: &start, EndMS: &end}
	tx, err := st.DB.Begin()
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback()
	if err = SaveDirectorWorkspace(tx, "p", []byte(`{"goal":"p"}`)); err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 2; i++ {
		if err = SaveDirectorSpans(tx, "p", "plan-a", []DirectorSpan{span}); err != nil {
			t.Fatal(err)
		}
	}
	span.SourceRevision = "rev-b"
	if err = SaveDirectorSpans(tx, "p", "plan-b", []DirectorSpan{span}); err != nil {
		t.Fatal(err)
	}
	if err = tx.Commit(); err != nil {
		t.Fatal(err)
	}
	var count int
	if err = st.DB.QueryRow("SELECT count(*) FROM director_evidence WHERE project_id='p'").Scan(&count); err != nil || count != 2 {
		t.Fatalf("wrong generations: %d %v", count, err)
	}
	if _, err = DirectorWorkspace(st.DB, "q"); !errors.Is(err, sql.ErrNoRows) {
		t.Fatal("project scope is not isolated", err)
	}
	if _, err = st.DB.Exec("DELETE FROM projects WHERE id='p'"); err != nil {
		t.Fatal(err)
	}
	if err = st.DB.QueryRow("SELECT count(*) FROM director_evidence").Scan(&count); err != nil || count != 0 {
		t.Fatalf("dangling evidence: %d %v", count, err)
	}
}
