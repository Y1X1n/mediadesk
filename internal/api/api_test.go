package api

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"testing"

	"mediadesk-go/internal/store"
)

type envelope struct {
	OK    bool            `json:"ok"`
	Data  json.RawMessage `json:"data"`
	Error *apiError       `json:"error"`
}

func call(t *testing.T, handler http.Handler, method string, args ...any) envelope {
	t.Helper()
	rawArgs := make([]json.RawMessage, 0, len(args))
	for _, a := range args {
		data, _ := json.Marshal(a)
		rawArgs = append(rawArgs, data)
	}
	body, _ := json.Marshal(map[string]any{"method": method, "args": rawArgs})
	req := httptest.NewRequest(http.MethodPost, "/api/call", bytes.NewReader(body))
	req.Header.Set("content-type", "application/json")
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	var env envelope
	if err := json.Unmarshal(rec.Body.Bytes(), &env); err != nil {
		t.Fatalf("method %s: bad response %q: %v", method, rec.Body.String(), err)
	}
	return env
}

func TestSpikePagesApiFlow(t *testing.T) {
	workspace := t.TempDir()
	userData := t.TempDir()
	st, err := store.Open(workspace)
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	srv := &Server{
		Store:       st,
		Secrets:     store.NewSecrets(userData),
		UserDataDir: userData,
		Version:     "test",
	}
	handler := srv.Handler()

	// settings.info + catalog
	env := call(t, handler, "settings.info")
	if !env.OK {
		t.Fatalf("settings.info: %+v", env.Error)
	}
	env = call(t, handler, "settings.feishuInfo")
	if !env.OK {
		t.Fatalf("feishuInfo: %+v", env.Error)
	}
	env = call(t, handler, "settings.saveFeishu", map[string]any{"webhook": "http://evil.example.com/x"})
	if env.OK {
		t.Fatal("non-feishu webhook must be rejected")
	}
	env = call(t, handler, "settings.saveFeishu", map[string]any{"webhook": "https://open.feishu.cn/open-apis/bot/v2/hook/abc"})
	if !env.OK {
		t.Fatalf("saveFeishu valid: %+v", env.Error)
	}

	// accounts CRUD round-trip through the real DB
	env = call(t, handler, "accounts.create", map[string]any{"name": "测试账号", "mode": "general"})
	if !env.OK {
		t.Fatalf("accounts.create: %+v", env.Error)
	}
	var account map[string]any
	_ = json.Unmarshal(env.Data, &account)
	accountID, _ := account["id"].(string)
	if accountID == "" || account["slug"] == nil {
		t.Fatalf("account missing id/slug: %s", string(env.Data))
	}
	env = call(t, handler, "accounts.list")
	var accounts []map[string]any
	_ = json.Unmarshal(env.Data, &accounts)
	if len(accounts) != 1 {
		t.Fatalf("accounts.list len = %d", len(accounts))
	}

	// analytics: channel upsert + snapshot + overview
	env = call(t, handler, "analytics.upsertChannel", map[string]any{
		"platform": "douyin", "handleName": "测试抖音号", "authMode": "portal_manual",
	})
	if !env.OK {
		t.Fatalf("upsertChannel: %+v", env.Error)
	}
	var channel map[string]any
	_ = json.Unmarshal(env.Data, &channel)
	channelID, _ := channel["id"].(string)
	env = call(t, handler, "analytics.recordSnapshot", map[string]any{
		"channelAccountId": channelID, "followers": 100, "plays": 5000,
	})
	if !env.OK {
		t.Fatalf("recordSnapshot: %+v", env.Error)
	}
	env = call(t, handler, "analytics.overview", "followers", 7)
	if !env.OK {
		t.Fatalf("overview: %+v", env.Error)
	}
	var overview map[string]any
	_ = json.Unmarshal(env.Data, &overview)
	if overview["totalFollowers"] == nil {
		t.Fatalf("overview totalFollowers missing: %s", string(env.Data))
	}
	env = call(t, handler, "analytics.listChannels")
	var channels []map[string]any
	_ = json.Unmarshal(env.Data, &channels)
	if len(channels) != 1 {
		t.Fatalf("listChannels len=%d", len(channels))
	}

	// unsupported methods are explicit, never fake success
	env = call(t, handler, "copilot.send", map[string]any{})
	if env.OK || env.Error == nil || env.Error.Code != "ERR_UNSUPPORTED" {
		t.Fatalf("unsupported method must return ERR_UNSUPPORTED, got %+v", env)
	}
}

func TestDbPathInsideWorkspace(t *testing.T) {
	workspace := t.TempDir()
	st, err := store.Open(workspace)
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	want := filepath.Join(workspace, "mediadesk.db")
	if st.DBPath != want {
		t.Fatalf("db path = %s want %s", st.DBPath, want)
	}
}
