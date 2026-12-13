package api

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"mediadesk-go/internal/store"
)

func TestNewsFilterBeforeLimit(t *testing.T) {
	st, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	h := (&Server{Store: st}).Handler()
	_, err = st.DB.Exec(`INSERT INTO news_items
   (id,title,url,source_name,summary,category,published_at,fetched_at,is_bookmarked)
   VALUES ('old','旧期刊','https://example.invalid/old','École','雨量 100%','期刊','2025-01-01','2025-01-01',1)`)
	if err != nil {
		t.Fatal(err)
	}
	_, err = st.DB.Exec(`WITH RECURSIVE counter(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM counter WHERE n<215)
   INSERT INTO news_items (id,title,url,source_name,summary,category,published_at,fetched_at,is_bookmarked)
   SELECT 'new'||n,'快报','https://example.invalid/new/'||n,'快讯','雨量 1000','日报','2026-01-01','2026-01-01',0 FROM counter`)
	if err != nil {
		t.Fatal(err)
	}
	for name, filter := range map[string]map[string]any{
		"bookmark":        {"bookmarkedOnly": true},
		"category":        {"category": "期刊"},
		"source":          {"keyword": "éCOLE"},
		"literal-percent": {"keyword": "100%"},
		"combined":        {"bookmarkedOnly": true, "category": "期刊", "keyword": "旧期", "limit": 1},
	} {
		t.Run(name, func(t *testing.T) {
			res := call(t, h, "news.items", filter)
			var list []NewsItem
			if !res.OK || json.Unmarshal(res.Data, &list) != nil || len(list) != 1 || list[0].ID != "old" {
				t.Fatalf("expected old result, got %d, error=%+v", len(list), res.Error)
			}
		})
	}
	var all []NewsItem
	if err = json.Unmarshal(call(t, h, "news.items").Data, &all); err != nil || len(all) != 200 {
		t.Fatalf("default result cap: %d, %v", len(all), err)
	}
}

func TestNewsAcceptOnlyWebFeedURLsAndFriendlyDuplicates(t *testing.T) {
	h, _ := newTestServer(t)
	for _, raw := range []string{"http://[", "file:///tmp/no.xml", "https:///no-host", "not a URL", "javascript:alert(1)", "http://:80/x"} {
		got := call(t, h, "news.upsertFeed", map[string]any{"name": "地址测试", "url": raw})
		if got.OK || got.Error == nil || got.Error.Code != "ERR_INVALID_ARGUMENT" {
			t.Errorf("invalid address accepted: %q", raw)
		}
	}
	data := map[string]any{"name": "测试", "url": "https://example.invalid/updates"}
	added := mustData(t, call(t, h, "news.upsertFeed", data))
	dupe := call(t, h, "news.upsertFeed", data)
	if dupe.OK || dupe.Error == nil || !strings.Contains(dupe.Error.Message, "已") || strings.Contains(dupe.Error.Message, "UNIQUE") {
		t.Fatalf("missing duplicate explanation: %+v", dupe.Error)
	}
	data["id"] = added["id"]
	data["name"] = "另一个名字"
	mustData(t, call(t, h, "news.upsertFeed", data))
}

func TestNewsRejectWebsiteButAllowEmptyFeeds(t *testing.T) {
	for _, body := range []string{"<html><body>website</body></html>", "<not-rss><channel/></not-rss>", "<rss/>", "<rss><channel>"} {
		if _, err := parseFeedDocument([]byte(body)); err == nil {
			t.Errorf("accepted %q", body)
		}
	}
	for _, body := range []string{"<rss><channel/></rss>", `<feed xmlns="http://www.w3.org/2005/Atom"><title>测试</title></feed>`} {
		if list, err := parseFeedDocument([]byte(body)); err != nil || len(list) != 0 {
			t.Errorf("valid empty feed: %v", err)
		}
	}
}

func TestNewsBadLegacyAddressDoesNotAbortRefresh(t *testing.T) {
	st, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	h := (&Server{Store: st}).Handler()
	rss := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		io.WriteString(w, `<feed xmlns="http://www.w3.org/2005/Atom"><entry><title>合成内容</title><link href="https://example.invalid/a"/></entry></feed>`)
	}))
	defer rss.Close()
	for i, raw := range []string{"http://[", rss.URL} {
		_, err = st.DB.Exec(`INSERT INTO news_feeds (id,name,url,category,enabled,created_at) VALUES (?, ?, ?, '资讯',1,?)`, fmt.Sprint(i), "测试", raw, fmt.Sprint(i))
		if err != nil {
			t.Fatal(err)
		}
	}
	got := mustData(t, call(t, h, "news.refresh"))
	failed, ok := got["failed"].([]any)
	if got["fetchedFeeds"] != float64(1) || got["newItems"] != float64(1) || !ok || len(failed) != 1 {
		t.Fatalf("mixed refresh: %+v", got)
	}
	got = mustData(t, call(t, h, "news.refresh", []string{"1"}))
	if got["fetchedFeeds"] != float64(1) || got["newItems"] != float64(0) || len(got["failed"].([]any)) != 0 {
		t.Fatalf("retry should only hit requested feed: %+v", got)
	}
}
