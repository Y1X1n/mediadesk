package api

import (
	"database/sql"
	"encoding/json"
	"encoding/xml"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"

	"mediadesk-go/internal/store"
)

type NewsFeed struct {
	ID            string  `json:"id"`
	Name          string  `json:"name"`
	URL           string  `json:"url"`
	Category      string  `json:"category"`
	Enabled       bool    `json:"enabled"`
	LastFetchedAt *string `json:"lastFetchedAt"`
	LastError     *string `json:"lastError"`
	CreatedAt     string  `json:"createdAt"`
}

type NewsItem struct {
	ID           string  `json:"id"`
	FeedID       *string `json:"feedId"`
	Title        string  `json:"title"`
	URL          string  `json:"url"`
	SourceName   string  `json:"sourceName"`
	Summary      string  `json:"summary"`
	Category     string  `json:"category"`
	PublishedAt  string  `json:"publishedAt"`
	FetchedAt    string  `json:"fetchedAt"`
	IsBookmarked bool    `json:"isBookmarked"`
	FirstSeenAt  *string `json:"firstSeenAt"`
	LastSeenAt   *string `json:"lastSeenAt"`
	AppearCount  int     `json:"appearCount"`
}

func scanNewsFeed(row interface{ Scan(dest ...any) error }) (NewsFeed, error) {
	var f NewsFeed
	var enabled int
	var lastFetched, lastError sql.NullString
	err := row.Scan(&f.ID, &f.Name, &f.URL, &f.Category, &enabled, &lastFetched, &lastError, &f.CreatedAt)
	if err != nil {
		return f, err
	}
	f.Enabled = enabled != 0
	f.LastFetchedAt = scanNullableString(lastFetched)
	f.LastError = scanNullableString(lastError)
	return f, nil
}

const newsFeedColumns = `id, name, url, category, enabled, last_fetched_at, last_error, created_at`

func (s *Server) getNewsFeed(id string) (NewsFeed, error) {
	return scanNewsFeed(s.Store.DB.QueryRow(`SELECT `+newsFeedColumns+` FROM news_feeds WHERE id = ?`, id))
}

func (s *Server) handleNewsFeeds(w http.ResponseWriter) {
	rows, err := s.Store.DB.Query(`SELECT ` + newsFeedColumns + ` FROM news_feeds ORDER BY created_at`)
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	defer rows.Close()
	out := []NewsFeed{}
	for rows.Next() {
		f, err := scanNewsFeed(rows)
		if err != nil {
			s.writeErr(w, "ERR_DB", err.Error())
			return
		}
		out = append(out, f)
	}
	writeOK(w, out)
}

func newsFeedRequest(raw string) (*http.Request, error) {
	req, err := http.NewRequest(http.MethodGet, raw, nil)
	if err != nil || req.URL.Hostname() == "" || (req.URL.Scheme != "http" && req.URL.Scheme != "https") {
		return nil, fmt.Errorf("请填写完整的 HTTP 或 HTTPS 订阅地址。")
	}
	return req, nil
}

func (s *Server) writeNewsFeedError(w http.ResponseWriter, id, raw string, err error) {
	// Check a duplicate only on failure, including concurrent inserts and renames.
	var duplicate bool
	if s.Store.DB.QueryRow(`SELECT EXISTS(SELECT 1 FROM news_feeds WHERE url = ? AND id <> ?)`, raw, id).Scan(&duplicate) == nil && duplicate {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "这个地址已订阅，请在订阅列表中刷新原订阅源。")
		return
	}
	s.writeErr(w, "ERR_DB", err.Error())
}

