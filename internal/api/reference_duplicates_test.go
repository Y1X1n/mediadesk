package api

import (
	"testing"

	"mediadesk-go/internal/store"
)

func seedDupRef(t *testing.T, st *store.Store, id, source, title, url, content string) {
	t.Helper()
	now := store.NowISO()
	if _, err := st.DB.Exec(`INSERT INTO references_items
		(id, source, title, url, observed_at, content_text, status, created_at, updated_at)
		VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?)`,
		id, source, title, url, now, content, now, now); err != nil {
		t.Fatal(err)
	}
}

func TestDiscoverDuplicatesMarksTitleContentAndSkipsShortNoise(t *testing.T) {
	st, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	srv := &Server{Store: st, Version: "test"}
	handler := srv.Handler()

	// Same normalized title (whitespace/case-insensitive) → title duplicate.
	seedDupRef(t, st, "a1", "manual", "WorkBuddy 零基础教学", "https://ex.invalid/a1", "正文一")
	seedDupRef(t, st, "a2", "manual", "  workbuddy   零基础教学 ", "https://ex.invalid/a2", "正文二")
	// Same long content with different titles → content duplicate.
	shared := "这是一段足够长的相同正文内容，用于验证疑似重复标记。"
	seedDupRef(t, st, "b1", "manual", "标题甲", "https://ex.invalid/b1", shared)
	seedDupRef(t, st, "b2", "manual", "标题乙", "https://ex.invalid/b2", shared)
	// Short noisy bodies must not collide.
	seedDupRef(t, st, "c1", "manual", "短正文一", "https://ex.invalid/c1", "144")
	seedDupRef(t, st, "c2", "manual", "短正文二", "https://ex.invalid/c2", "144")
	// Unique row stays unmarked.
	seedDupRef(t, st, "d1", "manual", "唯一标题", "https://ex.invalid/d1", "没有任何重复的正文内容。")
	// Archived (legacy) duplicates only show in the archived scope.
	seedDupRef(t, st, "z1", "laowangba", "归档重复标题", "https://ex.invalid/z1", "归档正文一")
	seedDupRef(t, st, "z2", "laowangba", "归档重复标题", "https://ex.invalid/z2", "归档正文二")

	res := call(t, handler, "discover.duplicates", map[string]any{"scope": "live"})
	if !res.OK {
		t.Fatalf("discover.duplicates failed: %+v", res.Error)
	}
	payload := mustData(t, res)
	if payload["total"] != float64(7) {
		t.Fatalf("live total should be 7, got %v", payload["total"])
	}
	if payload["duplicateRowCount"] != float64(4) {
		t.Fatalf("expected 4 marked live rows, got %v", payload["duplicateRowCount"])
	}
	groups, _ := payload["duplicateGroups"].([]any)
	if len(groups) != 2 {
		t.Fatalf("expected 2 live duplicate groups, got %d: %+v", len(groups), groups)
	}
	reasons := map[string]int{}
	marked := map[string]bool{}
	for _, raw := range groups {
		g := raw.(map[string]any)
		reasons[g["reason"].(string)]++
		for _, it := range g["items"].([]any) {
			marked[it.(map[string]any)["id"].(string)] = true
		}
	}
	if reasons["title"] != 1 || reasons["content"] != 1 {
		t.Fatalf("expected one title group and one content group: %+v", reasons)
	}
	for _, id := range []string{"a1", "a2", "b1", "b2"} {
		if !marked[id] {
			t.Fatalf("%s should be marked", id)
		}
	}
	for _, id := range []string{"c1", "c2", "d1"} {
		if marked[id] {
			t.Fatalf("%s must not be marked", id)
		}
	}

	// discover.list rows carry the suspicion markers.
	list := call(t, handler, "discover.list", map[string]any{})
	if !list.OK {
		t.Fatalf("discover.list failed: %+v", list.Error)
	}
	var rows []map[string]any
	if err := jsonUnmarshal(list.Data, &rows); err != nil {
		t.Fatal(err)
	}
	byID := map[string]map[string]any{}
	for _, row := range rows {
		byID[row["id"].(string)] = row
	}
	if byID["a1"]["duplicateCount"] != float64(2) || byID["a1"]["duplicateReason"] != "title" || byID["a1"]["duplicateGroup"] == "" {
		t.Fatalf("a1 should carry title duplicate marks: %+v", byID["a1"])
	}
	if byID["b2"]["duplicateReason"] != "content" {
		t.Fatalf("b2 should carry content duplicate mark: %+v", byID["b2"])
	}
	if _, ok := byID["d1"]["duplicateCount"]; ok {
		t.Fatalf("unique row must not be marked: %+v", byID["d1"])
	}

	// Archived scope: only the legacy pair groups together, and radar.list marks it.
	arch := call(t, handler, "discover.duplicates", map[string]any{"scope": "archived"})
	if !arch.OK {
		t.Fatalf("archived duplicates failed: %+v", arch.Error)
	}
	archPayload := mustData(t, arch)
	if archPayload["duplicateRowCount"] != float64(2) || len(archPayload["duplicateGroups"].([]any)) != 1 {
		t.Fatalf("archived scope should find exactly one pair: %+v", archPayload)
	}
	radar := call(t, handler, "radar.list", map[string]any{"archived": true})
	if !radar.OK {
		t.Fatalf("radar.list failed: %+v", radar.Error)
	}
	var radarRows []map[string]any
	if err := jsonUnmarshal(radar.Data, &radarRows); err != nil {
		t.Fatal(err)
	}
	found := false
	for _, row := range radarRows {
		if row["id"] == "z1" {
			found = row["duplicateCount"] == float64(2) && row["duplicateGroup"] != ""
		}
	}
	if !found {
		t.Fatalf("radar archived list should mark z1 as duplicate: %+v", radarRows)
	}

	bad := call(t, handler, "discover.duplicates", map[string]any{"scope": "weird"})
	if bad.OK {
		t.Fatalf("unknown scope must be rejected")
	}
}
