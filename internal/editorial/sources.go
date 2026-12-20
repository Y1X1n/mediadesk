package editorial

import (
	"errors"
	"mediadesk-go/internal/corpus"
	"mediadesk-go/internal/store"
	"slices"
	"strings"
	"time"
)

var categories = []string{"news", "works", "popular"}

func validSource(m Source) bool {
	return (m.Platform == "own" && m.URL == "") || (corpus.IsPlatform(m.Platform) && (m.URL == "" || corpus.PlatformOf(m.URL) == m.Platform))
}
func canonical(text string) string { return strings.Join(strings.Fields(text), " ") }
func (t *Track) recognizeExisting(m Source) string {
	body := canonical(m.Text)
	for i, v := range t.Materials {
		if m.URL != "" && v.URL != "" && m.URL != v.URL {
			continue
		}
		if (v.Approved || v.Kind == m.Kind) && canonical(v.Text) == body {
			t.Materials[i].Approved = true
			return v.ID
		}
	}
	return ""
}
func (t *Track) add(in Input) (string, error) {
	m := in.Source
	m.Summary = ""
	m.ObservedOnly = false
	m.AccountID, m.CollectedAt = "", ""
	m.Views, m.Likes, m.Comments, m.Shares = nil, nil, nil, nil
	m.Title = strings.TrimSpace(m.Title)
	m.URL = strings.TrimSpace(m.URL)
	if !validSource(m) || !slices.Contains(categories, m.Kind) || m.Title == "" || clean(m.Text) == "" || len(m.Text) > 200000 || len([]rune(m.Title)) > 260 {
		return "", errors.New("请选择可用平台，核对链接并填写标题和原文")
	}
	if m.Approved {
		if key := t.recognizeExisting(m); key != "" {
			return key, nil
		}
	}
	m.ID = id()
	m.Date = now()
	m.Metric = ""
	for i, v := range t.Materials {
		if v.Kind == m.Kind && v.Platform == m.Platform && v.Text == m.Text && v.URL == m.URL {
			if m.Approved {
				t.Materials[i].Approved = true
			}
			return v.ID, nil
		}
	}
	t.Materials = append([]Source{m}, t.Materials...)
	return m.ID, nil
}
func (s *Service) accounts() ([]Summary, error) {
	rows, err := s.DB.Query(`SELECT 'creator:'||id, name||' · '||platform,platform FROM tracked_creators WHERE ` + store.CreatorCanCollect + ` UNION ALL SELECT 'channel:'||id,handle_name||' · '||platform,platform FROM channel_accounts`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Summary{}
	for rows.Next() {
		var a Summary
		var platform string
		if err = rows.Scan(&a.ID, &a.Name, &platform); err != nil {
			return nil, err
		}
		if corpus.IsPlatform(platform) {
			out = append(out, a)
		}
	}
	return out, rows.Err()
}

func (s *Service) collect(t *Track) ([]Source, map[string]string) {
	sources, status, _ := s.research(t)
	return sources, status
}

const newsQuery = `SELECT 'news:'||n.id,n.title,coalesce(n.summary,''),'',n.url,n.source_name,
CASE WHEN f.category LIKE 'hotspot-%' THEN coalesce(n.last_seen_at,n.fetched_at) ELSE n.published_at END AS observed,NULL,NULL
FROM news_items n JOIN news_feeds f ON f.id=n.feed_id AND f.enabled=1
LEFT JOIN feed_positions p ON p.item=n.id AND p.sample=(SELECT max(seq) FROM feed_samples WHERE feed_id=f.id)
WHERE julianday(observed)>=julianday(?) AND (f.category NOT LIKE 'hotspot-%' OR p.position IS NOT NULL)
ORDER BY observed DESC,p.position,n.id`

func (s *Service) research(t *Track) ([]Source, map[string]string, *Research) {
	p := t.Profile
	at := time.Now().UTC()
	since := at.Add(-time.Duration(p.Hours) * time.Hour)
	board, hits := s.accountResearch(t, at)
	results := []Source{}
	status := map[string]string{
		"news":    "没有符合时段与关键词的行业热点",
		"works":   "当前时段没有匹配的账号作品",
		"popular": "可在爆款视频中自行勾选本时段的作品。",
	}
	seen := map[string]bool{}
	add := func(m Source) {
		if !slices.Contains(categories, m.Kind) || seen[m.ID] || !validSource(m) {
			return
		}
		if m.Platform != "own" && !slices.Contains(p.Platforms, m.Platform) {
			return
		}
		when, e := time.Parse(time.RFC3339Nano, m.Date)
		if e != nil || when.Before(since) || when.After(at) {
			return
		}
		seen[m.ID] = true
		status[m.Kind] = ""
		results = append(results, m)
	}
	for _, m := range t.Materials {
		if m.AccountID != "" || strings.HasPrefix(m.ID, "news:") || strings.HasPrefix(m.ID, "creator:") || strings.HasPrefix(m.ID, "channel:") || strings.HasPrefix(m.ID, "popular:") {
			continue
		}
		if strings.HasPrefix(m.ID, "feed-") && !p.matches(m) {
			continue
		}
		add(m)
	}
	if len(p.Platforms) == 0 {
		return results, status, board
	}
	for _, v := range board.Rows {
		if p.matches(v) {
			add(v)
		}
	}
	for _, v := range hits {
		add(v)
	}
	load := func(k, account, query string, args ...any) {
		rows, e := s.DB.Query(query, args...)
		if e != nil {
			status[k] = "读取来源失败，请重试"
			return
		}
		defer rows.Close()
		before := len(results)
		for len(results)-before < 500 && rows.Next() {
			m := Source{Kind: k, AccountID: account}
			if e = rows.Scan(&m.ID, &m.Title, &m.Text, &m.Platform, &m.URL, &m.Author, &m.Date, &m.Views, &m.Likes); e != nil {
				status[k] = "部分记录不可用"
				continue
			}
			if m.Platform == "" {
				m.Platform = corpus.PlatformOf(m.URL)
			}
			if m.Title == "" || !p.matches(m) {
				continue
			}
			m.Metric = describe(m)
			if k == "news" && m.Author == "抖音热榜" {
				m.Metric = "榜单采集时间"
			}
			add(m)
		}
		if rows.Err() != nil {
			status[k] = "读取中断，请重试"
		}
	}
	load("news", "", newsQuery, since.Format(time.RFC3339Nano))
	if len(p.Accounts) == 0 && status["works"] != "" {
		status["works"] = "尚未选择账号"
	}
	return results, status, board
}

func materialMap(items []Source) map[string]Source {
	byID := map[string]Source{}
	for _, m := range items {
		byID[m.ID] = m
	}
	return byID
}