func (s *Server) handleNewsUpsertFeed(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	id := strField(obj, "id")
	name := strings.TrimSpace(strField(obj, "name"))
	url := strings.TrimSpace(strField(obj, "url"))
	if name == "" || url == "" {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "订阅源名称与地址必填。")
		return
	}
	if _, err := newsFeedRequest(url); err != nil {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", err.Error())
		return
	}
	category := strFieldDef(obj, "category", "AI资讯")
	enabled := 1
	if v, ok := obj["enabled"].(bool); ok && !v {
		enabled = 0
	}
	now := store.NowISO()
	if id != "" {
		if _, err := s.getNewsFeed(id); err == nil {
			if _, err := s.Store.DB.Exec(
				`UPDATE news_feeds SET name = ?, url = ?, category = ?, enabled = ? WHERE id = ?`,
				name, url, category, enabled, id); err != nil {
				s.writeNewsFeedError(w, id, url, err)
				return
			}
			feed, _ := s.getNewsFeed(id)
			writeOK(w, feed)
			return
		}
	} else {
		id = newUUID()
	}
	_, err := s.Store.DB.Exec(
		`INSERT INTO news_feeds (id, name, url, category, enabled, last_fetched_at, last_error, created_at) VALUES (?, ?, ?, ?, ?, NULL, NULL, ?)`,
		id, name, url, category, enabled, now)
	if err != nil {
		s.writeNewsFeedError(w, id, url, err)
		return
	}
	feed, _ := s.getNewsFeed(id)
	writeOK(w, feed)
}

func (s *Server) handleNewsDeleteFeed(w http.ResponseWriter, args []json.RawMessage) {
	id := argString(args, 0)
	if id == "" {
		if obj := argObject(args, 0); obj != nil {
			id = strField(obj, "id")
		}
	}
	if _, err := s.Store.DB.Exec(`DELETE FROM news_feeds WHERE id = ?`, id); err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	writeOK(w, map[string]any{"deleted": true})
}

func scanNewsItem(row interface{ Scan(dest ...any) error }) (NewsItem, error) {
	var item NewsItem
	var feedID, firstSeen, lastSeen sql.NullString
	var bookmarked int
	err := row.Scan(&item.ID, &feedID, &item.Title, &item.URL, &item.SourceName, &item.Summary,
		&item.Category, &item.PublishedAt, &item.FetchedAt, &bookmarked, &firstSeen, &lastSeen, &item.AppearCount)
	if err != nil {
		return item, err
	}
	item.FeedID = scanNullableString(feedID)
	item.IsBookmarked = bookmarked != 0
	item.FirstSeenAt = scanNullableString(firstSeen)
	item.LastSeenAt = scanNullableString(lastSeen)
	return item, nil
}

const newsItemColumns = `id, feed_id, title, url, source_name, summary, category, published_at, fetched_at, is_bookmarked, first_seen_at, last_seen_at, appear_count`

