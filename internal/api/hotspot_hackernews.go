package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"html"
	"net/url"
	"regexp"
	"strings"
	"sync"
	"time"
)

const hackerNewsPage = "https://news.ycombinator.com/"

var hnTitle = regexp.MustCompile(`(?is)<span\s+class=["']titleline["']>\s*<a\s+href=["']([^"']+)["'][^>]*>([^<]+)</a>`)

func parseHackerNewsPage(data []byte) []hotspotEntry {
	links := hnTitle.FindAllSubmatch(data, -1)
	if len(links) != 30 {
		return nil
	}
	base, _ := url.Parse(hackerNewsPage)
	entries := make([]hotspotEntry, 0, 30)
	for _, m := range links {
		link, err := base.Parse(html.UnescapeString(string(m[1])))
		title := strings.TrimSpace(html.UnescapeString(string(m[2])))
		if err != nil || title == "" || link.Hostname() == "" || link.User != nil || (link.Scheme != "http" && link.Scheme != "https") {
			return nil
		}
		entries = append(entries, hotspotEntry{Title: title, URL: link.String()})
	}
	return entries
}

func fetchHackerNews(ctx context.Context, src hotspotSource) ([]hotspotEntry, error) {
	if src.URL == "https://hacker-news.firebaseio.com/v0/topstories.json" {
		pageCtx, cancel := context.WithTimeout(ctx, 8*time.Second)
		data, err := fetchHotspotBytes(pageCtx, hotspotSource{URL: hackerNewsPage}, "")
		cancel()
		if err == nil {
			if page := parseHackerNewsPage(data); len(page) > 0 {
				return page, nil
			}
		}
	}
	data, err := fetchHotspotBytes(ctx, src, "")
	if err != nil {
		return nil, err
	}
	var ids []int64
	if json.Unmarshal(data, &ids) != nil || len(ids) == 0 {
		return nil, errors.New("HN 列表解析失败")
	}
	ids = ids[:min(30, len(ids))]
	entries := make([]hotspotEntry, len(ids))
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	var wg sync.WaitGroup
	for offset := 0; offset < 2; offset++ {
		wg.Add(1)
		go func(offset int) {
			defer wg.Done()
			for i := offset; i < len(ids) && ctx.Err() == nil; i += 2 {
				link := fmt.Sprintf("https://hacker-news.firebaseio.com/v0/item/%d.json", ids[i])
				item, err := fetchHotspotBytes(ctx, hotspotSource{URL: link}, "")
				entry, valid := parseHackerNewsItem(item, i+1)
				if err != nil || !valid {
					cancel()
					return
				}
				entries[i] = entry
			}
		}(offset)
	}
	wg.Wait()
	if ctx.Err() != nil {
		return nil, ctx.Err()
	}
	return entries, nil
}
