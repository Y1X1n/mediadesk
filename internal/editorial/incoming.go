package editorial

import (
	"encoding/json"
	"errors"
	"fmt"
	"mediadesk-go/internal/corpus"
	"slices"
	"strings"
	"time"
	"unicode/utf8"
)

type incoming struct {
	Title, URL, Author, Source, PublishedAt, Summary, DescriptionZh, Description string
	Hot                                                                          json.RawMessage
	Views, Likes, Shares                                                         *int64
}
type IncomingPreview struct {
	Items      []Source `json:"items"`
	Excluded   int      `json:"excluded"`
	Duplicates int      `json:"duplicates"`
	Expired    int      `json:"expired"`
	Unmatched  int      `json:"unmatched"`
}

func decodeIncoming(data string) ([]incoming, bool, error) {
	data = strings.TrimSpace(strings.TrimPrefix(data, "\ufeff"))
	bad := errors.New("请选择非空素材清单或热榜文件，最多 500 条、800 KB")
	if len(data) == 0 || len(data) > 800000 {
		return nil, false, bad
	}
	var items []incoming
	var doc struct {
		Boards []struct {
			Name  string
			Items []incoming
		}
	}
	boards := false
	switch {
	case data[0] == '[':
		if json.Unmarshal([]byte(data), &items) != nil {
			return nil, false, bad
		}
	case json.Unmarshal([]byte(data), &doc) == nil && doc.Boards != nil:
		boards = true
		for _, b := range doc.Boards {
			for _, x := range b.Items {
				x.Author = b.Name
				if len(x.Hot) > 0 && string(x.Hot) != "null" {
					var hot string
					if json.Unmarshal(x.Hot, &hot) != nil {
						var n json.Number
						if json.Unmarshal(x.Hot, &n) == nil {
							hot = n.String()
						}
					}
					if hot != "" {
						x.Summary = strings.TrimSpace("榜单热度 " + hot + " " + x.Summary)
					}
				}
				items = append(items, x)
			}
		}
	default:
		for i, line := range strings.Split(data, "\n") {
			if strings.TrimSpace(line) == "" {
				continue
			}
			var x incoming
			if json.Unmarshal([]byte(line), &x) != nil {
				return nil, false, invalid(fmt.Sprintf("第 %d 行格式有误，请使用 JSONL 或 JSON 数组", i+1))
			}
			items = append(items, x)
		}
	}
	if len(items) == 0 || len(items) > 500 {
		return nil, false, bad
	}
	return items, boards, nil
}

func (s *Service) preview(t *Track, in Input) (IncomingPreview, error) {
	v := IncomingPreview{Items: []Source{}}
	rows, boards, err := decodeIncoming(in.Content)
	if err != nil {
		return v, err
	}
	if in.Kind != "works" && in.Kind != "news" {
		return v, invalid("请选择行业热点或账号新作")
	}
	at := time.Now().UTC()
	seen := map[string]bool{}
	existing, _, research := s.research(t)
	for _, pool := range [][]Source{t.Materials, research.Rows, existing} {
		for _, m := range pool {
			if m.URL != "" {
				seen[corpus.Key(m.URL)] = true
			}
		}
	}
	for _, x := range rows {
		m := Source{Kind: in.Kind, Title: clean(x.Title), Author: clean(x.Author), URL: clean(x.URL), Views: x.Views, Likes: x.Likes, Shares: x.Shares}
		m.Platform = corpus.PlatformOf(m.URL)
		if boards {
			m.Kind = "news"
		}
		if m.Author == "" {
			m.Author = clean(x.Source)
		}
		if !corpus.IsPlatform(m.Platform) || !slices.Contains(t.Profile.Platforms, m.Platform) || m.Title == "" || utf8.RuneCountInString(m.Title) > 260 || len(m.URL) > 4096 || len(m.Author) > 600 ||
			m.Views != nil && *m.Views < 0 || m.Likes != nil && *m.Likes < 0 || m.Shares != nil && *m.Shares < 0 {
			v.Excluded++
			continue
		}
		for _, summary := range []string{x.Summary, x.DescriptionZh, x.Description} {
			if clean(summary) != "" {
				m.Summary = clean(summary)
				break
			}
		}
		if len(m.Summary) > 12000 {
			v.Excluded++
			continue
		}
		if !t.Profile.matches(m) {
			v.Unmatched++
			continue
		}
		if x.PublishedAt != "" {
			dt, e := time.Parse(time.RFC3339Nano, x.PublishedAt)
			if e != nil || dt.After(at) || dt.Before(at.Add(-time.Duration(t.Profile.Hours)*time.Hour)) {
				v.Expired++
				continue
			}
			m.Date = dt.UTC().Format(time.RFC3339Nano)
		} else if m.Kind != "news" {
			v.Expired++
			continue
		}
		key := corpus.Key(m.URL)
		if seen[key] {
			v.Duplicates++
			continue
		}
		seen[key] = true
		m.ID = "feed-" + hash([]any{t.Profile.ID, key, m})
		m.Metric = describe(m)
		if m.Date == "" {
			m.Metric = strings.TrimSpace(m.Metric + "  导入时间，发布时间未知")
			m.ObservedOnly = true
		}
		v.Items = append(v.Items, m)
	}
	return v, nil
}

func (s *Service) ImportPreview(in Input) (IncomingPreview, error) {
	t, err := s.load(in.TrackID)
	if err != nil {
		return IncomingPreview{}, err
	}
	return s.preview(t, in)
}

func (s *Service) importSelected(t *Track, in Input) (int, error) {
	if !in.Confirmed || len(in.Works) == 0 || len(in.Works) > 100 {
		return 0, invalid("每次请选择 1 至 100 条材料")
	}
	v, err := s.preview(t, in)
	if err != nil {
		return 0, err
	}
	allowed := materialMap(v.Items)
	chosen := []Source{}
	for _, id := range in.Works {
		m, ok := allowed[id]
		if !ok {
			return 0, invalid("材料重复、过期或范围有变，请重新预览")
		}
		delete(allowed, id)
		m.CollectedAt = now()
		if m.Date == "" {
			m.Date = m.CollectedAt
		}
		chosen = append(chosen, m)
	}
	t.Materials = append(chosen, t.Materials...)
	return len(chosen), nil
}
