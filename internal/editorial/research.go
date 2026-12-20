package editorial

import (
	"database/sql"
	"fmt"
	"mediadesk-go/internal/corpus"
	"mediadesk-go/internal/store"
	"slices"
	"strings"
	"time"
)

type Research struct {
	References map[string]string `json:"references,omitempty"`
	AsOf       string            `json:"asOf"`
	Hours      int               `json:"hours"`
	Accounts   []ResearchAccount `json:"accounts"`
	Rows       []Source          `json:"rows"`
	Notes      []string          `json:"notes"`
}

type ResearchAccount struct {
	Manual       bool     `json:"manual"`
	Selected     []string `json:"selected"`
	Suggested    []string `json:"suggested"`
	MedianShares *float64 `json:"medianShares"`
	ID           string   `json:"id"`
	Name         string   `json:"name"`
	Platform     string   `json:"platform"`
	Own          bool     `json:"own"`
	Total        int      `json:"total"`
	Dated        int      `json:"dated"`
	Recent       int      `json:"recent"`
	LastSync     string   `json:"lastSync"`
	Latest       string   `json:"latest"`
	MedianLikes  *float64 `json:"medianLikes"`
	MedianViews  *float64 `json:"medianViews"`
	TopID        string   `json:"topId"`
	ViewCount    int      `json:"viewCount"`
	LikeCount    int      `json:"likeCount"`
}

const ownSQL = `SELECT 'channel:'||w.id,w.title,
CASE WHEN json_valid(w.extra_json) THEN coalesce(json_extract(w.extra_json,'$.transcript'),'') ELSE '' END,coalesce(w.url,''),coalesce(w.published_at,''),w.views,w.likes,w.comments,w.shares,coalesce(w.collected_at,''),
CASE WHEN json_valid(w.extra_json) THEN coalesce(json_extract(w.extra_json,'$.author'),'') ELSE '' END
FROM channel_works w WHERE w.channel_account_id=? AND w.active=1 ORDER BY julianday(w.published_at) DESC,w.id`
const peerSQL = `SELECT 'creator:'||w.id,w.title,coalesce(w.transcript,''),coalesce(w.url,''),coalesce(w.published_at,''),w.views,w.likes,w.comments,w.shares,coalesce(w.collected_at,''),''
FROM creator_works w WHERE w.creator_id=? AND NOT EXISTS (SELECT 1 FROM settings WHERE key='benchmark.hidden.work.'||w.id) ORDER BY julianday(w.published_at) DESC,w.id`

func (s *Service) account(account string) (ResearchAccount, error) {
	var a ResearchAccount
	typ, key, _ := strings.Cut(account, ":")
	query := `SELECT name,platform,coalesce(last_synced_at,'') FROM tracked_creators WHERE id=? AND ` + store.CreatorCanCollect
	if typ == "channel" {
		a.Own = true
		query = `SELECT handle_name,platform,coalesce(last_synced_at,'') FROM channel_accounts WHERE id=?`
	} else if typ != "creator" {
		return a, sql.ErrNoRows
	}
	a.ID = account
	err := s.DB.QueryRow(query, key).Scan(&a.Name, &a.Platform, &a.LastSync)
	return a, err
}
func (s *Service) series(a *ResearchAccount, since, until time.Time) ([]Source, map[string]bool, error) {
	query := peerSQL
	if a.Own {
		query = ownSQL
	}
	_, key, _ := strings.Cut(a.ID, ":")
	rows, err := s.DB.Query(query, key)
	if err != nil {
		return nil, nil, err
	}
	defer rows.Close()
	batch := []Source{}
	authors := map[string]int{}
	tags := map[string]string{}
	links := map[string]string{}
	for rows.Next() {
		m := Source{Kind: "works", Platform: a.Platform, AccountID: a.ID, Author: a.Name}
		var by string
		if err = rows.Scan(&m.ID, &m.Title, &m.Text, &m.URL, &m.Date, &m.Views, &m.Likes, &m.Comments, &m.Shares, &m.CollectedAt, &by); err != nil {
			return nil, nil, err
		}
		a.Total++
		by = clean(by)
		if by != "" {
			authors[by]++
			tags[m.ID] = by
			links[m.ID] = m.URL
		}
		when, e := time.Parse(time.RFC3339Nano, m.Date)
		if e != nil || when.After(until) {
			continue
		}
		a.Dated++
		if a.Latest == "" {
			a.Latest = m.Date
		}
		if !when.Before(since) && clean(m.Title) != "" {
			if !validSource(m) {
				m.URL = ""
			}
			batch = append(batch, m)
		}
	}
	if err = rows.Err(); err != nil {
		return nil, nil, err
	}
	excluded := map[string]bool{}
	if len(authors) > 1 {
		dominant := ""
		for name, n := range authors {
			if n > a.Total/2 {
				dominant = name
			}
		}
		for id, tag := range tags {
			if tag != dominant {
				excluded[id] = true
				if links[id] != "" {
					excluded[links[id]] = true
				}
			}
		}
		batch = slices.DeleteFunc(batch, func(m Source) bool { return excluded[m.ID] })
	}
	return batch, excluded, nil
}
func countBlocked(blocked map[string]bool) int {
	n := 0
	for key := range blocked {
		if strings.HasPrefix(key, "channel:") {
			n++
		}
	}
	return n
}
func middle(ns []int64) *float64 {
	if len(ns) == 0 {
		return nil
	}
	slices.Sort(ns)
	x := (float64(ns[(len(ns)-1)/2]) + float64(ns[len(ns)/2])) / 2
	return &x
}
func describe(m Source) string {
	var parts []string
	for _, v := range []struct {
		label string
		n     *int64
	}{{"播放", m.Views}, {"点赞", m.Likes}, {"评论", m.Comments}, {"分享", m.Shares}} {
		if v.n != nil {
			parts = append(parts, fmt.Sprintf("%s %d", v.label, *v.n))
		}
	}
	return strings.Join(parts, " · ")
}
func summarize(a *ResearchAccount, rows []Source) *Source {
	var views, likes []int64
	for i, m := range rows {
		rows[i].Metric = describe(m)
		if m.Views != nil {
			views = append(views, *m.Views)
		}
		if m.Likes != nil {
			likes = append(likes, *m.Likes)
		}
	}
	a.Recent = len(rows)
	a.ViewCount, a.LikeCount = len(views), len(likes)
	a.MedianViews, a.MedianLikes = middle(views), middle(likes)
	med, label, n := a.MedianViews, "播放", len(views)
	useLikes := len(views) < 3 && len(likes) > len(views)
	if useLikes {
		med, label, n = a.MedianLikes, "点赞", len(likes)
	}
	if med == nil {
		return nil
	}
	best, idx := int64(-1), -1
	for i, m := range rows {
		v := m.Views
		if useLikes {
			v = m.Likes
		}
		if v != nil && *v > best {
			best = *v
			idx = i
		}
	}
	if idx < 0 || best <= 0 {
		return nil
	}
	a.TopID = rows[idx].ID
	note := fmt.Sprintf("同账号 %d 条可比作品中%s最高，中位数 %g", n, label, *med)
	if useLikes {
		note += "（不代表播放）"
	}
	rows[idx].Metric += " · " + note
	if n < 3 || float64(best) <= *med {
		return nil
	}
	m := rows[idx]
	m.ID = "popular:" + m.ID
	m.Kind = "popular"
	return &m
}
func (p Profile) matches(m Source) bool {
	keys := strings.FieldsFunc(strings.ToLower(p.Keywords), func(r rune) bool { return strings.ContainsRune("、，, \n", r) })
	text := strings.ToLower(m.Title + " " + m.Text + " " + m.Summary)
	return len(keys) == 0 || slices.ContainsFunc(keys, func(k string) bool { return strings.Contains(text, k) })
}

