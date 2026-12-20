package api

import (
	"testing"

	"mediadesk-go/internal/store"
)

func TestSystemOverviewTilesPlatformsAndActivity(t *testing.T) {
	st, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	srv := &Server{Store: st, Version: "test-version"}
	handler := srv.Handler()
	now := store.NowISO()
	if _, err := st.DB.Exec(`INSERT INTO channel_accounts(id, platform, handle_name, created_at, updated_at)
		VALUES('ch1','douyin','我的抖音号',?,?)`, now, now); err != nil {
		t.Fatal(err)
	}
	if _, err := st.DB.Exec(`INSERT INTO jobs(id, source_id, type, state, total, done, created_at, updated_at)
		VALUES('j1','extension','record_snapshot','done',2,2,?,?)`, now, now); err != nil {
		t.Fatal(err)
	}

	res := call(t, handler, "system.overview", nil)
	if !res.OK {
		t.Fatalf("system.overview failed: %+v", res.Error)
	}
	data := mustData(t, res)
	service := data["service"].(map[string]any)
	if service["version"] != "test-version" || service["workspaceRoot"] == "" {
		t.Fatalf("service tile wrong: %+v", service)
	}
	platforms, _ := data["platforms"].([]any)
	if len(platforms) != 8 {
		t.Fatalf("expected 8 platforms, got %d", len(platforms))
	}
	var douyin map[string]any
	for _, raw := range platforms {
		p := raw.(map[string]any)
		if p["id"] == "douyin" {
			douyin = p
		}
	}
	if douyin == nil || douyin["name"] != "抖音" || douyin["disabled"] != false {
		t.Fatalf("douyin platform row wrong: %+v", douyin)
	}
	chans, _ := douyin["channels"].([]any)
	if len(chans) != 1 || chans[0].(map[string]any)["handleName"] != "我的抖音号" {
		t.Fatalf("platform channels wrong: %+v", chans)
	}
	if chans[0].(map[string]any)["platformUid"] != nil {
		t.Fatalf("null platformUid must stay null: %+v", chans[0])
	}
	sched := data["schedules"].(map[string]any)["collect"].(map[string]any)
	if sched["mode"] != "off" {
		t.Fatalf("auto collection must be off by default: %+v", sched)
	}
	jobs := data["jobs"].(map[string]any)
	if jobs["done"] != float64(1) || len(jobs["recent"].([]any)) != 1 {
		t.Fatalf("jobs summary wrong: %+v", jobs)
	}
	activity, _ := data["activity"].([]any)
	if len(activity) != 1 || activity[0].(map[string]any)["kind"] != "job" {
		t.Fatalf("activity feed wrong: %+v", activity)
	}
}

func TestSystemPlatformToggleAndSchedules(t *testing.T) {
	st, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	srv := &Server{Store: st, Version: "test"}
	handler := srv.Handler()

	res := call(t, handler, "system.setPlatform", map[string]any{"platform": "tiktok", "disabled": true})
	if !res.OK {
		t.Fatalf("setPlatform failed: %+v", res.Error)
	}
	ov := mustData(t, call(t, handler, "system.overview", nil))
	disabled, _ := ov["disabledPlatforms"].([]any)
	if len(disabled) != 1 || disabled[0] != "tiktok" {
		t.Fatalf("disabledPlatforms wrong: %+v", disabled)
	}
	for _, raw := range ov["platforms"].([]any) {
		p := raw.(map[string]any)
		if p["id"] == "tiktok" && p["disabled"] != true {
			t.Fatalf("tiktok should be disabled: %+v", p)
		}
	}
	if bad := call(t, handler, "system.setPlatform", map[string]any{"platform": "nope", "disabled": true}); bad.OK {
		t.Fatalf("unknown platform must be rejected")
	}

	daily := call(t, handler, "system.saveSchedules", map[string]any{
		"collect": map[string]any{"mode": "daily", "times": []any{"18:30", "09:00"}},
	})
	if !daily.OK {
		t.Fatalf("save daily schedule failed: %+v", daily.Error)
	}
	got := mustData(t, daily)["collect"].(map[string]any)
	times, _ := got["times"].([]any)
	if got["mode"] != "daily" || len(times) != 2 || times[0] != "09:00" || times[1] != "18:30" {
		t.Fatalf("daily schedule not normalised: %+v", got)
	}
	if bad := call(t, handler, "system.saveSchedules", map[string]any{
		"collect": map[string]any{"mode": "daily", "times": []any{"25:00"}},
	}); bad.OK {
		t.Fatalf("invalid clock time must be rejected")
	}
	if bad := call(t, handler, "system.saveSchedules", map[string]any{
		"collect": map[string]any{"mode": "interval", "minutes": 0},
	}); bad.OK {
		t.Fatalf("minutes 0 must be rejected")
	}
	if bad := call(t, handler, "system.saveSchedules", map[string]any{
		"collect": map[string]any{"mode": "weird"},
	}); bad.OK {
		t.Fatalf("unknown mode must be rejected")
	}
	interval := call(t, handler, "system.saveSchedules", map[string]any{
		"collect": map[string]any{"mode": "interval", "minutes": 15},
	})
	if !interval.OK || mustData(t, interval)["collect"].(map[string]any)["minutes"] != float64(15) {
		t.Fatalf("interval schedule save failed: %+v", interval)
	}
	ov2 := mustData(t, call(t, handler, "system.overview", nil))
	collect := ov2["schedules"].(map[string]any)["collect"].(map[string]any)
	if collect["mode"] != "interval" || collect["minutes"] != float64(15) {
		t.Fatalf("saved schedule not visible in overview: %+v", collect)
	}
}

func TestSystemDoctorRequiresCollector(t *testing.T) {
	st, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	srv := &Server{Store: st, Version: "test"}
	res := call(t, srv.Handler(), "system.doctor", map[string]any{"platform": "douyin"})
	if res.OK {
		t.Fatalf("doctor without collector must fail")
	}
}
