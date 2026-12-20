package api

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"sync/atomic"
	"testing"

	"mediadesk-go/internal/analytics"
	"mediadesk-go/internal/store"
)

func TestRefreshSubscriptionTracksValidatorsAndKeepsBookmarks(t *testing.T) {
	var requests atomic.Int32
	const modified = "Sat, 17 Oct 2026 10:00:00 GMT"
	rss := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch requests.Add(1) {
		case 1:
			w.Header().Set("ETag", `"a"`)
			w.Header().Set("Last-Modified", modified)
			io.WriteString(w, `<rss><channel><item><title>第一条</title><link>/item</link></item><item><title>重复的第一条</title><link>/item</link></item></channel></rss>`)
		case 2:
			if r.Header.Get("If-None-Match") != `"a"` || r.Header.Get("If-Modified-Since") != modified {
				t.Error("missing conditional headers")
			}
			w.WriteHeader(304)
		case 3:
			w.WriteHeader(503)
		case 4:
			if r.Header.Get("If-None-Match") != "" || r.Header.Get("If-Modified-Since") != "" {
				t.Error("reused validators for a different URL")
			}
			io.WriteString(w, `<rss><channel><item><title>校订</title><link>/item</link></item></channel></rss>`)
		default:
			t.Error("unexpected request")
		}
	}))
	defer rss.Close()
	h, _ := newTestServer(t)
	data := map[string]any{"url": rss.URL + "/rss", "name": "订阅"}
	id := mustData(t, call(t, h, "news.upsertFeed", data))["id"].(string)
	data["id"] = id
	refresh := func() map[string]any { return mustData(t, call(t, h, "news.refresh", []string{id})) }
	read := func() NewsItem {
		var items []NewsItem
		env := call(t, h, "news.items")
		if !env.OK || json.Unmarshal(env.Data, &items) != nil || len(items) != 1 {
			t.Fatal(string(env.Data))
		}
		return items[0]
	}
	if refresh()["newItems"] != float64(1) {
		t.Fatal("unexpected import count")
	}
	item := read()
	if item.URL != rss.URL+"/item" || item.AppearCount != 1 {
		t.Fatal(item)
	}
	mustData(t, call(t, h, "news.toggleBookmark", item.ID))
	if refresh()["unchanged"] != float64(1) || len(refresh()["failed"].([]any)) != 1 || read().AppearCount != 1 {
		t.Fatal("304 or 503 changed item history")
	}
	for _, bad := range []any{map[string]string{"typo": id}, []string{}, []string{id, "missing"}} {
		if call(t, h, "news.refresh", bad).OK {
			t.Fatal("bad selection refreshed all feeds")
		}
	}
	data["enabled"] = false
	mustData(t, call(t, h, "news.upsertFeed", data))
	if call(t, h, "news.refresh", []string{id}).OK || requests.Load() != 3 {
		t.Fatal("refreshed disabled subscription")
	}
	data["url"] = rss.URL + "/changed"
	data["enabled"] = true
	mustData(t, call(t, h, "news.upsertFeed", data))
	refresh()
	current := read()
	if current.Title != "校订" || !current.IsBookmarked || current.ID != item.ID || current.AppearCount != 2 {
		t.Fatal(current)
	}
}

