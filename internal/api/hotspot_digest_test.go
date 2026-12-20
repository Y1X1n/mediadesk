package api

import (
	"context"
	"errors"
	"testing"
	"time"

	"mediadesk-go/internal/analytics"
	"mediadesk-go/internal/store"
)

func TestShortlistHotspotRevisionAndReplay(t *testing.T) {
	st, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	s := &Server{Store: st}
	if err = s.ensureHotspotSources(); err != nil {
		t.Fatal(err)
	}
	f, err := st.NewsFeed("hotspot-douyin")
	if err != nil {
		t.Fatal(err)
	}
	run := store.FeedRun{ID: f.ID, Name: f.Name, Category: f.Category, URL: f.URL}
	ctx := context.Background()
	entry := store.FeedEntry{ID: "entry", Title: "一个面包房的周末", URL: "https://www.douyin.com/video/900009", Summary: "正文"}
	if _, err = st.SaveFeedRun(ctx, run, []store.FeedEntry{entry}); err != nil {
		t.Fatal(err)
	}
	read := func() string {
		t.Helper()
		r, err := analytics.HotspotDigest(ctx, st.Reader(), time.Now(), "")
		if err != nil || r.Total != 1 || len(r.Actions) == 0 {
			t.Fatalf("no selection %+v %v", r, err)
		}
		return r.Groups[0].Evidence[0].Revision
	}
	stale := func(revision string) {
		t.Helper()
		if _, _, err := s.ShortlistHotspot(ctx, entry.ID, revision); !errors.Is(err, analytics.ErrStaleHotspot) {
			t.Fatalf("expected stale: %v", err)
		}
	}
	first := read()
	entry.Title += "实拍"
	if _, err = st.SaveFeedRun(ctx, run, []store.FeedEntry{entry}); err != nil {
		t.Fatal(err)
	}
	stale(first)
	stale("")
	rev := read()
	id, added, err := s.ShortlistHotspot(ctx, entry.ID, rev)
	if err != nil || !added || id == "" {
		t.Fatalf("shortlist %q %v %v", id, added, err)
	}
	again, added, err := s.ShortlistHotspot(ctx, entry.ID, rev)
	if err != nil || added || id != again {
		t.Fatalf("replay %q %v %v", again, added, err)
	}
	link, err := s.useTodayPick("hotspot", entry.ID, true)
	if err != nil || link.ReferenceID != id || link.Added {
		t.Fatalf("dashboard replay %+v %v", link, err)
	}
	if _, err = st.DB.Exec("UPDATE news_feeds SET enabled=0 WHERE id=?", run.ID); err != nil {
		t.Fatal(err)
	}
	stale(rev)
	if _, err = st.DB.Exec("UPDATE news_feeds SET enabled=1; UPDATE feed_samples SET sampled_at='2000-01-01T00:00:00Z'"); err != nil {
		t.Fatal(err)
	}
	stale(rev)
	var count int
	if err = st.DB.QueryRow("SELECT count(*) FROM topic_collection_items").Scan(&count); err != nil || count != 1 {
		t.Fatalf("pool=%d %v", count, err)
	}
}
