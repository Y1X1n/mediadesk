package api

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"sync"
	"time"

	"mediadesk-go/internal/store"
)

type hotspotSource struct {
	Key        string
	Name       string
	URL        string
	Adapter    string
	TimeoutSec int
	Referer    string
}

var hotspotSources = []hotspotSource{
	{Key: "zhihu", Name: "知乎热榜", URL: "https://api.zhihu.com/topstory/hot-list?limit=50", Adapter: "zhihu", Referer: "https://www.zhihu.com/hot"},
	{Key: "douyin", Name: "抖音热榜", URL: "https://www.iesdouyin.com/web/api/v2/hotsearch/billboard/word/", Adapter: "douyin"},
	{Key: "bilibili", Name: "B站热门", URL: "https://api.bilibili.com/x/web-interface/popular?ps=30&pn=1", Adapter: "bilibili_popular"},
	{Key: "bilibili_search", Name: "B站热搜", URL: "https://s.search.bilibili.com/main/hotword", Adapter: "bilibili_search"},
	{Key: "weibo", Name: "微博热搜", URL: "https://weibo.com/ajax/side/hotSearch", Adapter: "weibo", Referer: "https://weibo.com/"},
	{Key: "baidu", Name: "百度热搜", URL: "https://top.baidu.com/api/board?platform=wise&tab=realtime", Adapter: "baidu", Referer: "https://top.baidu.com/board?tab=realtime"},
	{Key: "toutiao", Name: "今日头条热榜", URL: "https://www.toutiao.com/hot-event/hot-board/?origin=toutiao_pc", Adapter: "toutiao", Referer: "https://www.toutiao.com/"},
	{Key: "kr36", Name: "36氪快讯", URL: "https://gateway.36kr.com/api/mis/nav/newsflash/flow", Adapter: "kr36"},
	{Key: "thepaper", Name: "澎湃热榜", URL: "https://cache.thepaper.cn/contentapi/wwwIndex/rightSidebar", Adapter: "thepaper", Referer: "https://www.thepaper.cn/"},
	{Key: "juejin", Name: "掘金热榜", URL: "https://api.juejin.cn/content_api/v1/content/article_rank?category_id=1&type=hot", Adapter: "juejin"},
	{Key: "ithome", Name: "IT之家资讯", URL: "https://www.ithome.com/rss/", Adapter: "rss"},
	{Key: "sspai", Name: "少数派", URL: "https://sspai.com/feed", Adapter: "rss"},
	{Key: "github", Name: "GitHub Trending", URL: "https://github.com/trending?since=daily", Adapter: "github_html", TimeoutSec: 10},
	{Key: "hackernews", Name: "Hacker News", URL: "https://hacker-news.firebaseio.com/v0/topstories.json", Adapter: "hackernews", TimeoutSec: 10},
}

type hotspotEntry struct {
	Title   string
	URL     string
	Summary string
}

func (s *Server) ensureHotspotSources() error {
	for _, src := range hotspotSources {
		category := "hotspot-" + src.Key
		_, err := s.Store.DB.Exec(
			`INSERT INTO news_feeds (id, name, url, category, enabled, last_fetched_at, last_error, created_at)
			 VALUES (?, ?, ?, ?, 1, NULL, NULL, ?)
			 ON CONFLICT(url) DO UPDATE SET name = excluded.name, category = excluded.category`,
			"hotspot-"+src.Key, src.Name, src.URL, category, store.NowISO())
		if err != nil {
			return err
		}
	}
	return nil
}

func (s *Server) handleHotspotSources(w http.ResponseWriter) {
	if err := s.ensureHotspotSources(); err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	rows, err := s.Store.DB.Query(
		`SELECT f.id, f.name, f.url, f.category, f.enabled, f.last_fetched_at, f.last_error,
		 (SELECT COUNT(*) FROM news_items i WHERE i.feed_id = f.id) AS item_count
		 FROM news_feeds f WHERE f.category LIKE 'hotspot-%' ORDER BY f.created_at`)
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	defer rows.Close()
	out := []map[string]any{}
	for rows.Next() {
		var id, name, url, category string
		var enabled int
		var lastFetched, lastError sql.NullString
		var itemCount int
		if rows.Scan(&id, &name, &url, &category, &enabled, &lastFetched, &lastError, &itemCount) != nil {
			continue
		}
		out = append(out, map[string]any{
			"id": id, "name": name, "url": url, "category": category,
			"enabled": enabled != 0, "lastFetchedAt": nullStrVal(lastFetched),
			"lastError": nullStrVal(lastError), "itemCount": itemCount,
			"key": strings.TrimPrefix(category, "hotspot-"),
		})
	}
	writeOK(w, out)
}

