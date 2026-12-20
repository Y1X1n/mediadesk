package analytics

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"testing"
	"time"

	"mediadesk-go/internal/store"
)

func TestHotspotAttention(t *testing.T) {
	now := time.Date(2026, 12, 14, 10, 0, 0, 0, time.UTC)
	const title = "沿江步道周末恢复开放"
	hit := func(id, board, headline, link string, age time.Duration) store.BoardHit {
		return store.BoardHit{ID: id, FeedID: board, Category: "hotspot-" + board, Name: board, Title: headline, URL: link, At: now.Add(-age), Position: 1, Current: true}
	}
	hits := []store.BoardHit{
		hit("v", "bilibili", title, "https://example.org/video", 24*time.Hour),
		hit("w", "bilibili_search", "#"+title+"#", "https://example.org/word", 36*time.Hour),
		hit("a", "douyin", title, "https://www.douyin.com/video/1", 0),
		hit("b", "douyin", title, "https://www.douyin.com/video/2", time.Hour),
		hit("c", "other", "另一条标题", "https://www.douyin.com/video/1?utm_source=share", 24*time.Hour),
		hit("d", "douyin", "沿江步道周末暂不开放", "https://www.douyin.com/video/3", 0),
		hit("e", "one", "大雨", "https://example.org/a", 0),
		hit("f", "two", "大雨", "https://example.org/b", 0),
		hit("ignore", "bad", title, "javascript:void(0)", 0),
	}
	groups, boards := rankHotspots(hits, now, "")
	if boards != 6 || len(groups) != 4 {
		t.Fatalf("boards=%d groups=%+v", boards, groups)
	}
	g := groups[0]
	if g.Title != title || g.Heat != 2 || g.SourceCount != 3 || len(g.Evidence) != 4 {
		t.Fatalf("bad weighting %+v", g)
	}
	if g.Evidence[0].ID != "a" || g.Evidence[0].Revision == "" || g.Evidence[1].Revision != "" {
		t.Fatalf("bad selection %+v", g)
	}
	filtered, _ := rankHotspots(hits, now, "另一条")
	if len(filtered) != 1 || filtered[0].SourceCount != 3 {
		t.Fatalf("lost matching group %+v", filtered)
	}
}

func TestHotspotWindowAndSearch(t *testing.T) {
	st, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	ctx := context.Background()
	now := time.Now().UTC().Truncate(time.Second)
	run := store.FeedRun{ID: "hot", Name: "热榜", Category: "hotspot-douyin", URL: "https://example.org/hot"}
	if _, err = st.DB.Exec("INSERT INTO news_feeds(id,name,url,category,enabled,created_at) VALUES(?,?,?,?,1,?)", run.ID, run.Name, run.URL, run.Category, store.NowISO()); err != nil {
		t.Fatal(err)
	}
	for i, age := range []time.Duration{48*time.Hour + time.Second, 48 * time.Hour, -time.Second, 0, 0} {
		var entries []store.FeedEntry
		for j := 0; j < 35; j++ {
			id := fmt.Sprintf("sample-%d-%02d", min(3, i), j)
			entries = append(entries, store.FeedEntry{ID: id, Title: id, URL: "https://www.douyin.com/video/" + id})
		}
		if _, err = st.SaveFeedRun(ctx, run, entries); err != nil {
			t.Fatal(err)
		}
		if _, err = st.DB.Exec("UPDATE feed_samples SET sampled_at=? WHERE seq=(SELECT MAX(seq) FROM feed_samples)", now.Add(-age).Format(time.RFC3339)); err != nil {
			t.Fatal(err)
		}
	}
	report, err := HotspotDigest(ctx, st.Reader(), now, "")
	if err != nil || report.Total != 70 || len(report.Groups) != 30 || report.Groups[0].Heat != 1 || len(report.Issues) == 0 {
		t.Fatalf("unexpected window total=%d n=%d err=%v", report.Total, len(report.Groups), err)
	}
	report, err = HotspotDigest(ctx, st.Reader(), now, " SAMPLE-1-34 ")
	if err != nil || report.Total != 1 || report.Groups[0].Heat != 0.25 {
		t.Fatalf("filter after limit %+v %v", report, err)
	}
	if _, err = HotspotDigest(ctx, st.Reader(), now, strings.Repeat("界", 101)); !errors.Is(err, ErrHotspotQuery) {
		t.Fatalf("oversize query %v", err)
	}
	if _, err = st.DB.Exec("UPDATE news_feeds SET enabled=0"); err != nil {
		t.Fatal(err)
	}
	report, err = HotspotDigest(ctx, st.Reader(), now, "")
	if err != nil || report.State != "empty" || report.Boards != 0 || len(report.Groups) != 0 {
		t.Fatalf("disabled feeds %+v %v", report, err)
	}
}