func (s *Server) listNewsItems(filter map[string]any) ([]NewsItem, error) {
	limit := 200
	if v, ok := filter["limit"].(float64); ok && v > 0 {
		limit = int(v)
		if limit > 1000 {
			limit = 1000
		}
	}
	keyword := strings.ToLower(strings.TrimSpace(strField(filter, "keyword")))
	query := `SELECT ` + newsItemColumns + ` FROM news_items WHERE 1=1`
	var args []any
	if category := strField(filter, "category"); category != "" {
		query += ` AND category = ?`
		args = append(args, category)
	}
	if filter["bookmarkedOnly"] == true {
		query += ` AND is_bookmarked = 1`
	}
	query += ` ORDER BY published_at DESC, fetched_at DESC, id DESC`
	// SQLite's built-in lower() is ASCII-only. For keyword searches count
	// Unicode substring matches, not the newest unfiltered rows, toward the cap.
	if keyword == "" {
		query += ` LIMIT ?`
		args = append(args, limit)
	}
	rows, err := s.Store.DB.Query(query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []NewsItem{}
	for rows.Next() {
		item, err := scanNewsItem(rows)
		if err != nil {
			return nil, err
		}
		if keyword != "" && !strings.Contains(strings.ToLower(item.Title+" "+item.Summary+" "+item.SourceName), keyword) {
			continue
		}
		out = append(out, item)
		if len(out) >= limit {
			break
		}
	}
	return out, rows.Err()
}

func (s *Server) getNewsItem(id string) (NewsItem, error) {
	return scanNewsItem(s.Store.DB.QueryRow(`SELECT `+newsItemColumns+` FROM news_items WHERE id = ?`, id))
}

func (s *Server) handleNewsItems(w http.ResponseWriter, args []json.RawMessage) {
	items, err := s.listNewsItems(argObject(args, 0))
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	writeOK(w, items)
}

func (s *Server) handleNewsToggleBookmark(w http.ResponseWriter, args []json.RawMessage) {
	id := argString(args, 0)
	if id == "" {
		id = strField(argObject(args, 0), "id")
	}
	item, err := s.getNewsItem(id)
	if err != nil {
		s.writeErr(w, "ERR_NOT_FOUND", "资讯不存在。")
		return
	}
	next := 0
	if !item.IsBookmarked {
		next = 1
	}
	if _, err := s.Store.DB.Exec(`UPDATE news_items SET is_bookmarked = ? WHERE id = ?`, next, id); err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	item.IsBookmarked = next != 0
	writeOK(w, item)
}

// ---------- RSS refresh (own minimal parser) ----------

type rssDocument struct {
	XMLName xml.Name
	Channel struct {
		XMLName xml.Name
		Items   []struct {
			Title       string `xml:"title"`
			Link        string `xml:"link"`
			Desc        string `xml:"description"`
			PubDate     string `xml:"pubDate"`
			GUID        string `xml:"guid"`
			Author      string `xml:"author"`
			SourceName  string `xml:"source"`
			Category    string `xml:"category"`
			EncodedBody string `xml:"encoded"`
		} `xml:"item"`
	} `xml:"channel"`
	// Atom fallback
	Entries []struct {
		Title   string `xml:"title"`
		Summary string `xml:"summary"`
		Content struct {
			Text string `xml:",chardata"`
		} `xml:"content"`
		Published string `xml:"published"`
		Updated   string `xml:"updated"`
		Links     []struct {
			Href string `xml:"href,attr"`
			Rel  string `xml:"rel,attr"`
		} `xml:"link"`
	} `xml:"entry"`
}

func parseFeedDate(raw string) string {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return store.NowISO()
	}
	layouts := []string{time.RFC1123Z, time.RFC1123, time.RFC822Z, time.RFC822, time.RFC3339, "2006-01-02T15:04:05Z07:00", "2006-01-02 15:04:05"}
	for _, layout := range layouts {
		if t, err := time.Parse(layout, raw); err == nil {
			return t.UTC().Format("2006-01-02T15:04:05.000Z")
		}
	}
	return raw
}

func stripTags(s string) string {
	var b strings.Builder
	inTag := false
	for _, r := range s {
		switch {
		case r == '<':
			inTag = true
		case r == '>':
			inTag = false
		case !inTag:
			b.WriteRune(r)
		}
	}
	return strings.TrimSpace(b.String())
}

type parsedNewsEntry struct {
	Title, URL, Summary, PublishedAt string
}

