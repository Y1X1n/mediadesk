package api

import (
	"encoding/json"
	"slices"
	"testing"

	"mediadesk-go/internal/collectors"
	"mediadesk-go/internal/store"
)

func TestCreatorPlatformCapabilitiesKeepHistoryAndSeparateImport(t *testing.T) {
	st, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	srv := &Server{Store: st, Collector: &collectors.Service{}}
	h := srv.Handler()
	options := call(t, h, "creators.capabilities")
	var platforms []string
	if !options.OK || json.Unmarshal(options.Data, &platforms) != nil ||
		!slices.Equal(platforms, []string{"douyin", "channels", "tiktok", "x"}) {
		t.Fatalf("wrong new creator platforms: %s (%+v)", options.Data, options.Error)
	}
	create := func(platform, profileURL string) envelope {
		return call(t, h, "creators.addManual", map[string]any{"name": "fixture-" + platform, "platform": platform, "profileUrl": profileURL})
	}
	access := func(id string) string {
		detail := mustData(t, call(t, h, "creators.detail", id))
		return detail["workAccess"].(string)
	}
	for _, platform := range platforms[1:] {
		id := mustData(t, create(platform, ""))["id"].(string)
		if access(id) != "import" {
			t.Fatalf("%s implied sync availability", platform)
		}
		result := call(t, h, "creators.syncWorks", id)
		if result.OK || result.Error.Code != "ERR_UNSUPPORTED" {
			t.Fatalf("%s sync was not rejected", platform)
		}
		work := map[string]any{"id": id, "text": "标题,作品 ID\n合成作品,01"}
		if mustData(t, call(t, h, "creators.importWorksCsv", work))["inserted"] != float64(1) {
			t.Fatalf("%s CSV import was disabled", platform)
		}
		if creator, err := srv.getCreator(id); err != nil || creator.LastSyncedAt != nil {
			t.Fatalf("%s CSV was marked synced", platform)
		}
	}
	blank := mustData(t, create("douyin", ""))["id"].(string)
	if access(blank) != "needs-profile" || call(t, h, "creators.syncWorks", blank).OK {
		t.Fatal("creator with no profile could start collecting")
	}
	ready := mustData(t, create("douyin", "https://www.douyin.com/user/sample-profile"))["id"].(string)
	if access(ready) != "sync" {
		t.Fatal("explicit Douyin profile lost its sync path")
	}
	mustData(t, call(t, h, "creators.setHidden", map[string]any{"id": ready, "hidden": true}))
	if access(ready) != "hidden" || call(t, h, "creators.syncWorks", ready).OK {
		t.Fatal("hidden creator could start collecting")
	}
	if _, err := st.DB.Exec(`INSERT INTO tracked_creators (id,platform,name,profile_url,created_at,updated_at)
		VALUES ('legacy','youtube','合成旧账号','https://www.youtube.com/@fixture',?,?)`, store.NowISO(), store.NowISO()); err != nil {
		t.Fatal(err)
	}
	if _, err := st.DB.Exec(`INSERT INTO creator_works (id,creator_id,title,created_at,updated_at)
		VALUES ('old-work','legacy','合成历史作品',?,?)`, store.NowISO(), store.NowISO()); err != nil {
		t.Fatal(err)
	}
	if r := create("youtube", ""); r.OK || r.Error.Code != "ERR_UNSUPPORTED" {
		t.Fatal("out-of-scope platform could create an account")
	}
	if r := call(t, h, "creators.addFromUrl", "https://www.youtube.com/@fixture"); r.OK || r.Error.Code != "ERR_UNSUPPORTED" {
		t.Fatal("legacy resolver request did not stop before touching provider")
	}
	if r := call(t, h, "creators.syncWorks", "legacy"); r.OK || r.Error.Code != "ERR_UNSUPPORTED" {
		t.Fatal("out-of-scope account can start a new sync")
	}
	if call(t, h, "creators.importWorksCsv", map[string]any{"id": "legacy", "text": "标题\n不应新增"}).OK {
		t.Fatal("out-of-scope account can import fresh works")
	}
	detail := mustData(t, call(t, h, "creators.detail", "legacy"))
	if detail["workAccess"] != "history" || detail["works"].([]any)[0].(map[string]any)["title"] != "合成历史作品" {
		t.Fatal("historical work became unavailable")
	}
}
