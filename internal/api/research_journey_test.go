package api

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"mediadesk-go/internal/store"
)

func TestResearchJourneyEmptyResultsAndConfig(t *testing.T) {
	handler, _ := newTestServer(t)
	service := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/search" || r.URL.Query().Get("format") != "json" {
			t.Errorf("unexpected request: %v", r.URL)
		}
		if r.URL.Query().Get("q") == "服务失败" {
			w.WriteHeader(http.StatusInternalServerError)
			return
		}
		_ = json.NewEncoder(w).Encode(map[string]any{"results": []string{}})
	}))
	defer service.Close()
	mustData(t, call(t, handler, "research.saveConfig", map[string]any{"searxngBaseUrl": service.URL, "chromiumEngine": "baidu"}))
	cfg := mustData(t, call(t, handler, "research.config"))
	if cfg["searxngBaseUrl"] != service.URL || cfg["chromiumEngine"] != "baidu" {
		t.Fatalf("configuration did not round-trip: %v", cfg)
	}
	res := mustData(t, call(t, handler, "research.search", map[string]any{"backend": "searxng", "query": "无结果"}))
	if res["query"] != "无结果" || res["items"] == nil || len(arrayOf(res["items"])) != 0 {
		t.Fatal("expected empty successful search")
	}
	if env := call(t, handler, "research.search", map[string]any{"backend": "searxng", "query": "服务失败"}); env.OK || env.Error == nil || env.Error.Code != "ERR_PROVIDER_REQUEST" {
		t.Fatal("search failure was presented as an empty success")
	}
	for _, size := range []int{0, 6} {
		if env := call(t, handler, "research.saveToReferences", map[string]any{"items": make([]any, size)}); env.OK || env.Error.Code != "ERR_INVALID_ARGUMENT" {
			t.Fatalf("unexpected acceptance of %d items", size)
		}
	}
}

func TestResearchJourneyPreviewAndNoOverwrite(t *testing.T) {
	st, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	s := &Server{Store: st, UserDataDir: t.TempDir()}
	const url = "https://example.invalid/demo/article"
	preview := FetchedPage{ExtractedPage: ExtractedPage{CanonicalURL: url, Title: "测试书目", ContentMarkdown: strings.Repeat("合成正文，用于本地测试。", 15)}}
	hash := researchPreviewHash(&preview)
	changed := preview
	changed.ContentMarkdown += "新增句子。"
	short := preview
	short.ContentMarkdown = "正文缺失"
	if _, _, err := s.saveResearchArticle(&short, url, "", ""); err == nil {
		t.Fatal("short article saved")
	}
	if _, _, err := s.saveResearchArticle(&changed, url, "", hash); err == nil {
		t.Fatal("stale preview saved")
	}
	var count int
	if err := st.DB.QueryRow("SELECT COUNT(*) FROM references_items").Scan(&count); err != nil || count != 0 {
		t.Fatalf("error path wrote data: %v %d", err, count)
	}
	ref, existing, err := s.saveResearchArticle(&preview, url, "", hash)
	if err != nil || existing || ref.ID == "" {
		t.Fatalf("first save: %v %#v", err, ref)
	}
	if _, err := st.DB.Exec("UPDATE references_items SET category='保留手工分类',is_starred=1 WHERE id=?", ref.ID); err != nil {
		t.Fatal(err)
	}
	again, existing, err := s.saveResearchArticle(&preview, url, "", "")
	if err != nil || !existing || again.ID != ref.ID {
		t.Fatalf("duplicate was not reconciled: %v %#v", err, again)
	}
	if _, _, err := s.saveResearchArticle(&changed, url, "", ""); err == nil {
		t.Fatal("legacy request replaced prior article")
	}
	if _, _, err := s.saveResearchArticle(&changed, url, "", researchPreviewHash(&changed)); err == nil {
		t.Fatal("new preview replaced prior article")
	}
	handler := s.Handler()
	stored := mustData(t, call(t, handler, "radar.get", ref.ID))
	if stored["contentText"] != preview.ContentMarkdown || stored["source"] != "research" || stored["category"] != "保留手工分类" || stored["isStarred"] != true {
		t.Fatalf("stored article or metadata changed: %v", stored)
	}
	env := call(t, handler, "radar.list", map[string]any{"source": "research", "limit": 8})
	var list []Reference
	if !env.OK || json.Unmarshal(env.Data, &list) != nil || len(list) != 1 || list[0].ID != ref.ID {
		t.Fatalf("recent library did not reopen saved article: %s", env.Data)
	}
}
