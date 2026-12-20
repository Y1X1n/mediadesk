package editorial

import (
	"slices"
	"strings"
	"time"
)

func standout(v *int64, median *float64, n int) bool {
	return n >= 3 && v != nil && median != nil && *median > 0 && float64(*v) >= 2**median
}

func popularSource(m Source) Source {
	m.ID = "popular:" + m.ID
	m.Kind = "popular"
	return m
}

func (a *ResearchAccount) pick(rows []Source, p Profile, ids []string, manual bool) []Source {
	a.Manual = manual
	a.Selected = []string{}
	a.Suggested = []string{}
	selected := map[string]bool{}
	for _, k := range ids {
		selected[k] = true
	}
	var shares []int64
	for _, m := range rows {
		if m.Shares != nil {
			shares = append(shares, *m.Shares)
		}
	}
	a.MedianShares = middle(shares)
	var hits []Source
	for _, m := range rows {
		suggested := p.matches(m) && (standout(m.Likes, a.MedianLikes, a.LikeCount) || standout(m.Views, a.MedianViews, a.ViewCount) || standout(m.Shares, a.MedianShares, len(shares)))
		if suggested {
			a.Suggested = append(a.Suggested, m.ID)
		}
		if manual && selected[m.ID] || !manual && suggested {
			a.Selected = append(a.Selected, m.ID)
			hits = append(hits, popularSource(m))
		}
	}
	return hits
}

func (s *Service) selectVideos(t *Track, in Input) error {
	for _, r := range t.Runs {
		if r.Collecting {
			return invalid("正在同步，完成后再调整选片")
		}
	}
	board, _ := s.accountResearch(t, time.Now().UTC())
	key := in.SourceID
	if !slices.ContainsFunc(board.Accounts, func(a ResearchAccount) bool { return a.ID == key }) {
		return invalid("请选择本赛道已启用的账号")
	}
	if in.Action == "autoVideos" {
		delete(t.Picks, key)
		return nil
	}
	available := map[string]bool{}
	for _, row := range board.Rows {
		if row.AccountID == key {
			available[row.ID] = true
		}
	}
	picks := []string{}
	for _, id := range in.Works {
		if !available[id] {
			return invalid("作品已过期、重复或不属于所选账号，请刷新后重试")
		}
		delete(available, id)
		picks = append(picks, id)
	}
	if t.Picks == nil {
		t.Picks = map[string][]string{}
	}
	t.Picks[key] = picks
	return nil
}

func uniqueResearch(items []Source) []Source {
	picked := map[string]bool{}
	for _, m := range items {
		if id, ok := strings.CutPrefix(m.ID, "popular:"); ok {
			picked[id] = true
		}
	}
	return slices.DeleteFunc(items, func(m Source) bool { return picked[m.ID] })
}

func includeChosen(items []Source, board *Research, keys []string) []Source {
	wanted := map[string]bool{}
	for _, key := range keys {
		if id, ok := strings.CutPrefix(key, "popular:"); ok {
			wanted[id] = true
		}
	}
	for _, row := range board.Rows {
		if wanted[row.ID] {
			items = append(items, popularSource(row))
		}
	}
	return items
}
