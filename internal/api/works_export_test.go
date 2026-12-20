package api

import (
	"testing"

	"mediadesk-go/internal/store"
)

func TestExportWorksJsonProvenanceHeaderAndNullMetrics(t *testing.T) {
	st, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	srv := &Server{Store: st, Version: "test"}
	handler := srv.Handler()
	now := store.NowISO()
	if _, err := st.DB.Exec(`INSERT INTO tracked_creators(id,platform,uid,name,created_at,updated_at)
		VALUES('c1','douyin','u1','达人',?,?)`, now, now); err != nil {
		t.Fatal(err)
	}
	if _, err := st.DB.Exec(`INSERT INTO creator_works(id,creator_id,platform_item_id,title,published_at,views,likes,transcript,source_id,collected_at,field_provenance,missing_fields,created_at,updated_at)
		VALUES('w1','c1','item-1','有指标作品','2026-12-01',1000,50,'文案','extension',?,'{"likes":"extension"}','["shares"]',?,?)`, now, now, now); err != nil {
		t.Fatal(err)
	}
	if _, err := st.DB.Exec(`INSERT INTO creator_works(id,creator_id,platform_item_id,title,source_id,field_provenance,missing_fields,created_at,updated_at)
		VALUES('w2','c1','item-2','无指标作品','import','{}','["views","likes"]',?,?)`, now, now); err != nil {
		t.Fatal(err)
	}

	res := call(t, handler, "analytics.exportWorksJson", map[string]any{"scope": "creator", "creatorId": "c1"})
	if !res.OK {
		t.Fatalf("export failed: %+v", res.Error)
	}
	var payload struct {
		Header map[string]any   `json:"header"`
		Works  []map[string]any `json:"works"`
	}
	if err := jsonUnmarshal(res.Data, &payload); err != nil {
		t.Fatal(err)
	}
	if payload.Header["schema"] != "mediadesk.works.export" {
		t.Fatalf("missing provenance header: %+v", payload.Header)
	}
	if payload.Header["metricBasis"] == nil || payload.Header["sampleScope"] == nil || payload.Header["exportedAt"] == nil {
		t.Fatalf("header lacks basis/scope/time: %+v", payload.Header)
	}
	if payload.Header["sampleSize"] != float64(2) {
		t.Fatalf("sampleSize wrong: %v", payload.Header["sampleSize"])
	}
	if len(payload.Works) != 2 {
		t.Fatalf("expected 2 works: %d", len(payload.Works))
	}
	byID := map[string]map[string]any{}
	for _, w := range payload.Works {
		byID[w["id"].(string)] = w
	}
	// Unknown metrics must be null, never 0.
	if byID["w2"]["views"] != nil || byID["w2"]["likes"] != nil {
		t.Fatalf("unknown metrics must be null: %+v", byID["w2"])
	}
	if byID["w1"]["views"] == nil || byID["w1"]["likes"] == nil {
		t.Fatalf("known metrics lost: %+v", byID["w1"])
	}
	if byID["w1"]["transcript"] != "文案" {
		t.Fatalf("transcript lost: %v", byID["w1"]["transcript"])
	}
	if byID["w1"]["sourceId"] != "extension" || byID["w1"]["collectedAt"] == nil {
		t.Fatalf("provenance source/time lost: %+v", byID["w1"])
	}
	if byID["w2"]["missingFields"] == nil {
		t.Fatalf("missingFields lost: %+v", byID["w2"])
	}
}