func nullStrVal(v sql.NullString) any {
	if !v.Valid {
		return nil
	}
	return v.String
}

func (s *Server) handleHotspotSetEnabled(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	id := strField(obj, "id")
	enabled := obj["enabled"] == true
	enabledInt := 0
	if enabled {
		enabledInt = 1
	}
	if _, err := s.Store.DB.Exec(`UPDATE news_feeds SET enabled = ? WHERE id = ?`, enabledInt, id); err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	writeOK(w, map[string]any{"id": id, "enabled": enabled})
}

func (s *Server) handleHotspotItems(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	sourceKey := strField(obj, "sourceKey")
	keyword := strings.ToLower(strings.TrimSpace(strField(obj, "keyword")))
	limit := 100
	if v, ok := obj["limit"].(float64); ok && v > 0 {
		limit = int(v)
		if limit > 500 {
			limit = 500
		}
	}
	items, err := s.listNewsItems(map[string]any{"limit": float64(1000)})
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	out := []NewsItem{}
	for _, item := range items {
		if !strings.HasPrefix(item.Category, "hotspot-") {
			continue
		}
		if sourceKey != "" && item.Category != "hotspot-"+sourceKey {
			continue
		}
		if keyword != "" && !strings.Contains(strings.ToLower(item.Title+" "+item.Summary), keyword) {
			continue
		}
		out = append(out, item)
		if len(out) >= limit {
			break
		}
	}
	writeOK(w, out)
}

func (s *Server) handleHotspotRefresh(w http.ResponseWriter, args []json.RawMessage) {
	if err := s.ensureHotspotSources(); err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	obj := argObject(args, 0)
	var onlyKeys map[string]bool
	if raw, ok := obj["keys"].([]any); ok && len(raw) > 0 {
		onlyKeys = map[string]bool{}
		for _, v := range raw {
			if str, ok := v.(string); ok {
				onlyKeys[str] = true
			}
		}
	}
	// load enabled feeds for hotspot categories
	rows, err := s.Store.DB.Query(
		`SELECT id, name, url, category FROM news_feeds WHERE category LIKE 'hotspot-%' AND enabled = 1`)
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	type feedBrief struct{ id, name, url, category string }
	feeds := []feedBrief{}
	for rows.Next() {
		var f feedBrief
		if rows.Scan(&f.id, &f.name, &f.url, &f.category) == nil {
			key := strings.TrimPrefix(f.category, "hotspot-")
			if onlyKeys == nil || onlyKeys[key] {
				feeds = append(feeds, f)
			}
		}
	}
	rows.Close()

	type outcome struct {
		feed     feedBrief
		inserted int
		errMsg   string
	}
	results := make(chan outcome, len(feeds))
	sem := make(chan struct{}, 5)
	var wg sync.WaitGroup
	for _, feed := range feeds {
		wg.Add(1)
		go func(feed feedBrief) {
			defer wg.Done()
			sem <- struct{}{}
			defer func() { <-sem }()
			inserted, errMsg := s.refreshOneHotspotSource(feed.id, feed.name, feed.url, strings.TrimPrefix(feed.category, "hotspot-"))
			results <- outcome{feed: feed, inserted: inserted, errMsg: errMsg}
		}(feed)
	}
	wg.Wait()
	close(results)
	fetched := 0
	newItems := 0
	failed := []map[string]any{}
	now := store.NowISO()
	for r := range results {
		if r.errMsg != "" {
			_, _ = s.Store.DB.Exec(`UPDATE news_feeds SET last_error = ? WHERE id = ?`, r.errMsg, r.feed.id)
			failed = append(failed, map[string]any{"feedId": r.feed.id, "name": r.feed.name, "error": r.errMsg})
			continue
		}
		_, _ = s.Store.DB.Exec(`UPDATE news_feeds SET last_fetched_at = ?, last_error = '' WHERE id = ?`, now, r.feed.id)
		fetched++
		newItems += r.inserted
	}
	writeOK(w, map[string]any{"fetchedSources": fetched, "newItems": newItems, "failed": failed})
}

