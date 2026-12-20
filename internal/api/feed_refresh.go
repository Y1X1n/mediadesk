package api

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	"mediadesk-go/internal/collectors"
	"mediadesk-go/internal/store"
)

type feedOutcome struct {
	count     int
	failure   string
	unchanged bool
}

func (s *Server) refreshFeeds(ctx context.Context, w http.ResponseWriter, args []json.RawMessage, hot bool) {
	key, counter := "feedIds", "fetchedFeeds"
	if hot {
		key, counter = "keys", "fetchedSources"
		if err := s.ensureHotspotSources(); err != nil {
			s.writeErr(w, "ERR_DB", err.Error())
			return
		}
	}
	var selected []string
	if len(args) > 0 && string(args[0]) != "null" {
		data := args[0]
		var obj map[string]json.RawMessage
		if json.Unmarshal(data, &obj) == nil {
			data = obj[key]
		}
		if json.Unmarshal(data, &selected) != nil || len(selected) == 0 {
			s.writeErr(w, "ERR_INVALID_ARGUMENT", "请选择要刷新的来源。")
			return
		}
	}
	only := map[string]bool{}
	for _, id := range selected {
		only[id] = true
	}
	sources, err := s.Store.NewsFeeds(ctx, true)
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	var feeds []NewsFeed
	for _, f := range sources {
		if strings.HasPrefix(f.Category, "hotspot-") != hot {
			continue
		}
		id := f.ID
		if hot {
			id = strings.TrimPrefix(f.Category, "hotspot-")
		}
		if len(only) > 0 && !only[id] {
			continue
		}
		feeds = append(feeds, f)
	}
	if len(only) > 0 && len(feeds) != len(only) {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "来源已停用或不存在。")
		return
	}
	results := make([]feedOutcome, len(feeds))
	var wg sync.WaitGroup
	for i, f := range feeds {
		if _, busy := s.feedRuns.LoadOrStore(f.ID, true); busy {
			results[i].failure = "该来源正在刷新。"
			continue
		}
		wg.Add(1)
		go func(i int, f NewsFeed) {
			defer wg.Done()
			defer s.feedRuns.Delete(f.ID)
			host := ""
			if u, e := url.Parse(f.URL); e == nil {
				host = u.Hostname()
			}
			release, err := s.feedPool.acquire(ctx, host)
			if err != nil {
				return
			}
			defer release()
			current, err := s.getNewsFeed(f.ID)
			if err != nil || !current.Enabled || current.URL != f.URL || current.Category != f.Category {
				results[i].failure = "该来源已变更或停用。"
				return
			}
			results[i] = s.collectFeed(ctx, f, hot)
			if msg := results[i].failure; msg != "" && ctx.Err() == nil {
				if err := s.Store.FeedFailure(ctx, f, msg); err != nil {
					results[i].failure += " 未能保存本次错误记录。"
				}
			}
		}(i, f)
	}
	wg.Wait()
	if ctx.Err() != nil {
		s.writeErr(w, "ERR_CANCELLED", "刷新已取消。")
		return
	}
	failed := []map[string]any{}
	added, unchanged := 0, 0
	for i, r := range results {
		if r.failure != "" {
			failed = append(failed, map[string]any{"feedId": feeds[i].ID, "name": feeds[i].Name, "error": r.failure})
			continue
		}
		if r.unchanged {
			unchanged++
		}
		added += r.count
	}
	writeOK(w, map[string]any{counter: len(feeds) - len(failed), "newItems": added, "unchanged": unchanged, "failed": failed})
}

func (s *Server) collectFeed(ctx context.Context, f NewsFeed, hot bool) feedOutcome {
	run := store.FeedRun{ID: f.ID, Name: f.Name, URL: f.URL, Category: f.Category}
	var items []store.FeedEntry
	if hot {
		src := hotspotSourceByKey(strings.TrimPrefix(f.Category, "hotspot-"), f.URL)
		timeout := max(8, src.TimeoutSec)
		fetchCtx, cancel := context.WithTimeout(ctx, time.Duration(timeout)*time.Second)
		defer cancel()
		entries, err := fetchHotspotEntries(fetchCtx, src)
		if fetchCtx.Err() != nil {
			return feedOutcome{failure: "来源超时，保留上次记录。"}
		}
		if err != nil {
			return feedOutcome{failure: collectors.FeedFailure(err) + "保留上次记录。"}
		}
		if len(entries) == 0 {
			return feedOutcome{failure: "没有解析到可用条目，保留上次记录。"}
		}
		for _, v := range entries {
			items = append(items, store.FeedEntry{ID: newUUID(), Title: v.Title, URL: v.URL, Summary: v.Summary})
		}
	} else {
		var err error
		items, err = s.requestFeed(ctx, &run)
		if err != nil {
			return feedOutcome{failure: err.Error()}
		}
	}
	n, err := s.Store.SaveFeedRun(ctx, run, items)
	if err != nil {
		return feedOutcome{failure: "来源已变化、数据无效或写入失败，未提交本次结果。"}
	}
	return feedOutcome{count: n, unchanged: run.Unchanged}
}

func (s *Server) requestFeed(ctx context.Context, f *store.FeedRun) ([]store.FeedEntry, error) {
	req, err := newsFeedRequest(f.URL)
	if err != nil {
		return nil, err
	}
	etag, modified, err := s.Store.FeedValidators(f.ID)
	if err != nil {
		return nil, fmt.Errorf("读取订阅缓存失败")
	}
	if etag != "" {
		req.Header.Set("If-None-Match", etag)
	}
	if modified != "" {
		req.Header.Set("If-Modified-Since", modified)
	}
	req.Header.Set("User-Agent", "MediaDesk-Go/5.2 rss-refresh")
	client := &http.Client{Timeout: 15 * time.Second}
	resp, err := client.Do(req.WithContext(ctx))
	if err != nil {
		return nil, fmt.Errorf("无法访问订阅源，请检查网络和地址")
	}
	defer resp.Body.Close()
	if resp.StatusCode == http.StatusNotModified && (etag != "" || modified != "") {
		f.Unchanged = true
		return nil, nil
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, fmt.Errorf("HTTP %d", resp.StatusCode)
	}
	const maxSize = 10 << 20
	body, err := io.ReadAll(io.LimitReader(resp.Body, maxSize+1))
	if err != nil || len(body) > maxSize {
		return nil, fmt.Errorf("订阅内容读取失败或超过 10 MiB")
	}
	entries, err := parseFeedDocument(body)
	if err != nil {
		return nil, err
	}
	f.ETag = resp.Header.Get("ETag")
	f.Modified = resp.Header.Get("Last-Modified")
	items := make([]store.FeedEntry, 0, len(entries))
	for _, e := range entries {
		if u, err := resp.Request.URL.Parse(e.URL); err == nil {
			e.URL = u.String()
		}
		items = append(items, store.FeedEntry{ID: newUUID(), Title: e.Title, URL: e.URL, Summary: e.Summary, PublishedAt: e.PublishedAt})
	}
	return items, nil
}
