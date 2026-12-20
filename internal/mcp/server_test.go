package mcp

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"

	"mediadesk-go/internal/store"
)

func rpcCall(t *testing.T, handler http.Handler, token, method string, params any) map[string]any {
	t.Helper()
	body, _ := json.Marshal(map[string]any{
		"jsonrpc": "2.0", "id": 1, "method": method, "params": params,
	})
	req := httptest.NewRequest(http.MethodPost, "/", bytes.NewReader(body))
	if token != "" {
		req.Header.Set("authorization", "Bearer "+token)
	}
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	var out map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
		t.Fatalf("bad rpc response %q: %v", rec.Body.String(), err)
	}
	return out
}

func TestMCPToolsFlow(t *testing.T) {
	workspace := t.TempDir()
	userData := t.TempDir()
	st, err := store.Open(workspace)
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	secrets := store.NewSecrets(userData)
	if err := secrets.Set("mcp-token", map[string]any{"type": "api_key", "key": "test-token-1234567890"}); err != nil {
		t.Fatal(err)
	}
	mgr := NewManager(st, secrets)
	handler := mgr.handler()

	// unauthorized without token
	body, _ := json.Marshal(map[string]any{"jsonrpc": "2.0", "id": 1, "method": "tools/list", "params": map[string]any{}})
	req := httptest.NewRequest(http.MethodPost, "/", bytes.NewReader(body))
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 without token, got %d", rec.Code)
	}

	// tools/list
	resp := rpcCall(t, handler, "test-token-1234567890", "tools/list", map[string]any{})
	result, _ := resp["result"].(map[string]any)
	tools, _ := result["tools"].([]any)
	if len(tools) < 8 {
		t.Fatalf("tools/list returned %d tools", len(tools))
	}
	foundDigest := false
	for _, raw := range tools {
		def := raw.(map[string]any)
		s := def["inputSchema"].(map[string]any)
		if fields, exists := s["required"]; exists {
			if _, ok := fields.([]any); !ok {
				t.Fatalf("invalid required in %v", def["name"])
			}
		}
		if def["name"] == "get_hotspot_digest" {
			foundDigest = true
		}
	}
	if !foundDigest {
		t.Fatal("missing get_hotspot_digest")
	}
	resp = rpcCall(t, handler, "test-token-1234567890", "tools/call", map[string]any{
		"name": "get_hotspot_digest", "arguments": map[string]any{"keyword": 42},
	})
	if resp["result"].(map[string]any)["isError"] != true {
		t.Fatalf("expected query validation: %v", resp)
	}

	// seed a project row + folder, then exercise tools
	projectID := "11111111-2222-3333-4444-555555555555"
	now := store.NowISO()
	if _, err := st.DB.Exec(
		`INSERT INTO projects (id, account_id, title, stage, goal, folder_rel_path, source_ref_id, source_angle_id, tags_json, script_updated_at, platform, origin_mode, copy_step, created_at, updated_at)
		 VALUES (?, NULL, 'MCP测试项目', 'idea', '', 'folder1', NULL, NULL, '[]', NULL, 'douyin', 'manual', 'input', ?, ?)`,
		projectID, now, now); err != nil {
		t.Fatal(err)
	}
	projDir := filepath.Join(workspace, "projects", "folder1")
	_ = os.MkdirAll(filepath.Join(projDir, "versions"), 0o755)
	_ = os.WriteFile(filepath.Join(projDir, "script.md"), []byte("初始稿"), 0o644)

	resp = rpcCall(t, handler, "test-token-1234567890", "tools/call", map[string]any{
		"name": "list_projects", "arguments": map[string]any{},
	})
	result, _ = resp["result"].(map[string]any)
	content, _ := result["content"].([]any)
	if len(content) == 0 {
		t.Fatalf("list_projects empty: %v", resp)
	}
	text, _ := content[0].(map[string]any)["text"].(string)
	if text == "" {
		t.Fatal("list_projects text empty")
	}

	resp = rpcCall(t, handler, "test-token-1234567890", "tools/call", map[string]any{
		"name": "save_draft_version",
		"arguments": map[string]any{
			"projectId": projectID, "content": "MCP 草稿内容", "label": "MCP保存",
		},
	})
	result, _ = resp["result"].(map[string]any)
	if result["isError"] == true {
		t.Fatalf("save_draft_version failed: %v", result)
	}
	entries, _ := os.ReadDir(filepath.Join(projDir, "versions"))
	if len(entries) == 0 {
		t.Fatal("version file not written by MCP tool")
	}
}
