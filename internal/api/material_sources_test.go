package api

import (
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"mediadesk-go/internal/store"
)

func TestRetiredMaterialSourcesStayOutOfWorkingLists(t *testing.T) {
	s := dashboardFixture(t)
	h := s.Handler()
	imported, _, err := s.upsertParsedRef(parsedRef{Source: "laowangba", Title: "archive-only", Platform: "douyin", ContentText: "原有笔记"})
	if err != nil {
		t.Fatal(err)
	}
	_, _, err = s.upsertParsedRef(parsedRef{Source: "discover_sync", Title: "preset-feed", Platform: "douyin"})
	if err != nil {
		t.Fatal(err)
	}
	_, _, err = s.upsertParsedRef(parsedRef{Source: "manual", Title: "user-owned", Platform: "douyin"})
	if err != nil {
		t.Fatal(err)
	}
	for _, method := range []string{"radar.list", "discover.list", "topics.list", "discover.exportCsv"} {
		out := call(t, h, method, map[string]any{})
		body := string(out.Data)
		if !out.OK || !strings.Contains(body, "user-owned") || strings.Contains(body, "archive-only") || strings.Contains(body, "preset-feed") {
			t.Fatalf("%s active result: %s", method, body)
		}
	}
	archived := call(t, h, "radar.list", map[string]any{"archived": true})
	if !archived.OK || !strings.Contains(string(archived.Data), "archive-only") || strings.Contains(string(archived.Data), "user-owned") {
		t.Fatalf("archive result: %s", archived.Data)
	}
	direct := mustData(t, call(t, h, "radar.get", imported.ID))
	if direct["contentText"] != "原有笔记" {
		t.Fatal(direct)
	}
	for _, method := range []string{"materials.importLaowangba", "materials.localizeCovers"} {
		out := call(t, h, method, map[string]any{"dir": t.TempDir()})
		if out.OK {
			t.Fatalf("retired method %s accepted writes", method)
		}
	}
	out := mustData(t, call(t, h, "discover.sync", "douyin"))
	if out["fetched"] != float64(0) {
		t.Fatal(out)
	}
	if _, err := s.Store.DB.Exec(`INSERT INTO news_feeds(id,name,url,created_at)
        VALUES('legacy-feed','旧素材资讯','https://aihot.news/import/fixture',?);
        UPDATE news_items SET feed_id='legacy-feed' WHERE id='garden'`, store.NowISO()); err != nil {
		t.Fatal(err)
	}
	for _, method := range []string{"news.feeds", "news.items", "topics.todayPicks"} {
		out := call(t, h, method, map[string]any{})
		if !out.OK || strings.Contains(string(out.Data), "legacy-feed") || strings.Contains(string(out.Data), "合成花园") && strings.Contains(string(out.Data), "/garden") {
			t.Fatalf("%s legacy news visible: %s %+v", method, out.Data, out.Error)
		}
	}
}

func TestSelectedCreatorWorkKeepsEvidenceAndReusesReference(t *testing.T) {
	s := dashboardFixture(t)
	h := s.Handler()
	now := store.NowISO()
	if _, err := s.Store.DB.Exec(`INSERT INTO tracked_creators(id,platform,uid,name,followers,created_at,updated_at)
		VALUES('douyin:legacy','douyin','legacy','旧包账号',1234,?,?);
		INSERT INTO creator_works(id,creator_id,title,likes,collects,comments,created_at,updated_at)
		VALUES('work-one','douyin:legacy','自己选中的作品',100,8,6,?,?)`, now, now, now, now); err != nil {
		t.Fatal(err)
	}
	if out, err := s.hiddenCreators(); err != nil || !out["douyin:legacy"] {
		t.Fatalf("%+v %v", out, err)
	}
	arg := map[string]any{"kind": "work", "id": "work-one", "toPool": false}
	if call(t, h, "topics.useTodayPick", arg).OK || call(t, h, "creators.syncWorks", "douyin:legacy").OK {
		t.Fatal("unselected legacy account allowed")
	}
	mustData(t, call(t, h, "creators.setHidden", map[string]any{"id": "douyin:legacy", "hidden": false}))
	a := mustData(t, call(t, h, "topics.useTodayPick", arg))
	id, _ := a["referenceId"].(string)
	ref, err := s.getReference(id)
	if err != nil || ref.ContentText != "" || ref.Collects == nil || *ref.Collects != 8 || ref.Fans == nil || *ref.Fans != 1234 {
		t.Fatalf("missing metrics or invented transcript: %+v %v", ref, err)
	}
	if _, err := s.Store.DB.Exec(`UPDATE references_items SET content_text='我补录的正文' WHERE id=?`, id); err != nil {
		t.Fatal(err)
	}
	b := mustData(t, call(t, h, "topics.useTodayPick", arg))
	ref, err = s.getReference(id)
	if b["referenceId"] != id || err != nil || ref.ContentText != "我补录的正文" {
		t.Fatalf("reference overwritten: %+v %+v %v", b, ref, err)
	}
	mustData(t, call(t, h, "creators.setHidden", map[string]any{"id": "douyin:legacy", "workId": "work-one", "hidden": true}))
	if call(t, h, "topics.useTodayPick", arg).OK {
		t.Fatal("hidden work accepted")
	}
}

func TestArchivedCoverStillServed(t *testing.T) {
	handler, workspace := newTestServer(t)
	covers := filepath.Join(workspace, "collection", "covers", "douyin")
	if err := os.MkdirAll(covers, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(covers, "old.jpg"), []byte("existing cover"), 0o600); err != nil {
		t.Fatal(err)
	}
	rr := httptest.NewRecorder()
	handler.ServeHTTP(rr, httptest.NewRequest(http.MethodGet, "/media-covers/douyin/old.jpg", nil))
	if rr.Code != http.StatusOK || rr.Body.String() != "existing cover" || rr.Header().Get("Content-Type") != "image/jpeg" {
		t.Fatalf("archived cover failed: %d %s", rr.Code, rr.Body)
	}
	private := filepath.Join(t.TempDir(), "test-only.txt")
	if err := os.WriteFile(private, []byte("outside cover directory"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(private, filepath.Join(covers, "outside.jpg")); err != nil {
		t.Skipf("symlink unsupported: %v", err)
	}
	rr = httptest.NewRecorder()
	handler.ServeHTTP(rr, httptest.NewRequest(http.MethodGet, "/media-covers/douyin/outside.jpg", nil))
	if strings.Contains(rr.Body.String(), "outside cover directory") {
		t.Fatal("served file outside cover directory")
	}
}
