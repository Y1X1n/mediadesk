package collectors

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"testing"

	"mediadesk-go/internal/analytics"
	"mediadesk-go/internal/store"
)

func TestBridgeImportPersistsRows(t *testing.T) {
	workspace := t.TempDir()
	userData := t.TempDir()
	st, err := store.Open(workspace)
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	svc := NewService(st, store.NewSecrets(userData), userData)

	channelIDValue := "bridge-channel-1"
	now := store.NowISO()
	if _, err := st.DB.Exec(
		`INSERT INTO channel_accounts (id, account_id, platform, handle_name, platform_uid, profile_url, followers, total_reads, total_plays, diagnosis_json, last_synced_at, created_at, updated_at, auth_mode, avatar_url, oauth_expires_at, total_likes)
		 VALUES (?, NULL, 'douyin', '桥测试号', NULL, NULL, NULL, NULL, NULL, NULL, NULL, ?, ?, 'portal_manual', NULL, NULL, NULL)`,
		channelIDValue, now, now); err != nil {
		t.Fatal(err)
	}

	cfg, err := EnsureBridgeConfig(userData)
	if err != nil {
		t.Fatal(err)
	}
	handler := svc.handleBridgeImport(cfg.Token)

	payload := map[string]any{
		"platform": "douyin",
		"mode":     "self",
		"targetId": channelIDValue,
		"followersResult": map[string]any{
			"total": float64(777),
			"history": []any{
				map[string]any{"day": "2026-01-01", "total": float64(700)},
			},
		},
		"rows": []map[string]any{
			{"id": "111", "title": "桥作品", "url": "https://www.douyin.com/video/111", "views": float64(99), "likes": float64(9), "comments": float64(1), "favorites": float64(2), "shares": float64(0), "extra": map[string]any{}},
		},
	}
	body, _ := json.Marshal(payload)
	req := httptest.NewRequest(http.MethodPost, "/api/collect/import", bytes.NewReader(body))
	req.Header.Set("authorization", "Bearer wrong-token")
	rec := httptest.NewRecorder()
	handler(rec, req)
	if rec.Code != 401 {
		t.Fatalf("wrong token status = %d body=%s", rec.Code, rec.Body.String())
	}

	req = httptest.NewRequest(http.MethodPost, "/api/collect/import", bytes.NewReader(body))
	req.Header.Set("authorization", "Bearer "+cfg.Token)
	rec = httptest.NewRecorder()
	handler(rec, req)
	if rec.Code != 200 {
		t.Fatalf("import status=%d body=%s", rec.Code, rec.Body.String())
	}
	works, err := svc.Analytics.ListChannelWorks(channelIDValue, 10)
	if err != nil || len(works) != 1 {
		t.Fatalf("works=%v err=%v", works, err)
	}
	daily, err := svc.Analytics.ListFollowersDaily(channelIDValue, 10)
	if err != nil || len(daily) == 0 {
		t.Fatalf("followers daily=%v err=%v", daily, err)
	}
	foundHistory := false
	for _, d := range daily {
		if d.Day == "2026-01-01" && d.Total == 700 {
			foundHistory = true
		}
	}
	if !foundHistory {
		t.Fatalf("backfilled history missing: %+v", daily)
	}
	// snapshot file written under workspace collection/
	folder := svc.FolderPath(workspace, "douyin", channelIDValue)
	entries, err := os.ReadDir(folder)
	if err != nil || len(entries) == 0 {
		t.Fatalf("snapshot folder missing: %v entries=%v", err, entries)
	}
	var _ = analytics.New
}

func TestBenchmarkBridgePreservesHistoricalWorksWithoutNewImports(t *testing.T) {
	workspace := t.TempDir()
	userData := t.TempDir()
	st, err := store.Open(workspace)
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	now := store.NowISO()
	for _, c := range []struct{ id, platform, profile string }{
		{"legacy", "bilibili", "https://space.bilibili.com/7"},
		{"active", "douyin", "https://www.douyin.com/user/fixture"},
	} {
		if _, err := st.DB.Exec(`INSERT INTO tracked_creators (id,platform,name,profile_url,created_at,updated_at)
			VALUES (?,?, '合成对标',?,?,?)`, c.id, c.platform, c.profile, now, now); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := st.DB.Exec(`INSERT INTO creator_works (id,creator_id,title,created_at,updated_at)
		VALUES ('archive','legacy','原有历史',?,?)`, now, now); err != nil {
		t.Fatal(err)
	}
	h := NewService(st, store.NewSecrets(userData), userData).handleBridgeImport("fixture-token")
	send := func(platform, id, profile string, want int) {
		t.Helper()
		payload, _ := json.Marshal(map[string]any{"platform": platform, "mode": "benchmark", "targetId": id, "profileUrl": profile,
			"rows": []map[string]any{{"id": "01", "title": "合成新作品", "url": "https://www.douyin.com/video/01"}}})
		req := httptest.NewRequest(http.MethodPost, "/api/collect/import", bytes.NewReader(payload))
		req.Header.Set("authorization", "Bearer fixture-token")
		out := httptest.NewRecorder()
		h(out, req)
		if out.Code != want {
			t.Fatalf("platform=%s target=%s: got %d need %d: %s", platform, id, out.Code, want, out.Body.String())
		}
	}
	send("bilibili", "legacy", "", http.StatusBadRequest)
	send("bilibili", "", "https://space.bilibili.com/7", http.StatusBadRequest)
	send("douyin", "legacy", "https://www.douyin.com/user/fixture", http.StatusConflict)
	send("x", "active", "", http.StatusConflict)
	send("douyin", "", "https://space.bilibili.com/7", http.StatusConflict)
	var count int
	var title string
	if err := st.DB.QueryRow(`SELECT COUNT(*),min(title) FROM creator_works`).Scan(&count, &title); err != nil || count != 1 || title != "原有历史" {
		t.Fatalf("rejected bridge requests changed storage: count=%d title=%s err=%v", count, title, err)
	}
	send("douyin", "", "https://www.douyin.com/user/fixture/", http.StatusOK)
	if err := st.DB.QueryRow(`SELECT COUNT(*) FROM creator_works WHERE creator_id='active'`).Scan(&count); err != nil || count != 1 {
		t.Fatalf("selected account lost bridge writes: count=%d err=%v", count, err)
	}
}