func (s *Server) refreshOneHotspotSource(feedID, name, feedURL, key string) (int, string) {
	src := hotspotSourceByKey(key, feedURL)
	timeout := 8 * time.Second
	if src.TimeoutSec > 0 {
		timeout = time.Duration(src.TimeoutSec) * time.Second
	}
	ctx, cancel := context.WithTimeout(context.Background(), timeout)
	defer cancel()
	entries, err := fetchHotspotEntries(ctx, src)
	if err != nil {
		return 0, err.Error()
	}
	if len(entries) == 0 {
		return 0, "未解析到条目（源返回空）"
	}
	now := store.NowISO()
	category := "hotspot-" + key
	added := 0
	for _, entry := range entries {
		if entry.Title == "" || entry.URL == "" {
			continue
		}
		res, err := s.Store.DB.Exec(
			`INSERT OR IGNORE INTO news_items (id, feed_id, title, url, source_name, summary, category, published_at, fetched_at, is_bookmarked, first_seen_at, last_seen_at, appear_count)
			 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, 1)`,
			newUUID(), feedID, entry.Title, entry.URL, name, entry.Summary, category, now, now, now, now)
		if err == nil {
			if n, _ := res.RowsAffected(); n > 0 {
				added++
			} else {
				_, _ = s.Store.DB.Exec(
					`UPDATE news_items SET last_seen_at = ?, appear_count = appear_count + 1 WHERE url = ?`, now, entry.URL)
			}
		}
	}
	return added, ""
}

func hotspotSourceByKey(key, feedURL string) hotspotSource {
	for _, src := range hotspotSources {
		if src.Key == key {
			src.URL = feedURL
			return src
		}
	}
	return hotspotSource{Key: key, URL: feedURL, Adapter: key}
}

const hotspotUserAgent = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36"

func fetchHotspotEntries(ctx context.Context, src hotspotSource) ([]hotspotEntry, error) {
	switch src.Adapter {
	case "hackernews":
		return fetchHackerNews(ctx, src)
	case "kr36":
		return fetchKr36(ctx, src)
	case "rss":
		return fetchHotspotRSS(ctx, src)
	case "github_html":
		data, err := fetchHotspotBytes(ctx, src, "")
		if err != nil {
			return nil, err
		}
		return parseGithubTrendingHTML(string(data)), nil
	default:
		data, err := fetchHotspotBytes(ctx, src, "")
		if err != nil {
			return nil, err
		}
		return parseHotspotJSON(src.Adapter, data)
	}
}

func fetchHotspotBytes(ctx context.Context, src hotspotSource, _ string) ([]byte, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, src.URL, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("user-agent", hotspotUserAgent)
	if src.Referer != "" {
		req.Header.Set("referer", src.Referer)
	}
	if src.Key == "weibo" {
		req.Header.Set("x-requested-with", "XMLHttpRequest")
		req.Header.Set("accept", "application/json, text/plain, */*")
	}
	client := &http.Client{Timeout: 15 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	data, err := io.ReadAll(io.LimitReader(resp.Body, 5<<20))
	if err != nil {
		return nil, err
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, fmt.Errorf("HTTP %d", resp.StatusCode)
	}
	return data, nil
}

func fetchKr36(ctx context.Context, src hotspotSource) ([]hotspotEntry, error) {
	body, _ := json.Marshal(map[string]any{
		"partner_id": "web", "timestamp": time.Now().UnixMilli(),
		"param": map[string]any{"pageSize": 30, "pageEvent": 0, "siteId": 1, "platformId": 2},
	})
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, src.URL, strings.NewReader(string(body)))
	if err != nil {
		return nil, err
	}
	req.Header.Set("content-type", "application/json")
	req.Header.Set("user-agent", hotspotUserAgent)
	client := &http.Client{Timeout: 15 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	data, _ := io.ReadAll(io.LimitReader(resp.Body, 5<<20))
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, fmt.Errorf("HTTP %d", resp.StatusCode)
	}
	return parseHotspotJSON("kr36", data)
}

func fetchHotspotRSS(ctx context.Context, src hotspotSource) ([]hotspotEntry, error) {
	data, err := fetchHotspotBytes(ctx, src, "")
	if err != nil {
		return nil, err
	}
	parsed, err := parseFeedDocument(data)
	if err != nil {
		return nil, err
	}
	out := []hotspotEntry{}
	for _, e := range parsed {
		out = append(out, hotspotEntry{Title: e.Title, URL: e.URL, Summary: e.Summary})
	}
	return out, nil
}

