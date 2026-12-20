package api

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"mediadesk-go/internal/analytics"
	"mediadesk-go/internal/store"
)

func postCall(t *testing.T, endpoint, method string, args ...any) envelope {
	t.Helper()
	body, _ := json.Marshal(map[string]any{"method": method, "args": args})
	resp, err := http.Post(endpoint+"/api/call", "application/json", bytes.NewReader(body))
	if err != nil {
		t.Fatalf("http post %s: %v", method, err)
	}
	defer resp.Body.Close()
	var env envelope
	if err := json.NewDecoder(resp.Body).Decode(&env); err != nil {
		t.Fatalf("decode %s: %v", method, err)
	}
	return env
}

func TestExtensionIngestRealLocalHTTP(t *testing.T) {
	workspace := t.TempDir()
	userData := t.TempDir()
	st, err := store.Open(workspace)
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	now := store.NowISO()
	if err := st.InsertPlaybookProduct(store.PlaybookProductRow{
		ID: "p-ext", Name: "40cm 装饰球", Platform: "douyin", AllowedFormats: []string{}, BlockedFormats: []string{},
		FactRevision: 1, CreatedAt: now, UpdatedAt: now,
	}); err != nil {
		t.Fatal(err)
	}
	srv := &Server{Store: st, Secrets: store.NewSecrets(userData), UserDataDir: userData, Version: "test"}
	ts := httptest.NewServer(srv.Handler())
	defer ts.Close()

	// Real HTTP call mirroring the Chrome extension background POST.
	payload := map[string]any{
		"sourceType": "radar_drop", "platform": "douyin", "productId": "p-ext",
		"url": "https://www.douyin.com/video/880011", "title": "扩展投递跨类目片",
		"externalId": "ext-880011", "transcript": "松手立球实测", "comments": []string{"会不会倒"},
	}
	env := postCall(t, ts.URL, "extension.ingestNetworkPayload", payload)
	data := mustData(t, env)
	if data["deduped"] != false {
		t.Fatalf("first ingest should insert: %+v", data)
	}
	ref := data["reference"].(map[string]any)
	refID := ref["id"].(string)
	if ref["tier"] != "cross_category" || ref["externalId"] != "ext-880011" {
		t.Fatalf("unexpected ingested reference: %+v", ref)
	}
	// Same external_id again over real HTTP -> idempotent dedupe.
	env2 := postCall(t, ts.URL, "extension.ingestNetworkPayload", payload)
	data2 := mustData(t, env2)
	if data2["deduped"] != true || data2["reference"].(map[string]any)["id"] != refID {
		t.Fatalf("second HTTP ingest should dedupe: %+v", data2)
	}
	// Comments / account works over real HTTP land in SQLite and stay idempotent.
	env3 := postCall(t, ts.URL, "extension.ingestNetworkPayload", map[string]any{
		"sourceType": "comments", "platform": "douyin", "productId": "p-ext", "externalId": "ext-880011",
		"url": "https://www.douyin.com/video/880011", "comments": []map[string]any{{"text": "气泵送不送"}},
	})
	if mustData(t, env3)["commentsStored"].(float64) != 1 {
		t.Fatalf("comment ingest failed: %+v", env3)
	}
	works := map[string]any{
		"sourceType": "account_works", "platform": "douyin", "productId": "p-ext", "accountHandle": "ext_bench",
		"works": []map[string]any{{"externalId": "w-1", "title": "玄关实测", "url": "https://www.douyin.com/video/w-1", "views": 120000}},
	}
	if mustData(t, postCall(t, ts.URL, "extension.ingestNetworkPayload", works))["worksStored"].(float64) != 1 {
		t.Fatal("account_works ingest failed")
	}
	dup := mustData(t, postCall(t, ts.URL, "extension.ingestNetworkPayload", works))
	if dup["worksStored"].(float64) != 0 || dup["worksDeduped"].(float64) != 1 {
		t.Fatalf("account_works repeat should dedupe: %+v", dup)
	}
	var refCount int
	if err := st.DB.QueryRow(`SELECT COUNT(*) FROM playbook_references WHERE external_id = 'ext-880011'`).Scan(&refCount); err != nil || refCount != 1 {
		t.Fatalf("SQLite should contain exactly one ref for external_id, got %d err=%v", refCount, err)
	}
}

