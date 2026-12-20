package api

import (
	"testing"

	"mediadesk-go/internal/store"
)

func dashboardFixture(t *testing.T) *Server {
	t.Helper()
	st, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st.Close() })
	now := store.NowISO()
	if _, err := st.DB.Exec(`INSERT INTO news_items(id,title,url,source_name,summary,published_at,fetched_at,first_seen_at)
    VALUES ('garden','合成花园','https://www.douyin.com/video/1001','样本','春天',?,?,?),
        ('lake','合成花园','https://www.tiktok.com/@fixture/video/1002','样本','春天',?,?,?)`, now, now, now, now, now, now); err != nil {
		t.Fatal(err)
	}
	return &Server{Store: st, Version: "test"}
}

func TestDashboardSinglePoolAcrossConcurrentWindows(t *testing.T) {
	s := dashboardFixture(t)
	type result struct {
		link todayLink
		err  error
	}
	done := make(chan result, 8)
	for range cap(done) {
		go func() {
			link, err := s.useTodayPick("hotspot", "garden", true)
			done <- result{link, err}
		}()
	}
	first := ""
	imports, joins := 0, 0
	for range cap(done) {
		r := <-done
		if r.err != nil || r.link.ReferenceID == "" || !r.link.InPool {
			t.Fatalf("bad pick: %+v", r)
		}
		if first == "" {
			first = r.link.ReferenceID
		}
		if first != r.link.ReferenceID {
			t.Fatalf("different references: %s / %s", first, r.link.ReferenceID)
		}
		if r.link.Imported {
			imports++
		}
		if r.link.Added {
			joins++
		}
	}
	if imports != 1 || joins != 1 {
		t.Fatalf("%d inserts / %d assignments", imports, joins)
	}
	handler := s.Handler()
	data := mustData(t, call(t, handler, "news.sendToTopic", "garden"))
	if data["referenceId"] != first {
		t.Fatal("news and dashboard diverge")
	}
	// User annotations and revised text are not clobbered when the same source is selected.
	if _, err := s.Store.DB.Exec("UPDATE references_items SET content_text='个人修改',is_starred=1 WHERE id=?", first); err != nil {
		t.Fatal(err)
	}
	data = mustData(t, call(t, handler, "topics.useTodayPick", map[string]any{"id": "garden", "kind": "hotspot", "toPool": false}))
	if data["referenceId"] != first || data["inPool"] != true {
		t.Fatalf("wrong linked result: %+v", data)
	}
	ref, err := s.getReference(first)
	if err != nil || ref.ContentText != "个人修改" || !ref.IsStarred {
		t.Fatalf("overwrote reference: %+v, %v", ref, err)
	}
	lake, err := s.useTodayPick("hotspot", "lake", false)
	if err != nil || lake.ReferenceID == first || lake.InPool || !lake.Imported {
		t.Fatalf("same title used as id: %+v, %v", lake, err)
	}
}

func TestDashboardRollsBackFirstImportAndCollection(t *testing.T) {
	s := dashboardFixture(t)
	handler := s.Handler()
	if _, err := s.Store.DB.Exec(`CREATE TRIGGER no_assign BEFORE INSERT ON topic_collection_items
       BEGIN SELECT RAISE(ABORT,'synthetic assignment failure'); END`); err != nil {
		t.Fatal(err)
	}
	args := map[string]any{"kind": "hotspot", "id": "garden", "toPool": true}
	if call(t, handler, "topics.useTodayPick", args).OK {
		t.Fatal("reported failed save as success")
	}
	var count int
	if err := s.Store.DB.QueryRow(`SELECT (SELECT COUNT(*) FROM references_items) +
       (SELECT COUNT(*) FROM topic_collections WHERE name='今日选题池') + (SELECT COUNT(*) FROM topic_collection_items)`).Scan(&count); err != nil || count != 0 {
		t.Fatalf("partial result: %d / %v", count, err)
	}
	if _, err := s.Store.DB.Exec("DROP TRIGGER no_assign"); err != nil {
		t.Fatal(err)
	}
	data := mustData(t, call(t, handler, "topics.useTodayPick", args))
	if data["added"] != true || data["imported"] != true {
		t.Fatalf("retry failed: %+v", data)
	}
	for _, bad := range []map[string]any{
		{"kind": "hotspot", "id": "missing", "toPool": true},
		{"kind": "work", "id": "missing", "toPool": true},
		{"kind": "reference", "id": "missing", "toPool": true},
		{"kind": "hotspot", "id": "garden", "toPool": "anything"},
		{"kind": "other", "id": "garden", "toPool": true},
	} {
		if call(t, handler, "topics.useTodayPick", bad).OK {
			t.Fatalf("accepted invalid action: %+v", bad)
		}
	}
}

func TestDashboardLegacyLinksAndRealDatabaseFailures(t *testing.T) {
	s := dashboardFixture(t)
	handler := s.Handler()
	old := mustData(t, call(t, handler, "radar.importText", map[string]any{"title": "合成花园", "url": "https://www.douyin.com/video/1001", "text": "春天"}))
	link, err := s.useTodayPick("hotspot", "garden", true)
	if err != nil || link.Imported || link.ReferenceID != old["id"] {
		t.Fatalf("legacy link lost: %+v, %v", link, err)
	}
	if _, err := s.Store.DB.Exec("UPDATE references_items SET status='ignored', views=60000,fans=100"); err != nil {
		t.Fatal(err)
	}
	picks := mustData(t, call(t, handler, "topics.todayPicks"))
	if len(picks["lowFanRefs"].([]any)) != 0 {
		t.Fatal("hidden material suggested again")
	}
	if _, err := s.useTodayPick("hotspot", "lake", true); err != nil {
		t.Fatal(err)
	}
	for _, table := range []string{"news_items", "tracked_creators", "topic_collection_items", "publish_records", "channel_daily_snapshots"} {
		if _, err := s.Store.DB.Exec("ALTER TABLE " + table + " RENAME TO disabled_test_table"); err != nil {
			t.Fatal(err)
		}
		method := "topics.todayPicks"
		if table == "publish_records" || table == "channel_daily_snapshots" {
			method = "analytics.overview"
		}
		if call(t, handler, method).OK {
			t.Fatalf("missing %s looked like empty data", table)
		}
		if _, err := s.Store.DB.Exec("ALTER TABLE disabled_test_table RENAME TO " + table); err != nil {
			t.Fatal(err)
		}
		if !call(t, handler, method).OK {
			t.Fatalf("failed to recover %s", table)
		}
	}
}
