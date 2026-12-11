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
