package api

import (
	"encoding/json"
	"mediadesk-go/internal/store"
	"net/http"
	"strings"
	"testing"
)

func personaHandler(t *testing.T) (http.Handler, *store.Store) {
	t.Helper()
	st, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st.Close() })
	return (&Server{Store: st}).Handler(), st
}

func TestPersonaSaveRetryAndFields(t *testing.T) {
	h, _ := personaHandler(t)
	key := newUUID()
	args := map[string]any{"clientRequestId": key, "name": "演示青禾", "mode": "creator", "learnedNotes": "笔记一\n笔记二", "catchphrases": []string{"等一下，先看土壤", "气温, 湿度"}, "tabooWords": []string{"保证，绝对"}}
	first := mustData(t, call(t, h, "accounts.create", args))
	retry := mustData(t, call(t, h, "accounts.create", args))
	if first["id"] != retry["id"] {
		t.Error("reply loss duplicated account")
	}
	args["name"] = "不应串到同一个账号"
	if call(t, h, "accounts.create", args).OK {
		t.Error("mismatched replay accepted")
	}
	var rows []Account
	r := call(t, h, "accounts.list")
	if !r.OK || json.Unmarshal(r.Data, &rows) != nil || len(rows) != 1 || strings.Join(rows[0].Catchphrases, "\n") != "等一下，先看土壤\n气温, 湿度" || rows[0].LearnedNotes != "笔记一\n笔记二" || rows[0].Name != "演示青禾" {
		t.Error("unexpected account fields or duplicates")
	}
}
func TestPersonaInvalidEditKeepsOriginal(t *testing.T) {
	h, _ := personaHandler(t)
	row := mustData(t, call(t, h, "accounts.create", map[string]any{"name": "演示星空", "tabooWords": []string{"不可拆，分"}}))
	for _, bad := range []map[string]any{{"name": "  "}, {"mode": "unknown"}, {"tabooWords": "bad"}, {"catchphrases": []any{33}}} {
		if call(t, h, "accounts.update", row["id"], bad).OK {
			t.Error("invalid input accepted")
		}
	}
	updated := mustData(t, call(t, h, "accounts.update", row["id"], map[string]any{"learnedNotes": "另一个页面刚刚写入的笔记"}))
	if updated["name"] != "演示星空" || updated["mode"] != "general" || len(updated["tabooWords"].([]any)) != 1 {
		t.Error("invalid patch changed valid data")
	}
	if call(t, h, "accounts.update", row["id"], map[string]any{"expectedUpdatedAt": "stale", "name": "旧草稿覆盖"}).OK {
		t.Error("stale write accepted")
	}
}

// A trigger makes destructive execution impossible even on an unpatched build.
func TestPersonaProtectsLinkedOwner(t *testing.T) {
	h, st := personaHandler(t)
	a := mustData(t, call(t, h, "accounts.create", map[string]any{"name": "演示关联项目"}))
	b := mustData(t, call(t, h, "accounts.create", map[string]any{"name": "演示关联渠道"}))
	p := mustData(t, call(t, h, "projects.create", map[string]any{"title": "演示选题", "accountId": a["id"]}))
	mustData(t, call(t, h, "analytics.upsertChannel", map[string]any{"handleName": "演示本地频道", "accountId": b["id"], "platform": "douyin"}))
	if _, err := st.DB.Exec(`CREATE TRIGGER persona_stop_all BEFORE DELETE ON accounts BEGIN SELECT RAISE(ABORT,'do not delete any linked owner'); END`); err != nil {
		t.Fatal(err)
	}
	for _, id := range []any{a["id"], b["id"]} {
		r := call(t, h, "accounts.delete", id)
		if r.OK || r.Error == nil || r.Error.Code != "ERR_ACCOUNT_IN_USE" {
			t.Errorf("ownership guard missing: %+v", r.Error)
		}
	}
	var owner string
	if err := st.DB.QueryRow("SELECT account_id FROM projects WHERE id=?", p["id"]).Scan(&owner); err != nil || owner != a["id"] {
		t.Error("project owner changed")
	}
}

func TestPersonaOnlyDeletesAnExistingIsolatedAccount(t *testing.T) {
	h, _ := personaHandler(t)
	id := mustData(t, call(t, h, "accounts.create", map[string]any{"name": "演示临时空账号"}))["id"]
	if result := mustData(t, call(t, h, "accounts.delete", id)); result["deleted"] != true {
		t.Error("isolated account was not deleted")
	}
	if call(t, h, "accounts.delete", id).OK {
		t.Error("missing account reported as deleted twice")
	}
}
