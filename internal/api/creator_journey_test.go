package api

import (
	"encoding/json"
	"fmt"
	"net/url"
	"testing"
	"time"

	"mediadesk-go/internal/store"
)

func TestCreatorCSVTransactionAndScope(t *testing.T) {
	st, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	srv := &Server{Store: st, Version: "test"}
	handler := srv.Handler()
	create := func(name string) string {
		data := mustData(t, call(t, handler, "creators.addManual", map[string]any{"name": name, "platform": "douyin", "profileUrl": "https://synthetic.invalid/" + name, "followers": 22, "createOnly": true}))
		return data["id"].(string)
	}
	a, b := create("sample-a"), create("sample-b")
	if call(t, handler, "creators.addManual", map[string]any{"name": "overwrite", "platform": "douyin", "profileUrl": "https://synthetic.invalid/sample-a", "createOnly": true}).OK {
		t.Fatal("same profile overwritten")
	}
	source := "标题,作品 ID,链接,发布时间,点赞,评论\n同题,,,2020-01-02,18,1\n同题,,,2020-01-02,18,1\n同题,,,2020-01-03,19,2\n来源甲,11,,,100,\n改标题,11,,,101,\n来源乙,,https://synthetic.invalid/one,,1.5万,7\n重复链接,,https://synthetic.invalid/one,,7,7\n无效数据,,,,-5,4\n,,,2020-01-01,,"
	input := map[string]any{"id": a, "text": source}
	mustExec := func(query string) {
		if _, err := st.DB.Exec(query); err != nil {
			t.Fatal(err)
		}
	}
	mustExec("CREATE TRIGGER test_reject BEFORE INSERT ON creator_works WHEN NEW.title='来源乙' BEGIN SELECT RAISE(ABORT,'test');END;")
	if result := call(t, handler, "creators.importWorksCsv", input); result.OK || result.Error.Code != "ERR_DB" {
		t.Fatal("SQL failure passed")
	}
	if list, err := srv.listCreatorWorks(a); err != nil || len(list) != 0 {
		t.Fatal("partial import despite SQL failure")
	}
	mustExec("DROP TRIGGER test_reject")
	for _, tc := range []struct {
		id             string
		added, skipped int
	}{{a, 4, 3}, {a, 0, 7}, {b, 4, 3}} {
		input["id"] = tc.id
		data := mustData(t, call(t, handler, "creators.importWorksCsv", input))
		if data["failed"] != float64(2) || data["inserted"] != float64(tc.added) || data["skipped"] != float64(tc.skipped) {
			t.Fatalf("import: %+v", data)
		}
	}
	rows, err := srv.listCreatorWorks(a)
	if err != nil || len(rows) != 4 {
		t.Fatal(err)
	}
	hide := map[string]any{"id": b, "workId": rows[0].ID, "hidden": true}
	if call(t, handler, "creators.setHidden", hide).OK {
		t.Fatal("another creator's work was changed")
	}
	hide["id"] = a
	mustData(t, call(t, handler, "creators.setHidden", hide))
	compare := map[string]any{"creatorIds": []string{a, b}}
	result := call(t, handler, "benchmark.matrix", compare)
	var matrix ComparisonMatrix
	if json.Unmarshal(result.Data, &matrix) != nil || len(matrix.Rows) != 2 || matrix.Rows[0].SampleSize != 3 || matrix.Rows[1].SampleSize != 4 {
		t.Fatal("hidden work entered new comparison")
	}
	mustData(t, call(t, handler, "creators.setHidden", map[string]any{"id": a, "hidden": true}))
	if call(t, handler, "benchmark.matrix", compare).OK {
		t.Fatal("hidden creator entered new comparison")
	}
	mustData(t, call(t, handler, "creators.delete", a))
	var orphans int
	if st.DB.QueryRow("SELECT COUNT(*) FROM settings WHERE key IN (?,?)", creatorHiddenKey+a, workHiddenKey+rows[0].ID).Scan(&orphans) != nil || orphans != 0 {
		t.Fatal("stale visibility preferences")
	}
}

