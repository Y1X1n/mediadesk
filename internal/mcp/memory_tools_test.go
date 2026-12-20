package mcp

import (
	"net/http"
	"strings"
	"testing"

	"mediadesk-go/internal/store"
)

func newMemoryFixture(t *testing.T) (http.Handler, string, *store.Store) {
	t.Helper()
	workspace := t.TempDir()
	userData := t.TempDir()
	st, err := store.Open(workspace)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st.Close() })
	secrets := store.NewSecrets(userData)
	const token = "test-token-memory-123"
	if err := secrets.Set("mcp-token", map[string]any{"type": "api_key", "key": token}); err != nil {
		t.Fatal(err)
	}
	now := store.NowISO()
	if _, err := st.DB.Exec(`INSERT INTO tracked_creators(id,platform,uid,name,bio,followers,category,starred,created_at,updated_at)
		VALUES('c1','douyin','u1','测试达人','简介',12000,'美食',1,?,?)`, now, now); err != nil {
		t.Fatal(err)
	}
	if _, err := st.DB.Exec(`INSERT INTO creator_works(id,creator_id,platform_item_id,title,url,published_at,views,likes,transcript,breakdown_json,source_id,field_provenance,missing_fields,created_at,updated_at)
		VALUES('w1','c1','item-1','红烧肉教程','https://example.invalid/w1','2026-12-01',5000,300,'口播文案','{"hook":"开场"}','extension','{"likes":"extension"}','["shares"]',?,?)`, now, now); err != nil {
		t.Fatal(err)
	}
	// A second work with unknown metrics (NULL) to prove null-not-zero.
	if _, err := st.DB.Exec(`INSERT INTO creator_works(id,creator_id,platform_item_id,title,source_id,field_provenance,missing_fields,created_at,updated_at)
		VALUES('w2','c1','item-2','未知指标作品','import','{}','["views","likes"]',?,?)`, now, now); err != nil {
		t.Fatal(err)
	}
	mgr := NewManager(st, secrets)
	return mgr.handler(), token, st
}

func TestMCPMemoryToolsListAndSearch(t *testing.T) {
	handler, token, _ := newMemoryFixture(t)

	resp := rpcCall(t, handler, token, "tools/list", map[string]any{})
	result, _ := resp["result"].(map[string]any)
	tools, _ := result["tools"].([]any)
	names := map[string]bool{}
	for _, raw := range tools {
		if m, ok := raw.(map[string]any); ok {
			names[m["name"].(string)] = true
		}
	}
	for _, want := range []string{"list_creators", "search_works", "get_work", "list_sources", "create_job", "get_job", "cancel_job"} {
		if !names[want] {
			t.Fatalf("memory tool %s missing from tools/list", want)
		}
	}

	text, isErr, _ := toolCallText(t, handler, token, "list_creators", map[string]any{"keyword": "测试"})
	if isErr {
		t.Fatalf("list_creators: %s", text)
	}

	text, isErr, parsed := toolCallText(t, handler, token, "search_works", map[string]any{"keyword": "红烧肉"})
	if isErr {
		t.Fatalf("search_works: %s", text)
	}
	_ = parsed
	// search_works returns an array; decode via raw text check for provenance.
	if !strings.Contains(text, "fieldProvenance") || !strings.Contains(text, "missingFields") {
		t.Fatalf("search_works must carry provenance/missing fields: %s", text)
	}
}

func TestMCPGetWorkKeepsUnknownMetricsNull(t *testing.T) {
	handler, token, _ := newMemoryFixture(t)
	text, isErr, parsed := toolCallText(t, handler, token, "get_work", map[string]any{"workId": "w2"})
	if isErr {
		t.Fatalf("get_work: %s", text)
	}
	if parsed["views"] != nil || parsed["likes"] != nil {
		t.Fatalf("unknown metrics must be null, not 0: %v", parsed)
	}
	if parsed["transcript"] != nil {
		t.Fatalf("absent transcript should be null: %v", parsed["transcript"])
	}
	// Known work returns its transcript and breakdown.
	_, isErr, parsed = toolCallText(t, handler, token, "get_work", map[string]any{"workId": "w1"})
	if isErr {
		t.Fatalf("get_work w1 error")
	}
	if parsed["transcript"] != "口播文案" {
		t.Fatalf("transcript lost: %v", parsed["transcript"])
	}
	if parsed["likes"] == nil {
		t.Fatalf("known likes should be present")
	}
}

func TestMCPJobLifecycleOverMCP(t *testing.T) {
	handler, token, _ := newMemoryFixture(t)
	text, isErr, parsed := toolCallText(t, handler, token, "create_job", map[string]any{
		"type": "record_snapshot", "sourceId": "extension", "idempotencyKey": "mcp-key-1",
		"payload": map[string]any{"channelId": "ch1"},
		"items":   []map[string]any{{"workId": "w1", "title": "红烧肉教程"}},
	})
	if isErr {
		t.Fatalf("create_job: %s", text)
	}
	job, _ := parsed["job"].(map[string]any)
	jobID, _ := job["id"].(string)
	if jobID == "" {
		t.Fatalf("no job id: %v", parsed)
	}
	// Idempotent resubmit returns the same job and duplicate=true.
	_, isErr, parsed = toolCallText(t, handler, token, "create_job", map[string]any{
		"type": "record_snapshot", "idempotencyKey": "mcp-key-1",
	})
	if isErr {
		t.Fatalf("resubmit error")
	}
	if dup, _ := parsed["duplicate"].(bool); !dup {
		t.Fatalf("resubmit should be duplicate: %v", parsed)
	}
	// get_job returns items.
	_, isErr, parsed = toolCallText(t, handler, token, "get_job", map[string]any{"jobId": jobID})
	if isErr {
		t.Fatalf("get_job error")
	}
	items, _ := parsed["items"].([]any)
	if len(items) != 1 {
		t.Fatalf("expected 1 item: %v", parsed)
	}
	// cancel_job moves state to cancelled.
	_, isErr, parsed = toolCallText(t, handler, token, "cancel_job", map[string]any{"jobId": jobID})
	if isErr {
		t.Fatalf("cancel_job error")
	}
	if parsed["state"] != store.JobCancelled {
		t.Fatalf("cancel state: %v", parsed)
	}
}

func TestMCPListSourcesNoFakeSuccess(t *testing.T) {
	handler, token, st := newMemoryFixture(t)
	// Register built-in sources so the registry is populated.
	if _, err := st.DB.Exec(`INSERT INTO sources(id,platform,provider,capabilities_json,auth_status,health_json,created_at,updated_at)
		VALUES('official','douyin','douyin-open','{}','unauthorized','{"ok":false}',?,?)`, store.NowISO(), store.NowISO()); err != nil {
		t.Fatal(err)
	}
	text, isErr, _ := toolCallText(t, handler, token, "list_sources", map[string]any{})
	if isErr {
		t.Fatalf("list_sources: %s", text)
	}
	if !strings.Contains(text, "official") {
		t.Fatalf("list_sources missing official: %s", text)
	}
}