func fetchHackerNews(ctx context.Context, src hotspotSource) ([]hotspotEntry, error) {
	client := &http.Client{Timeout: 15 * time.Second}
	req, _ := http.NewRequestWithContext(ctx, http.MethodGet, src.URL, nil)
	req.Header.Set("user-agent", hotspotUserAgent)
	resp, err := client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	data, _ := io.ReadAll(resp.Body)
	var ids []int64
	if json.Unmarshal(data, &ids) != nil {
		return nil, fmt.Errorf("HN 列表解析失败")
	}
	entries := []hotspotEntry{}
	for i, id := range ids {
		if i >= 30 {
			break
		}
		itemURL := fmt.Sprintf("https://hacker-news.firebaseio.com/v0/item/%d.json", id)
		itemReq, _ := http.NewRequestWithContext(ctx, http.MethodGet, itemURL, nil)
		itemResp, err := client.Do(itemReq)
		if err != nil {
			continue
		}
		itemData, _ := io.ReadAll(io.LimitReader(itemResp.Body, 1<<20))
		itemResp.Body.Close()
		if entry, ok := parseHackerNewsItem(itemData, i+1); ok {
			entries = append(entries, entry)
		}
	}
	return entries, nil
}

func parseHackerNewsItem(data []byte, rank int) (hotspotEntry, bool) {
	var item struct {
		Title string `json:"title"`
		URL   string `json:"url"`
		Text  string `json:"text"`
		ID    int64  `json:"id"`
	}
	if json.Unmarshal(data, &item) != nil || strings.TrimSpace(item.Title) == "" {
		return hotspotEntry{}, false
	}
	link := item.URL
	if link == "" {
		link = fmt.Sprintf("https://news.ycombinator.com/item?id=%d", item.ID)
	}
	summary := item.Text
	if len([]rune(summary)) > 300 {
		summary = truncateRunes(summary, 300)
	}
	return hotspotEntry{Title: item.Title, URL: link, Summary: summary}, true
}

func parseGithubTrendingHTML(html string) []hotspotEntry {
	articleRe := regexp.MustCompile(`(?is)<article[^>]*class="[^"]*Box-row[^"]*"[^>]*>(.*?)</article>`)
	hrefRe := regexp.MustCompile(`(?is)<h2[^>]*>.*?<a[^>]+href="([^"]+)"`)
	summaryRe := regexp.MustCompile(`(?is)<p[^>]*>(.*?)</p>`)
	starsRe := regexp.MustCompile(`(?i)([\d,]+)\s+stars?\s+(today|this week)`)
	entries := []hotspotEntry{}
	for _, match := range articleRe.FindAllStringSubmatch(html, -1) {
		block := match[1]
		hrefMatch := hrefRe.FindStringSubmatch(block)
		if hrefMatch == nil {
			continue
		}
		repo := strings.TrimPrefix(strings.TrimSpace(hrefMatch[1]), "/")
		if !regexp.MustCompile(`^[^/]+/[^/]+$`).MatchString(repo) {
			continue
		}
		summary := ""
		if sm := summaryRe.FindStringSubmatch(block); len(sm) > 1 {
			summary = strings.TrimSpace(regexp.MustCompile(`<[^>]+>`).ReplaceAllString(sm[1], " "))
			summary = regexp.MustCompile(`\s+`).ReplaceAllString(summary, " ")
		}
		hotText := ""
		if sm := starsRe.FindStringSubmatch(block); len(sm) > 1 {
			hotText = sm[1] + " stars today"
		}
		entries = append(entries, hotspotEntry{
			Title: repo, URL: "https://github.com/" + repo,
			Summary: summaryWithHot(summary, hotText),
		})
	}
	return entries
}

func summaryWithHot(summary, hot string) string {
	if hot == "" {
		return summary
	}
	if summary == "" {
		return "热度：" + hot
	}
	return summary + "（热度：" + hot + "）"
}

func recordOf(v any) map[string]any {
	if m, ok := v.(map[string]any); ok {
		return m
	}
	return map[string]any{}
}

func arrayOf(v any) []any {
	if arr, ok := v.([]any); ok {
		return arr
	}
	return []any{}
}

func textOf(v any) string {
	if s, ok := v.(string); ok {
		return s
	}
	return ""
}