func TestExtensionChannelWorksRealLocalHTTP(t *testing.T) {
	workspace := t.TempDir()
	userData := t.TempDir()
	st, err := store.Open(workspace)
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	srv := &Server{Store: st, Analytics: analytics.New(st), Secrets: store.NewSecrets(userData), UserDataDir: userData, Version: "test"}
	ts := httptest.NewServer(srv.Handler())
	defer ts.Close()

	payload := map[string]any{
		"sourceType": "channel_works", "platform": "douyin", "accountHandle": "my_account",
		"accountName": "我的抖音号", "metrics": map[string]any{"followers": 8800},
		"works": []map[string]any{
			{
				"externalId": "cw-1", "title": "哈喽大家好，今天实测", "url": "https://www.douyin.com/video/cw-1",
				"views": 120000, "likes": 3000, "comments": 120, "collects": 400, "shares": 30,
				"publishedAt": "2026-01-02T03:04:05.000Z",
				"coverUrl":    "https://p3.douyinpic.com/cover/cw-1.jpeg", "durationSec": 45,
			},
		},
	}
	data := mustData(t, postCall(t, ts.URL, "extension.ingestNetworkPayload", payload))
	if data["worksStored"].(float64) != 1 || data["createdChannel"] != true {
		t.Fatalf("first channel_works ingest should create channel and store 1 work: %+v", data)
	}
	channel := data["channel"].(map[string]any)
	channelID := channel["id"].(string)
	if channel["handleName"] != "我的抖音号" || channel["followers"].(float64) != 8800 {
		t.Fatalf("channel account not populated: %+v", channel)
	}
	var extraJSON string
	var workCount int
	if err := st.DB.QueryRow(`SELECT COUNT(*) FROM channel_works WHERE channel_account_id = ?`, channelID).Scan(&workCount); err != nil || workCount != 1 {
		t.Fatalf("expected 1 channel work, got %d err=%v", workCount, err)
	}
	if err := st.DB.QueryRow(`SELECT extra_json FROM channel_works WHERE channel_account_id = ?`, channelID).Scan(&extraJSON); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(extraJSON, "coverUrl") || !strings.Contains(extraJSON, "cw-1.jpeg") || !strings.Contains(extraJSON, "durationSec") {
		t.Fatalf("cover/duration must persist in extra_json: %s", extraJSON)
	}
	// Re-ingest the same batch over real HTTP: idempotent upsert, no duplicate rows,
	// and the same channel account is reused (not recreated).
	data2 := mustData(t, postCall(t, ts.URL, "extension.ingestNetworkPayload", payload))
	if data2["createdChannel"] != false || data2["channel"].(map[string]any)["id"] != channelID {
		t.Fatalf("repeat ingest must reuse channel: %+v", data2)
	}
	if err := st.DB.QueryRow(`SELECT COUNT(*) FROM channel_works WHERE channel_account_id = ?`, channelID).Scan(&workCount); err != nil || workCount != 1 {
		t.Fatalf("repeat ingest must not duplicate works, got %d err=%v", workCount, err)
	}
	works, err := srv.Analytics.ListChannelWorks(channelID, 100)
	if err != nil || len(works) != 1 {
		t.Fatalf("ListChannelWorks should return the stored work: %v %+v", err, works)
	}
	if cover, _ := works[0].Extra["coverUrl"].(string); !strings.Contains(cover, "cw-1.jpeg") {
		t.Fatalf("cover must survive into the work DTO: %+v", works[0].Extra)
	}
}