func parseFeedDocument(data []byte) ([]parsedNewsEntry, error) {
	var doc rssDocument
	if err := xml.Unmarshal(data, &doc); err != nil {
		return nil, fmt.Errorf("订阅内容不是有效的 XML，请检查 RSS 或 Atom 地址。")
	}
	isRSS := doc.XMLName.Local == "rss" && doc.Channel.XMLName.Local == "channel"
	isAtom := doc.XMLName.Local == "feed" && (doc.XMLName.Space == "" || doc.XMLName.Space == "http://www.w3.org/2005/Atom")
	if !isRSS && !isAtom {
		return nil, fmt.Errorf("返回的内容不是 RSS 或 Atom 订阅，请检查是否误填了网站首页。")
	}
	entries := []parsedNewsEntry{}
	for _, item := range doc.Channel.Items {
		link := strings.TrimSpace(item.Link)
		if link == "" {
			link = strings.TrimSpace(item.GUID)
		}
		if link == "" {
			continue
		}
		summary := item.Desc
		if summary == "" {
			summary = item.EncodedBody
		}
		entries = append(entries, parsedNewsEntry{
			Title: strings.TrimSpace(item.Title), URL: link,
			Summary: stripTags(summary), PublishedAt: parseFeedDate(item.PubDate),
		})
	}
	for _, entry := range doc.Entries {
		link := ""
		for _, l := range entry.Links {
			if l.Rel == "" || l.Rel == "alternate" {
				link = l.Href
				break
			}
		}
		if link == "" && len(entry.Links) > 0 {
			link = entry.Links[0].Href
		}
		if link == "" {
			continue
		}
		summary := entry.Summary
		if summary == "" {
			summary = entry.Content.Text
		}
		published := entry.Published
		if published == "" {
			published = entry.Updated
		}
		entries = append(entries, parsedNewsEntry{
			Title: strings.TrimSpace(entry.Title), URL: link,
			Summary: stripTags(summary), PublishedAt: parseFeedDate(published),
		})
	}
	return entries, nil
}

func (s *Server) handleNewsRefresh(w http.ResponseWriter, args []json.RawMessage) {
	var only map[string]bool
	if len(args) > 0 {
		var ids []string
		if json.Unmarshal(args[0], &ids) == nil && len(ids) > 0 {
			only = map[string]bool{}
			for _, id := range ids {
				only[id] = true
			}
		} else if obj := argObject(args, 0); obj != nil {
			if list, ok := obj["feedIds"].([]any); ok && len(list) > 0 {
				only = map[string]bool{}
				for _, v := range list {
					if id, ok := v.(string); ok {
						only[id] = true
					}
				}
			}
		}
	}
	rows, err := s.Store.DB.Query(`SELECT ` + newsFeedColumns + ` FROM news_feeds ORDER BY created_at`)
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	feeds := []NewsFeed{}
	for rows.Next() {
		f, err := scanNewsFeed(rows)
		if err != nil {
			rows.Close()
			s.writeErr(w, "ERR_DB", err.Error())
			return
		}
		// 热点源是 JSON/HTML 接口而非 RSS/Atom，由 hotspot.refresh 专管，这里不碰。
		if strings.HasPrefix(f.Category, "hotspot-") {
			continue
		}
		if only == nil && !f.Enabled {
			continue
		}
		if only != nil && !only[f.ID] {
			continue
		}
		feeds = append(feeds, f)
	}
	rows.Close()

	client := &http.Client{Timeout: 15 * time.Second}
	fetchedFeeds := 0
	newItems := 0
	failed := []map[string]any{}
	now := store.NowISO()
	fail := func(feed NewsFeed, msg string) {
		_, _ = s.Store.DB.Exec(`UPDATE news_feeds SET last_error = ? WHERE id = ?`, msg, feed.ID)
		failed = append(failed, map[string]any{"feedId": feed.ID, "name": feed.Name, "error": msg})
	}
	for _, feed := range feeds {
		req, err := newsFeedRequest(feed.URL)
		if err != nil {
			fail(feed, err.Error())
			continue
		}
		req.Header.Set("user-agent", "MediaDesk-Go/5.2 rss-refresh")
		resp, err := client.Do(req)
		if err != nil {
			fail(feed, err.Error())
			continue
		}
		data, readErr := io.ReadAll(io.LimitReader(resp.Body, 10<<20))
		resp.Body.Close()
		if readErr != nil || resp.StatusCode < 200 || resp.StatusCode >= 300 {
			msg := fmt.Sprintf("HTTP %d", resp.StatusCode)
			if readErr != nil {
				msg = readErr.Error()
			}
			fail(feed, msg)
			continue
		}
		entries, parseErr := parseFeedDocument(data)
		if parseErr != nil {
			fail(feed, parseErr.Error())
			continue
		}
		var saveErr error
		for _, entry := range entries {
			if entry.Title == "" {
				continue
			}
			res, execErr := s.Store.DB.Exec(
				`INSERT OR IGNORE INTO news_items (id, feed_id, title, url, source_name, summary, category, published_at, fetched_at, is_bookmarked, first_seen_at, last_seen_at, appear_count)
				 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, 1)`,
				newUUID(), feed.ID, entry.Title, entry.URL, feed.Name, entry.Summary, feed.Category, entry.PublishedAt, now, now, now)
			if execErr != nil {
				saveErr = execErr
				break
			}
			if n, _ := res.RowsAffected(); n > 0 {
				newItems++
			} else {
				_, saveErr = s.Store.DB.Exec(
					`UPDATE news_items SET last_seen_at = ?, appear_count = appear_count + 1 WHERE url = ?`, now, entry.URL)
				if saveErr != nil {
					break
				}
			}
		}
		if saveErr != nil {
			fail(feed, "部分资讯未能保存，请重试。")
			continue
		}
		if _, err := s.Store.DB.Exec(`UPDATE news_feeds SET last_fetched_at = ?, last_error = '' WHERE id = ?`, now, feed.ID); err != nil {
			fail(feed, "未能保存刷新状态，请重试。")
			continue
		}
		fetchedFeeds++
	}
	writeOK(w, map[string]any{"fetchedFeeds": fetchedFeeds, "newItems": newItems, "failed": failed})
}

