package api

import (
	"testing"

	"mediadesk-go/internal/playbook"
)

func TestSopGetAndUpdatePersist(t *testing.T) {
	srv, handler, _ := newDouyinToolsTestServer(t)
	get := call(t, handler, "sop.get", nil)
	if !get.OK {
		t.Fatalf("sop.get: %+v", get.Error)
	}
	rules := playbook.DefaultProductRules()
	rules.Notes = "老板第一视角，禁念稿腔。"
	upd := call(t, handler, "sop.update", rules)
	if !upd.OK {
		t.Fatalf("sop.update: %+v", upd.Error)
	}
	var stored playbook.ProductRules
	if ok, _ := srv.Store.GetSetting("sop.rules", &stored); !ok || stored.Notes != rules.Notes {
		t.Fatalf("SOP not persisted: ok=%v notes=%q", ok, stored.Notes)
	}
	bad := playbook.DefaultProductRules()
	bad.MotherThresholds.WindowDays = 0
	rej := call(t, handler, "sop.update", bad)
	if rej.OK {
		t.Fatal("invalid SOP window accepted")
	}
}