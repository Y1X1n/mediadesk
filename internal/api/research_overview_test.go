package api

import (
	"testing"

	"mediadesk-go/internal/store"
)

func TestResearchOverviewAggregatesCoreLoop(t *testing.T) {
	st, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	srv := &Server{Store: st, Version: "test"}
	handler := srv.Handler()
	now := store.NowISO()

	if _, err := st.DB.Exec(`INSERT INTO tracked_creators(id,platform,uid,name,followers,starred,category,created_at,updated_at)
		VALUES('c1','douyin','u1','星标达人',50000,1,'美食',?,?)`, now, now); err != nil {
		t.Fatal(err)
	}
	if _, err := st.DB.Exec(`INSERT INTO tracked_creators(id,platform,uid,name,category,created_at,updated_at)
		VALUES('c2','douyin','u2','普通达人','美食',?,?)`, now, now); err != nil {
		t.Fatal(err)
	}
	if _, err := st.DB.Exec(`INSERT INTO creator_works(id,creator_id,platform_item_id,title,views,likes,source_id,created_at,updated_at)
		VALUES('w1','c1','i1','高播放作品',90000,1200,'extension',?,?)`, now, now); err != nil {
		t.Fatal(err)
	}
	if _, err := st.DB.Exec(`INSERT INTO creator_works(id,creator_id,platform_item_id,title,source_id,created_at,updated_at)
		VALUES('w2','c2','i2','无指标作品','import',?,?)`, now, now); err != nil {
		t.Fatal(err)
	}
	// One analyzed reference, one pending active reference, one archived that must not count.
	if _, err := st.DB.Exec(`INSERT INTO references_items(id,source,title,status,observed_at,deconstruct_json,created_at,updated_at)
		VALUES('r1','manual','已拆解', 'active',?,'{"summary":"x"}',?,?)`, now, now, now); err != nil {
		t.Fatal(err)
	}
	if _, err := st.DB.Exec(`INSERT INTO references_items(id,source,title,status,observed_at,created_at,updated_at)
		VALUES('r2','manual','待拆解','active',?,?,?)`, now, now, now); err != nil {
		t.Fatal(err)
	}
	if _, err := st.DB.Exec(`INSERT INTO references_items(id,source,title,status,observed_at,created_at,updated_at)
		VALUES('r3','manual','已归档','archive',?,?,?)`, now, now, now); err != nil {
		t.Fatal(err)
	}
	if _, err := st.DB.Exec(`INSERT INTO jobs(id,source_id,type,state,total,done,created_at,updated_at)
		VALUES('j1','extension','record_snapshot','done',2,2,?,?)`, now, now); err != nil {
		t.Fatal(err)
	}
	if _, err := st.DB.Exec(`INSERT INTO jobs(id,source_id,type,state,error_text,created_at,updated_at)
		VALUES('j2','extension','record_snapshot','failed','boom',?,?)`, now, now); err != nil {
		t.Fatal(err)
	}

	res := call(t, handler, "analytics.researchOverview", nil)
	if !res.OK {
		t.Fatalf("researchOverview failed: %+v", res.Error)
	}
	payload := mustData(t, res)
	counts, ok := payload["counts"].(map[string]any)
	if !ok {
		t.Fatalf("counts missing: %+v", payload)
	}
	if counts["creators"] != float64(2) || counts["creatorWorks"] != float64(2) {
		t.Fatalf("creator/works counts wrong: %+v", counts)
	}
	if counts["references"] != float64(2) || counts["analyzed"] != float64(1) || counts["pending"] != float64(1) {
		t.Fatalf("reference counts wrong: %+v", counts)
	}
	if counts["jobsDone"] != float64(1) || counts["jobsFailed"] != float64(1) || counts["jobsRunning"] != float64(0) {
		t.Fatalf("job counts wrong: %+v", counts)
	}
	keyCreators, _ := payload["keyCreators"].([]any)
	if len(keyCreators) == 0 {
		t.Fatalf("keyCreators missing")
	}
	first := keyCreators[0].(map[string]any)
	if first["id"] != "c1" || first["starred"] != true {
		t.Fatalf("starred creator should rank first: %+v", first)
	}
	topWorks, _ := payload["topWorks"].([]any)
	if len(topWorks) != 1 || topWorks[0].(map[string]any)["views"] != float64(90000) {
		t.Fatalf("topWorks should only include works with known views: %+v", topWorks)
	}
	pending, _ := payload["pendingMaterials"].([]any)
	if len(pending) != 1 || pending[0].(map[string]any)["id"] != "r2" {
		t.Fatalf("pendingMaterials should list only unanalyzed active refs: %+v", pending)
	}
	if pending[0].(map[string]any)["views"] != nil {
		t.Fatalf("unknown metric must stay null: %+v", pending[0])
	}
	cats, _ := payload["categories"].([]any)
	if len(cats) != 1 || cats[0].(map[string]any)["name"] != "美食" || cats[0].(map[string]any)["count"] != float64(2) {
		t.Fatalf("categories wrong: %+v", cats)
	}
}