func (s *Server) handleNewsSendToTopic(w http.ResponseWriter, args []json.RawMessage) {
	id := argString(args, 0)
	item, err := s.getNewsItem(id)
	if err != nil {
		s.writeErr(w, "ERR_NOT_FOUND", "资讯不存在。")
		return
	}
	var existingID string
	err = s.Store.DB.QueryRow(
		`SELECT id FROM references_items WHERE source = 'news' AND source_item_id = ?`, item.URL).Scan(&existingID)
	if err == nil {
		writeOK(w, map[string]any{"referenceId": existingID})
		return
	}
	refID := newUUID()
	now := store.NowISO()
	_, err = s.Store.DB.Exec(
		`INSERT INTO references_items (id, account_id, source, source_item_id, url, title, author, published_at, observed_at, views, likes, comments, shares, fans, content_text, is_starred, deconstruct_json, platform, category, cover_url, duration_sec, collects, status, comment_analysis_json, deep_breakdown_json, created_at, updated_at)
		 VALUES (?, NULL, 'news', ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, NULL, NULL, ?, 0, NULL, 'web', ?, NULL, NULL, NULL, 'active', NULL, NULL, ?, ?)`,
		refID, item.URL, item.URL, item.Title, item.SourceName, item.PublishedAt, now, item.Summary, item.Category, now, now)
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	writeOK(w, map[string]any{"referenceId": refID})
}

func (s *Server) handleNewsSendToShortCopy(w http.ResponseWriter, args []json.RawMessage) {
	id := argString(args, 0)
	item, err := s.getNewsItem(id)
	if err != nil {
		s.writeErr(w, "ERR_NOT_FOUND", "资讯不存在。")
		return
	}
	titleRunes := []rune(item.Title)
	if len(titleRunes) > 60 {
		titleRunes = titleRunes[:60]
	}
	project, err := s.createProjectInternal(map[string]any{
		"title": string(titleRunes), "goal": "基于资讯热点快速创作短视频口播",
		"platform": "douyin", "originMode": "news",
	})
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	content := fmt.Sprintf("# %s\n\n%s\n\n原文：%s\n", item.Title, item.Summary, item.URL)
	if _, err := s.saveScriptInternal(project.ID, content, "import", "资讯热点导入", true, nil); err != nil {
		s.writeErr(w, "ERR_IO", err.Error())
		return
	}
	writeOK(w, map[string]any{"projectId": project.ID})
}