func TestBenchmarkAvailability(t *testing.T) {
	now := time.Date(2026, 1, 10, 15, 0, 0, 0, time.UTC)
	a, b, c := "2026-01-08", "2026-01-11", "unknown"
	likes, comments := int64(50), int64(2)
	m, r := creatorRecencyAndRatio([]CreatorWork{{PublishedAt: &b, Likes: &likes}, {PublishedAt: &c, Comments: &comments}}, now)
	if m != nil || r != nil {
		t.Fatal("unknown treated as zero or across unrelated works")
	}
	m, r = creatorRecencyAndRatio([]CreatorWork{{PublishedAt: &a, Likes: &likes, Comments: &comments}, {PublishedAt: &b, Likes: &likes}, {PublishedAt: &c, Comments: &comments}}, now)
	if m == nil || *m != 1 || r == nil || *r != 4 {
		t.Fatal("wrong denominator or recent date count")
	}
}

func TestCreatorYouTubeLocalFixture(t *testing.T) {
	st, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	srv := &Server{Store: st, Version: "test"}
	id := "archived-youtube-fixture"
	if _, err := st.DB.Exec(`INSERT INTO tracked_creators (id,platform,uid,name,created_at,updated_at)
		VALUES (?,'youtube','fake-channel','合成频道',?,?)`, id, store.NowISO(), store.NowISO()); err != nil {
		t.Fatal(err)
	}
	creator, err := srv.getCreator(id)
	if err != nil {
		t.Fatal(err)
	}
	fail := true
	fixture := func(raw string) ([]byte, error) {
		parsed, e := url.Parse(raw)
		if e != nil {
			return nil, e
		}
		switch parsed.Path {
		case "/youtube/v3/channels":
			if parsed.Query().Get("part") != "statistics,snippet,contentDetails" || parsed.Query().Has("mine") {
				return nil, fmt.Errorf("uploads playlist not requested correctly")
			}
			return []byte(`{"items":[{"statistics":{"videoCount":"1"},"contentDetails":{"relatedPlaylists":{"uploads":"fake-uploads"}}}]}`), nil
		case "/youtube/v3/playlistItems":
			if parsed.Query().Get("playlistId") != "fake-uploads" {
				t.Fatal("wrong playlist")
			}
			return []byte(`{"items":[{"snippet":{"resourceId":{"videoId":"fake-work"}}}]}`), nil
		case "/youtube/v3/videos":
			if fail {
				return nil, fmt.Errorf("local fixture unavailable")
			}
			if parsed.Query().Get("id") != "fake-work" {
				t.Fatal("wrong video")
			}
			return []byte(`{"items":[{"id":"fake-work","snippet":{"title":"模拟作品","publishedAt":"2026-01-01"},"statistics":{"likeCount":"3","favoriteCount":"5"}}]}`), nil
		}
		return nil, fmt.Errorf("unhandled fixture")
	}
	if _, _, err := srv.syncYouTubeFrom(creator, "local-only", fixture); err == nil {
		t.Fatal("video read failure suppressed")
	}
	if c, _ := srv.getCreator(id); c.LastSyncedAt != nil {
		t.Fatal("failed sync marked current")
	}
	fail = false
	for i := 0; i < 2; i++ {
		added, updated, err := srv.syncYouTubeFrom(creator, "local-only", fixture)
		if err != nil || added != 1-i || updated != i {
			t.Fatalf("sync %d/%d: %v", added, updated, err)
		}
	}
	works, err := srv.listCreatorWorks(id)
	if err != nil || len(works) != 1 || works[0].Shares != nil || works[0].Likes == nil || *works[0].Likes != 3 {
		t.Fatal("incorrect work or invented shares")
	}
}
