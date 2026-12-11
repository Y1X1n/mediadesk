package api

import (
	"encoding/json"
	"testing"

	"mediadesk-go/internal/collectors"
	"mediadesk-go/internal/store"
)

// The renderer calls portal.collect(id, benchmark, action) with bare args;
// the handler must accept that form as well as the object form.
func TestPortalCollectBareArgs(t *testing.T) {
	workspace := t.TempDir()
	userData := t.TempDir()
	st, err := store.Open(workspace)
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	now := store.NowISO()
	if _, err := st.DB.Exec(
		`INSERT INTO channel_accounts (id, platform, handle_name, created_at, updated_at)
		 VALUES ('ch-bare-1', 'douyin', '裸参数测试号', ?, ?)`, now, now); err != nil {
		t.Fatal(err)
	}
	srv := &Server{
		Store: st, Secrets: store.NewSecrets(userData), UserDataDir: userData, Version: "test",
		Collector: collectors.NewService(st, store.NewSecrets(userData), userData),
	}
	handler := srv.Handler()

	// bare-arg form (frontend CollectionDialog shape)
	env := call(t, handler, "portal.collect", "ch-bare-1", false, "latest")
	if !env.OK {
		t.Fatalf("bare latest: %+v", env.Error)
	}
	var payload struct {
		Rows []any `json:"rows"`
	}
	if err := json.Unmarshal(env.Data, &payload); err != nil {
		t.Fatal(err)
	}
	if len(payload.Rows) != 0 {
		t.Fatalf("rows=%v", payload.Rows)
	}
	// object form still works
	env = call(t, handler, "portal.collect", map[string]any{
		"id": "ch-bare-1", "benchmark": false, "action": "latest",
	})
	if !env.OK {
		t.Fatalf("object latest: %+v", env.Error)
	}
	// unknown id in bare form still reports not-found (parsing reaches resolution)
	env = call(t, handler, "portal.collect", "no-such-channel", false, "latest")
	if env.OK {
		t.Fatal("unknown channel must fail")
	}
}