func (s *Service) accountResearch(t *Track, at time.Time) (*Research, []Source) {
	p := t.Profile
	out := &Research{AsOf: at.UTC().Format(time.RFC3339), Hours: p.Hours, Accounts: []ResearchAccount{}, Rows: []Source{}, Notes: []string{}}
	since := at.Add(-time.Duration(p.Hours) * time.Hour)
	var popular []Source
	seen := map[string]bool{}
	for _, key := range p.Accounts {
		if seen[key] {
			continue
		}
		seen[key] = true
		a, e := s.account(key)
		if e != nil {
			out.Notes = append(out.Notes, "有账号不可用，请核对来源选择")
			continue
		}
		if !corpus.IsPlatform(a.Platform) || !slices.Contains(p.Platforms, a.Platform) {
			continue
		}
		batch, blocked, e := s.series(&a, since, at)
		if e != nil {
			out.Notes = append(out.Notes, a.Name+" 数据读取失败")
			continue
		}
		if len(blocked) > 0 {
			out.Notes = append(out.Notes, fmt.Sprintf("%s 的历史记录有 %d 条作者不一致，已排除。", a.Name, countBlocked(blocked)))

		}
		if a.Total > a.Dated {
			out.Notes = append(out.Notes, fmt.Sprintf("%s 有 %d 条发布时间缺失或异常，保留在账号库。", a.Name, a.Total-a.Dated))
		}
		summarize(&a, batch)
		if a.ViewCount < a.Recent {
			out.Notes = append(out.Notes, a.Name+" 有 "+fmt.Sprint(a.Recent-a.ViewCount)+" 条缺播放量。")
		}
		out.Accounts = append(out.Accounts, a)
		out.Rows = append(out.Rows, batch...)
	}
	slices.SortStableFunc(out.Rows, func(a, b Source) int { return strings.Compare(b.Date, a.Date) })
	s.linkReferences(out, t)
	groups := map[string][]Source{}
	for _, m := range out.Rows {
		groups[m.AccountID] = append(groups[m.AccountID], m)
	}
	for i := range out.Accounts {
		a := &out.Accounts[i]
		selected, manual := t.Picks[a.ID]
		popular = append(popular, a.pick(groups[a.ID], p, selected, manual)...)
		if manual && len(selected) != len(a.Selected) {
			out.Notes = append(out.Notes, fmt.Sprintf("%s 有 %d 条已选作品不在当前可用范围，未纳入本次研究。", a.Name, len(selected)-len(a.Selected)))
		}

	}
	return out, popular
}