func TestHotspotTrendWindow(t *testing.T) {
	st, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	s := &Server{Store: st}
	h := s.Handler()
	if err = s.ensureHotspotSources(); err != nil {
		t.Fatal(err)
	}
	f, err := s.getNewsFeed("hotspot-douyin")
	if err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()
	src := store.FeedRun{ID: f.ID, URL: f.URL, Name: f.Name, Category: f.Category}
	save := func(ids string) {
		var rows []store.FeedEntry
		for _, c := range ids {
			rows = append(rows, store.FeedEntry{ID: newUUID(), Title: string(c), URL: "https://www.douyin.com/search/" + string(c)})
		}
		if _, err = st.SaveFeedRun(ctx, src, rows); err != nil {
			t.Fatal(err)
		}
	}
	read := func(n int) map[string]analytics.Trend {
		var v struct {
			Items []analytics.Trend
			Times []string
		}
		res := call(t, h, "hotspot.trends", src.ID)
		if !res.OK || json.Unmarshal(res.Data, &v) != nil || len(v.Times) != n {
			t.Fatal(string(res.Data))
		}
		out := map[string]analytics.Trend{}
		for _, row := range v.Items {
			out[row.Title] = row
		}
		return out
	}
	save("ABCD")
	if read(1)["C"].Change != "baseline" {
		t.Fatal("first snapshot has no prior ranks")
	}
	save("ACD")
	if _, err = st.SaveFeedRun(ctx, src, []store.FeedEntry{{ID: "invalid", URL: "javascript:bad", Title: "bad"}}); err == nil {
		t.Fatal("accepted empty result")
	}
	if row := read(2)["B"]; row.Change != "out" || row.Best != 2 {
		t.Fatal(row)
	}
	save("CABF")
	rows := read(3)
	for item, want := range map[string]string{"A": "down", "B": "back", "C": "up", "D": "out", "F": "new"} {
		if rows[item].Change != want || rows[item].Platform != "douyin" {
			t.Fatal(rows)
		}
	}
	if !slices.Equal(rows["B"].History, []int{2, 0, 3}) || rows["C"].Delta != 1 || rows["A"].Delta != -1 {
		t.Fatal(rows)
	}
	if times := mustData(t, call(t, h, "hotspot.trends", "hotspot-github"))["times"].([]any); len(times) != 0 {
		t.Fatal("mixed sources")
	}
	for range 31 {
		save("C")
	}
	if row := read(32)["C"]; row.Change != "same" || row.Samples != 32 {
		t.Fatal(row)
	}
	var orphan int
	if err = st.DB.QueryRow("SELECT COUNT(*) FROM feed_positions WHERE sample NOT IN (SELECT seq FROM feed_samples)").Scan(&orphan); err != nil || orphan != 0 {
		t.Fatal(orphan, err)
	}
	mustData(t, call(t, h, "hotspot.setEnabled", map[string]any{"id": src.ID, "enabled": false}))
	if _, err = st.SaveFeedRun(ctx, src, nil); err == nil {
		t.Fatal("accepted stale run")
	}
	read(32)
}

func TestHackerNewsPageRequiresCompleteRanking(t *testing.T) {
	var page strings.Builder
	for i := 0; i < 30; i++ {
		if parseHackerNewsPage([]byte(page.String())) != nil {
			t.Fatal("partial ranking")
		}
		fmt.Fprintf(&page, `<span class="titleline"><a href="item?id=%d" rel="nofollow">A &amp; B</a></span>`, i+1)
	}
	rows := parseHackerNewsPage([]byte(page.String()))
	if len(rows) != 30 || rows[0].Title != "A & B" || rows[29].URL != hackerNewsPage+"item?id=30" {
		t.Fatal(rows)
	}
}

func TestTraceCountsSamplesNotMatchingArticles(t *testing.T) {
	st, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	s := &Server{Store: st}
	if err = s.ensureHotspotSources(); err != nil {
		t.Fatal(err)
	}
	save := func(key string, titles ...string) {
		f, err := s.getNewsFeed("hotspot-" + key)
		if err != nil {
			t.Fatal(err)
		}
		var rows []store.FeedEntry
		for i, title := range titles {
			rows = append(rows, store.FeedEntry{ID: newUUID(), Title: title, URL: fmt.Sprintf("https://example.invalid/article/%d", i), Summary: key})
		}
		_, err = st.SaveFeedRun(context.Background(), store.FeedRun{ID: f.ID, URL: f.URL, Name: f.Name, Category: f.Category}, rows)
		if err != nil {
			t.Fatal(err)
		}
	}
	save("github", "A mic", "B Mic")
	save("github", "Other", "C mic")
	save("github", "Other")
	save("hackernews", "A mIC")
	items, err := st.TraceTopic(context.Background(), "MIC")
	if err != nil || len(items) != 2 {
		t.Fatal(items, err)
	}
	a, b := items[0], items[1]
	if a.Title != "C mic" || a.Current != 0 || a.Total != 3 || a.Matched != 2 || a.Best != 1 || b.Current != 1 || b.Total != 1 || b.Matched != 1 {
		t.Fatal(items)
	}
	obs, _, err := st.FeedHistory(context.Background(), "hotspot-hackernews")
	if err != nil || obs[0].Title != "A mIC" || obs[0].Summary != "hackernews" {
		t.Fatal(obs, err)
	}
}

func TestSharedFeedPoolReleaseAndCancellation(t *testing.T) {
	var pool feedPool
	take := func(host string) func() {
		release, err := pool.acquire(t.Context(), host)
		if err != nil {
			t.Fatal(err)
		}
		return release
	}
	release1 := take("FEED.EXAMPLE.")
	release2 := take("feed.example")
	abort := func(host string) {
		ctx, cancel := context.WithCancel(t.Context())
		cancel()
		if _, err := pool.acquire(ctx, host); err == nil {
			t.Fatal("limit not respected")
		}
	}
	abort("feed.example")
	a, b, c := take("1"), take("2"), take("3")
	abort("4")
	release1()
	release2()
	a()
	b()
	c()
	if len(pool.hosts) != 0 || len(pool.slots) != 0 {
		t.Fatal("leaked slots")
	}
}
