package api

import (
	"database/sql"
	"encoding/json"
	"net/http"
	"sort"
	"time"
)

type todayOutlierWork struct {
	ID           string   `json:"id"`
	Title        string   `json:"title"`
	URL          *string  `json:"url"`
	Views        *int64   `json:"views"`
	Likes        *int64   `json:"likes"`
	PublishedAt  *string  `json:"publishedAt"`
	CreatorName  string   `json:"creatorName"`
	OutlierScore *float64 `json:"outlierScore"`
}

// handleTopicsTodayPicks aggregates today's actionable candidates:
// freshly-appearing hotspots, low-fan high-view references, and tracked
// creators' outlier works (views vs the creator's settled median).
func (s *Server) handleTopicsTodayPicks(w http.ResponseWriter, args []json.RawMessage) {
	// Hotspots first seen in the last 48h, most persistent first.
	cutoff := time.Now().Add(-48 * time.Hour).UTC().Format("2006-01-02T15:04:05.000Z")
	hotspots := []NewsItem{}
	if rows, err := s.Store.DB.Query(
		`SELECT `+newsItemColumns+` FROM news_items
		 WHERE first_seen_at IS NOT NULL AND first_seen_at >= ?
		 ORDER BY appear_count DESC, last_seen_at DESC LIMIT 5`, cutoff); err == nil {
		for rows.Next() {
			if item, serr := scanNewsItem(rows); serr == nil {
				hotspots = append(hotspots, item)
			}
		}
		rows.Close()
	}

	// Low-fan high-view references (views/fans >= 20, views >= 10000).
	lowFanRefs, err := s.queryReferencesWhere(
		"views IS NOT NULL AND fans IS NOT NULL AND fans > 0 AND views >= 10000 AND (views * 1.0 / fans) >= 20",
		nil, 5, 0, referenceSortOrder("lowfan"))
	if err != nil {
		lowFanRefs = []Reference{}
	}

	// Outlier works across tracked creators.
	outliers := []todayOutlierWork{}
	now := time.Now()
	creatorRows, err := s.Store.DB.Query(`SELECT id, name FROM tracked_creators`)
	if err == nil {
		type creatorRef struct{ id, name string }
		creators := []creatorRef{}
		for creatorRows.Next() {
			var c creatorRef
			if creatorRows.Scan(&c.id, &c.name) == nil {
				creators = append(creators, c)
			}
		}
		creatorRows.Close()
		for _, c := range creators {
			works := s.creatorWorkOutliers(c.id, c.name, now)
			outliers = append(outliers, works...)
		}
	}
	sort.Slice(outliers, func(i, j int) bool {
		left, right := 0.0, 0.0
		if outliers[i].OutlierScore != nil {
			left = *outliers[i].OutlierScore
		}
		if outliers[j].OutlierScore != nil {
			right = *outliers[j].OutlierScore
		}
		return left > right
	})
	if len(outliers) > 5 {
		outliers = outliers[:5]
	}

	writeOK(w, map[string]any{
		"hotspots":     hotspots,
		"lowFanRefs":   lowFanRefs,
		"outlierWorks": outliers,
	})
}

func (s *Server) creatorWorkOutliers(creatorID, creatorName string, now time.Time) []todayOutlierWork {
	rows, err := s.Store.DB.Query(
		`SELECT id, title, url, views, likes, published_at FROM creator_works WHERE creator_id = ?`, creatorID)
	if err != nil {
		return nil
	}
	defer rows.Close()
	type rawWork struct {
		id, title string
		url       *string
		views     *int64
		likes     *int64
		published *string
	}
	works := []rawWork{}
	baseline := []int64{}
	for rows.Next() {
		var rw rawWork
		var urlRaw, pubRaw sql.NullString
		var viewsRaw, likesRaw sql.NullInt64
		if rows.Scan(&rw.id, &rw.title, &urlRaw, &viewsRaw, &likesRaw, &pubRaw) != nil {
			continue
		}
		rw.url = scanNullableString(urlRaw)
		rw.views = scanNullableInt(viewsRaw)
		rw.likes = scanNullableInt(likesRaw)
		rw.published = scanNullableString(pubRaw)
		works = append(works, rw)
		if rw.views != nil && workSettled(rw.published, now) {
			baseline = append(baseline, *rw.views)
		}
	}
	med := medianOf(baseline)
	if med == nil || *med <= 0 || len(baseline) < 5 {
		return nil
	}
	out := []todayOutlierWork{}
	for _, rw := range works {
		if rw.views == nil {
			continue
		}
		score := float64(*rw.views) / float64(*med)
		if score < 1.5 {
			continue
		}
		if t, ok := parseWorkPublished(rw.published); ok && now.Sub(t) > 30*24*time.Hour {
			continue
		}
		out = append(out, todayOutlierWork{
			ID: rw.id, Title: rw.title, URL: rw.url, Views: rw.views, Likes: rw.likes,
			PublishedAt: rw.published, CreatorName: creatorName, OutlierScore: &score,
		})
	}
	return out
}
