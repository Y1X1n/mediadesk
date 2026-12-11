package analytics

import (
	"testing"
	"time"

	"mediadesk-go/internal/store"
)

func TestImportCollectedCreatorWorksPersistsCoverAndDuration(t *testing.T) {
	workspace := t.TempDir()
	st, err := store.Open(workspace)
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	now := store.NowISO()
	if _, err := st.DB.Exec(
		`INSERT INTO tracked_creators (id, platform, uid, name, profile_url, avatar_url, ip_location, bio, tags_json, followers, total_likes, total_works, deep_report_json, last_synced_at, created_at, updated_at)
		 VALUES ('creator-cover-1', 'bilibili', '101010', '封面测试号', NULL, NULL, NULL, '', '[]', NULL, NULL, NULL, NULL, NULL, ?, ?)`,
		now, now); err != nil {
		t.Fatal(err)
	}
	svc := New(st)
	rows := []map[string]any{
		{
			"id": "BV1cover", "title": "带封面作品", "url": "https://www.bilibili.com/video/BV1cover",
			"publishedAt": "2026-12-01T00:00:00.000Z", "views": float64(1234), "likes": nil,
			"extra": map[string]any{"coverUrl": "https://i2.hdslb.com/pic.jpg", "durationSec": float64(205)},
		},
	}
	_, inserted, _, err := svc.ImportCollectedCreatorWorks("creator-cover-1", rows, nil, time.Now())
	if err != nil {
		t.Fatal(err)
	}
	if inserted != 1 {
		t.Fatalf("inserted=%d", inserted)
	}
	var coverVal *string
	var durationVal *int64
	if err := st.DB.QueryRow(
		`SELECT cover_url, duration_sec FROM creator_works WHERE creator_id = ? AND platform_item_id = ?`,
		"creator-cover-1", "BV1cover").Scan(&coverVal, &durationVal); err != nil {
		t.Fatal(err)
	}
	if coverVal == nil || *coverVal != "https://i2.hdslb.com/pic.jpg" {
		t.Fatalf("cover_url not persisted: %v", coverVal)
	}
	if durationVal == nil || *durationVal != 205 {
		t.Fatalf("duration_sec not persisted: %v", durationVal)
	}
	// 再次导入不带封面时应保留已有封面（COALESCE）
	rows2 := []map[string]any{
		{"id": "BV1cover", "title": "带封面作品(更新)", "views": float64(2000)},
	}
	if _, _, _, err := svc.ImportCollectedCreatorWorks("creator-cover-1", rows2, nil, time.Now()); err != nil {
		t.Fatal(err)
	}
	coverVal = nil
	durationVal = nil
	if err := st.DB.QueryRow(
		`SELECT cover_url, duration_sec FROM creator_works WHERE creator_id = ? AND platform_item_id = ?`,
		"creator-cover-1", "BV1cover").Scan(&coverVal, &durationVal); err != nil {
		t.Fatal(err)
	}
	if coverVal == nil || *coverVal != "https://i2.hdslb.com/pic.jpg" {
		t.Fatalf("cover_url wiped on re-import: %v", coverVal)
	}
}