func idTextOf(v any) string {
	switch n := v.(type) {
	case string:
		return n
	case float64:
		return fmt.Sprintf("%d", int64(n))
	default:
		return ""
	}
}

func numOf(v any) *int64 {
	switch n := v.(type) {
	case float64:
		iv := int64(n)
		return &iv
	case string:
		return parseMetricValue(n)
	default:
		return nil
	}
}

func searchURL(base, keyword string) string {
	return base + url.QueryEscape(keyword)
}

func parseHotspotJSON(adapter string, data []byte) ([]hotspotEntry, error) {
	var root any
	if err := json.Unmarshal(data, &root); err != nil {
		return nil, err
	}
	obj := recordOf(root)
	switch adapter {
	case "douyin":
		dataObj := recordOf(obj["data"])
		list := arrayOf(firstNonNil(dataObj["word_list"], dataObj["hot_list"], obj["word_list"]))
		return mapHotEntries(list, func(item map[string]any, i int) hotspotEntry {
			title := textOf(item["word"])
			hot := numOf(firstVal(item, "hot_value", "hot_score"))
			summary := firstText(item, "sentence_tag", "word_cover")
			return hotspotEntry{Title: title, URL: nilStr(searchURL("https://www.douyin.com/search/", title)), Summary: summaryWithHot(summary, numStr(hot))}
		}), nil
	case "bilibili_popular":
		dataObj := recordOf(obj["data"])
		list := arrayOf(dataObj["list"])
		return mapHotEntries(list, func(item map[string]any, i int) hotspotEntry {
			stat := recordOf(item["stat"])
			owner := recordOf(item["owner"])
			title := textOf(item["title"])
			bvid := textOf(item["bvid"])
			link := textOf(item["short_link_v2"])
			if link == "" && bvid != "" {
				link = "https://www.bilibili.com/video/" + bvid
			}
			summary := textOf(item["desc"])
			if summary == "" && textOf(owner["name"]) != "" {
				summary = "UP：" + textOf(owner["name"])
			}
			views := numOf(stat["view"])
			return hotspotEntry{Title: title, URL: nilStr(link), Summary: summaryWithHot(summary, numStr(views)+" 播放")}
		}), nil
	case "bilibili_search":
		list := arrayOf(obj["list"])
		return mapHotEntries(list, func(item map[string]any, i int) hotspotEntry {
			title := firstText(item, "show_name", "keyword")
			kw := firstText(item, "keyword", "show_name")
			return hotspotEntry{Title: title, URL: nilStr(searchURL("https://search.bilibili.com/all?keyword=", kw)), Summary: summaryWithHot("", numStr(numOf(item["heat_score"])))}
		}), nil
	case "weibo":
		dataObj := recordOf(obj["data"])
		list := arrayOf(dataObj["realtime"])
		entries := []hotspotEntry{}
		for _, raw := range list {
			item := recordOf(raw)
			if f, ok := item["is_ad"].(float64); ok && f == 1 {
				continue
			}
			title := firstText(item, "word", "note")
			if title == "" {
				continue
			}
			entries = append(entries, hotspotEntry{
				Title: title, URL: "https://s.weibo.com/weibo?q=" + url.QueryEscape("#"+title+"#"),
				Summary: summaryWithHot(firstText(item, "note", "word_scheme"), numStr(numOf(item["num"]))),
			})
		}
		return entries, nil
	case "zhihu":
		list := arrayOf(obj["data"])
		return mapHotEntries(list, func(item map[string]any, i int) hotspotEntry {
			target := recordOf(item["target"])
			linkObj := recordOf(target["link"])
			rawURL := firstText(target, "url")
			if rawURL == "" {
				rawURL = textOf(linkObj["url"])
			}
			link := rawURL
			if m := regexp.MustCompile(`questions/(\d+)`).FindStringSubmatch(rawURL); m != nil {
				link = "https://www.zhihu.com/question/" + m[1]
			} else if link == "" {
				if id := idTextOf(target["id"]); id != "" {
					link = "https://www.zhihu.com/question/" + id
				}
			}
			summary := firstText(target, "excerpt", "description")
			detail := textOf(item["detail_text"])
			return hotspotEntry{Title: textOf(target["title"]), URL: nilStr(link), Summary: summaryWithHot(summary, detail)}
		}), nil
	case "baidu":
		dataObj := recordOf(obj["data"])
		cards := arrayOf(dataObj["cards"])
		var list []any
		if len(cards) > 0 {
			first := recordOf(cards[0])
			outer := arrayOf(first["content"])
			if len(outer) > 0 {
				nested := arrayOf(recordOf(outer[0])["content"])
				if len(nested) > 0 {
					list = nested
				} else {
					list = outer
				}
			}
		}
		entries := []hotspotEntry{}
		for _, raw := range list {
			item := recordOf(raw)
			if item["isTop"] == true {
				continue
			}
			title := firstText(item, "word", "query")
			if title == "" {
				continue
			}
			link := textOf(item["url"])
			if link == "" {
				link = searchURL("https://www.baidu.com/s?wd=", title)
			}
			entries = append(entries, hotspotEntry{Title: title, URL: link, Summary: summaryWithHot(textOf(item["desc"]), numStr(numOf(firstVal(item, "hotScore", "hot_score"))))})
		}
		return entries, nil
	case "toutiao":
		list := arrayOf(obj["data"])
		return mapHotEntries(list, func(item map[string]any, i int) hotspotEntry {
			return hotspotEntry{Title: textOf(item["Title"]), URL: nilStr(textOf(item["Url"])), Summary: summaryWithHot(textOf(item["LabelDesc"]), numStr(numOf(item["HotValue"])))}
		}), nil
	case "kr36":
		dataObj := recordOf(obj["data"])
		list := arrayOf(dataObj["itemList"])
		return mapHotEntries(list, func(item map[string]any, i int) hotspotEntry {
			material := recordOf(item["templateMaterial"])
			title := textOf(material["widgetTitle"])
			itemID := idTextOf(material["itemId"])
			if itemID == "" {
				itemID = idTextOf(item["itemId"])
			}
			link := ""
			if itemID != "" {
				link = "https://36kr.com/newsflashes/" + itemID
			}
			summary := textOf(material["widgetContent"])
			if len([]rune(summary)) > 140 {
				summary = truncateRunes(summary, 140)
			}
			return hotspotEntry{Title: title, URL: nilStr(link), Summary: summary}
		}), nil
	case "thepaper":
		dataObj := recordOf(obj["data"])
		list := arrayOf(dataObj["hotNews"])
		return mapHotEntries(list, func(item map[string]any, i int) hotspotEntry {
			contID := idTextOf(item["contId"])
			link := ""
			if contID != "" {
				link = "https://www.thepaper.cn/newsDetail_forward_" + contID
			}
			hot := firstVal(item, "interactionNum", "praiseTimes")
			return hotspotEntry{Title: textOf(item["name"]), URL: nilStr(link), Summary: summaryWithHot(textOf(recordOf(item["nodeInfo"])["name"]), numStr(numOf(hot)))}
		}), nil
	case "juejin":
		list := arrayOf(obj["data"])
		return mapHotEntries(list, func(item map[string]any, i int) hotspotEntry {
			content := recordOf(item["content"])
			counter := recordOf(item["content_counter"])
			author := recordOf(item["author"])
			contentID := idTextOf(content["content_id"])
			link := ""
			if contentID != "" {
				link = "https://juejin.cn/post/" + contentID
			}
			hot := firstVal(counter, "hot_rank", "view")
			return hotspotEntry{Title: textOf(content["title"]), URL: nilStr(link), Summary: summaryWithHot(textOf(author["name"]), numStr(numOf(hot)))}
		}), nil
	default:
		return nil, fmt.Errorf("未知热点适配器：%s", adapter)
	}
}

func firstVal(obj map[string]any, keys ...string) any {
	for _, k := range keys {
		if v, ok := obj[k]; ok {
			return v
		}
	}
	return nil
}

func firstNonNil(values ...any) any {
	for _, v := range values {
		if v != nil {
			return v
		}
	}
	return nil
}

func firstText(obj map[string]any, keys ...string) string {
	for _, k := range keys {
		if s := textOf(obj[k]); s != "" {
			return s
		}
	}
	return ""
}

func nilStr(s string) string {
	return s
}

func numStr(v *int64) string {
	if v == nil {
		return ""
	}
	return fmt.Sprintf("%d", *v)
}

func mapHotEntries(list []any, fn func(item map[string]any, index int) hotspotEntry) []hotspotEntry {
	out := []hotspotEntry{}
	for i, raw := range list {
		entry := fn(recordOf(raw), i)
		if strings.TrimSpace(entry.Title) != "" {
			out = append(out, entry)
		}
	}
	return out
}
