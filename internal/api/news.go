package api

import (
	"context"
	"database/sql"
	"encoding/json"
	"encoding/xml"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"time"

	"mediadesk-go/internal/corpus"
	"mediadesk-go/internal/store"
)

type NewsFeed = store.NewsFeed

const liveNewsItemFilter = store.LiveNewsItemFilter

type NewsItem struct {
	ID                string  `json:"id"`
	FeedID            *string `json:"feedId"`
	Title             string  `json:"title"`
	URL               string  `json:"url"`
	SourceName        string  `json:"sourceName"`
	Summary           string  `json:"summary"`
	Category          string  `json:"category"`
	PublishedAt       string  `json:"publishedAt"`
	FetchedAt         string  `json:"fetchedAt"`
	IsBookmarked      bool    `json:"isBookmarked"`
	FirstSeenAt       *string `json:"firstSeenAt"`
	LastSeenAt        *string `json:"lastSeenAt"`
	AppearCount       int     `json:"appearCount"`
	EditorialPlatform string  `json:"editorialPlatform,omitempty"`
}

func (s *Server) getNewsFeed(id string) (NewsFeed, error) {
	return s.Store.NewsFeed(id)
}

func (s *Server) handleNewsFeeds(ctx context.Context, w http.ResponseWriter) {
	out, err := s.Store.NewsFeeds(ctx, false)
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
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
	if strings.HasPrefix(strings.ToLower(category), "hotspot-") || strings.HasPrefix(id, "hotspot-") {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "榜单来源请在榜单趋势中管理。")
		return
	}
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
	if feed, err := s.getNewsFeed(id); err == nil && strings.HasPrefix(feed.Category, "hotspot-") {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "榜单来源可在榜单趋势中停用。")
		return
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
	item.EditorialPlatform = corpus.PlatformOf(item.URL)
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
	query := `SELECT ` + newsItemColumns + ` FROM news_items WHERE ` + liveNewsItemFilter
	var args []any
	if category := strField(filter, "category"); category != "" {
		query += ` AND category = ?`
		args = append(args, category)
	}
	if filter["hotspotOnly"] == true {
		query += " AND category LIKE 'hotspot-%'"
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

func readEditorialNews(q todayReader, id string) (NewsItem, error) {
	item, err := scanNewsItem(q.QueryRow(`SELECT `+newsItemColumns+` FROM news_items WHERE id=? AND `+liveNewsItemFilter, id))
	if err == nil && item.EditorialPlatform == "" {
		return item, errTodayPlatform
	}
	return item, err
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

func (s *Server) handleNewsSendToTopic(w http.ResponseWriter, args []json.RawMessage) {
	link, err := s.useTodayPick("hotspot", argString(args, 0), false)
	if err != nil {
		s.writeTodayActionError(w, err)
		return
	}
	writeOK(w, map[string]any{"referenceId": link.ReferenceID})
}

func (s *Server) handleNewsSendToShortCopy(w http.ResponseWriter, args []json.RawMessage) {
	id := argString(args, 0)
	item, err := readEditorialNews(s.Store.DB, id)
	if errors.Is(err, errTodayPlatform) {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "这条资讯仅供浏览，不能据此新建文案项目。")
		return
	}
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
