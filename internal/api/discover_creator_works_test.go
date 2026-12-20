package api

import (
	"testing"

	"mediadesk-go/internal/store"
)

func TestDiscoverCreatorWorks(t *testing.T) {
	st, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	srv := &Server{Store: st, Version: "test"}
	handler := srv.Handler()
	now := store.NowISO()
	if _, err := st.DB.Exec(`INSERT INTO tracked_creators(id,platform,uid,name,created_at,updated_at)
		VALUES('c1','douyin','u1','早市达人',?,?)`, now, now); err != nil {
		t.Fatal(err)
	}
	if _, err := st.DB.Exec(`INSERT INTO creator_works(id,creator_id,title,published_at,views,likes,transcript,created_at,updated_at)
		VALUES('w1','c1','早市镜头 01','2026-12-10',420,12,'口播稿',?,?)`, now, now); err != nil {
		t.Fatal(err)
	}
	if _, err := st.DB.Exec(`INSERT INTO creator_works(id,creator_id,title,published_at,created_at,updated_at)
		VALUES('w2','c1','早市镜头 02','2026-12-11',?,?)`, now, now); err != nil {
		t.Fatal(err)
	}

	res := call(t, handler, "discover.creatorWorks", map[string]any{})
	if !res.OK {
		t.Fatalf("discover.creatorWorks failed: %+v", res.Error)
	}
	var list []map[string]any
	if err := jsonUnmarshal(res.Data, &list); err != nil {
		t.Fatal(err)
	}
	if len(list) != 2 {
		t.Fatalf("expected 2 works, got %d", len(list))
	}
	// Newest published_at first.
	if list[0]["id"] != "w2" || list[1]["id"] != "w1" {
		t.Fatalf("order wrong: %v %v", list[0]["id"], list[1]["id"])
	}
	if list[0]["creatorName"] != "早市达人" || list[0]["platform"] != "douyin" {
		t.Fatalf("creator fields wrong: %+v", list[0])
	}
	// Missing metrics stay null, never 0.
	if list[0]["views"] != nil || list[0]["likes"] != nil {
		t.Fatalf("unknown metrics must stay null: %+v", list[0])
	}
	if list[1]["views"] != float64(420) || list[1]["hasTranscript"] != true {
		t.Fatalf("known metrics/transcript lost: %+v", list[1])
	}

	filtered := call(t, handler, "discover.creatorWorks", map[string]any{"keyword": "镜头 02"})
	var rows []map[string]any
	if err := jsonUnmarshal(filtered.Data, &rows); err != nil {
		t.Fatal(err)
	}
	if len(rows) != 1 || rows[0]["id"] != "w2" {
		t.Fatalf("keyword filter wrong: %+v", rows)
	}
}
