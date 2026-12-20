package analytics

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"math"
	"net/url"
	"sort"
	"strings"
	"time"
	"unicode/utf8"

	"mediadesk-go/internal/corpus"
	"mediadesk-go/internal/store"
)

const hotspotWindow = 48 * time.Hour
const maxHotspots = 30

type HotspotEvidence struct {
	ID         string    `json:"id"`
	BoardID    string    `json:"boardId"`
	Board      string    `json:"board"`
	Title      string    `json:"title"`
	URL        string    `json:"url"`
	Summary    string    `json:"summary,omitempty"`
	Position   int       `json:"position"`
	ObservedAt time.Time `json:"observedAt"`
	Revision   string    `json:"revision,omitempty"`
}

type HotspotGroup struct {
	Title       string            `json:"title"`
	SourceCount int               `json:"sourceCount"`
	Heat        float64           `json:"heat"`
	Evidence    []HotspotEvidence `json:"evidence"`
}

type HotspotReport struct {
	Revision    string         `json:"revision"`
	State       string         `json:"state"`
	Actions     []string       `json:"actions"`
	Issues      []string       `json:"issues"`
	Since       time.Time      `json:"since"`
	AsOf        time.Time      `json:"asOf"`
	Boards      int            `json:"boards"`
	Total       int            `json:"total"`
	MultiSource int            `json:"multiSource"`
	Groups      []HotspotGroup `json:"groups"`
}

var ErrHotspotQuery = errors.New("筛选关键词最多 100 字。")
var ErrStaleHotspot = errors.New("这条热点已更改、过期或不可加入，请重新读取榜单。")

func selectionRevision(hit store.BoardHit) string {
	if !hit.Current || corpus.PlatformOf(hit.URL) == "" {
		return ""
	}
	key := sha256.Sum256([]byte(strings.Join([]string{hit.FeedID, hit.ID, hit.URL, hit.Title, hit.Summary}, "\x00")))
	return hex.EncodeToString(key[:])
}

func CheckHotspot(ctx context.Context, db store.HotspotReader, now time.Time, id, revision string) error {
	if id == "" || len(id) > 256 || len(revision) != 64 {
		return ErrStaleHotspot
	}
	hits, err := store.BoardHits(ctx, db, now.Add(-hotspotWindow), now, id)
	if err != nil {
		return err
	}
	for _, hit := range hits {
		if selectionRevision(hit) == revision {
			return nil
		}
	}
	return ErrStaleHotspot
}

func HotspotDigest(ctx context.Context, db store.HotspotReader, now time.Time, keyword string) (HotspotReport, error) {
	now = now.UTC().Truncate(time.Millisecond)
	report := HotspotReport{
		Revision: now.Format(time.RFC3339Nano), State: "empty", Since: now.Add(-hotspotWindow), AsOf: now,
		Actions: []string{}, Issues: []string{}, Groups: []HotspotGroup{},
	}
	keyword = strings.ToLower(strings.TrimSpace(keyword))
	if utf8.RuneCountInString(keyword) > 100 {
		return report, ErrHotspotQuery
	}
	hits, err := store.BoardHits(ctx, db, report.Since, now, "")
	if err != nil {
		return report, err
	}
	report.Groups, report.Boards = rankHotspots(hits, now, keyword)
	report.Total = len(report.Groups)
	for _, group := range report.Groups {
		if group.SourceCount > 1 {
			report.MultiSource++
		}
	}
	if report.Total > 0 {
		report.State = "ready"
	}
	if report.Total > maxHotspots {
		report.Groups = report.Groups[:maxHotspots]
		report.Issues = append(report.Issues, "仅显示前 30 组，可输入关键词缩小范围。")
	}
	for _, group := range report.Groups {
		for _, hit := range group.Evidence {
			if hit.Revision != "" {
				report.Actions = append(report.Actions, "shortlist")
				return report, nil
			}
		}
	}
	return report, nil
}

// Avoid joining short labels or collapsing numbers, questions and negations.
func headlineKey(title, link string) string {
	title = strings.ToLower(strings.Join(strings.Fields(title), " "))
	title = strings.Trim(title, "#＃ ")
	if utf8.RuneCountInString(title) < 8 {
		return "url:" + link
	}
	return "title:" + title
}

func boardOwner(category string) string {
	if category == "hotspot-bilibili_search" {
		return "hotspot-bilibili"
	}
	return category
}

func rankHotspots(hits []store.BoardHit, now time.Time, keyword string) ([]HotspotGroup, int) {
	// Newest first makes each URL anchor to one headline, without merging
	// unrelated groups through an older headline for the same URL.
	sort.SliceStable(hits, func(i, j int) bool {
		a, b := hits[i], hits[j]
		if !a.At.Equal(b.At) {
			return a.At.After(b.At)
		}
		if a.Position != b.Position {
			return a.Position < b.Position
		}
		if a.FeedID != b.FeedID {
			return a.FeedID < b.FeedID
		}
		return a.ID < b.ID
	})
	byLink := map[string]string{}
	buckets := map[string][]store.BoardHit{}
	boards := map[string]bool{}
	for _, hit := range hits {
		u, err := url.Parse(hit.URL)
		if err != nil || u.Hostname() == "" || u.User != nil || (u.Scheme != "http" && u.Scheme != "https") || strings.TrimSpace(hit.Title) == "" {
			continue
		}
		boards[hit.FeedID] = true
		link := corpus.Key(hit.URL)
		key, found := byLink[link]
		if !found {
			key = headlineKey(hit.Title, link)
			byLink[link] = key
		}
		buckets[key] = append(buckets[key], hit)
	}
	out := []HotspotGroup{}
	for _, bucket := range buckets {
		group := HotspotGroup{Title: bucket[0].Title}
		owners := map[string]bool{}
		feeds := map[string]bool{}
		matches := false
		for _, hit := range bucket {
			if feeds[hit.FeedID] {
				continue
			}
			feeds[hit.FeedID] = true
			if strings.Contains(strings.ToLower(hit.Title), keyword) {
				matches = true
			}
			owner := boardOwner(hit.Category)
			if !owners[owner] {
				owners[owner] = true
				group.Heat += math.Exp2(-now.Sub(hit.At).Hours() / 24)
			}
			group.Evidence = append(group.Evidence, HotspotEvidence{
				ID: hit.ID, BoardID: hit.FeedID, Board: hit.Name, Title: hit.Title, URL: hit.URL, Summary: hit.Summary,
				Position: hit.Position, ObservedAt: hit.At, Revision: selectionRevision(hit),
			})
		}
		if !matches {
			continue
		}
		group.SourceCount = len(owners)
		out = append(out, group)
	}
	sort.Slice(out, func(i, j int) bool {
		a, b := out[i], out[j]
		if a.Heat != b.Heat {
			return a.Heat > b.Heat
		}
		if a.SourceCount != b.SourceCount {
			return a.SourceCount > b.SourceCount
		}
		x, y := a.Evidence[0], b.Evidence[0]
		if x.Position != y.Position {
			return x.Position < y.Position
		}
		return x.ID < y.ID
	})
	for i := range out {
		out[i].Heat = math.Round(out[i].Heat*100) / 100
	}
	return out, len(boards)
}
