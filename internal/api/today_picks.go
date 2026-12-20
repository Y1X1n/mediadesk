package api

import (
	"database/sql"
	"encoding/json"
	"net/http"
	"sort"
	"time"

	"mediadesk-go/internal/corpus"
	"mediadesk-go/internal/store"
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
	rows, err := s.Store.DB.Query(
		`SELECT `+newsItemColumns+` FROM news_items
		 WHERE `+liveNewsItemFilter+` AND first_seen_at IS NOT NULL AND first_seen_at >= ?
		 ORDER BY appear_count DESC, last_seen_at DESC`, cutoff)
	if err != nil {
		s.writeErr(w, "ERR_DB", "热点候选读取失败。")
		return
	}
	for len(hotspots) < 5 && rows.Next() {
		item, err := scanNewsItem(rows)
		if err != nil {
			rows.Close()
			s.writeErr(w, "ERR_DB", "热点数据不完整。")
			return
		}
		if corpus.PlatformOf(item.URL) != "" {
			hotspots = append(hotspots, item)
		}
	}
	rows.Close()
	if rows.Err() != nil {
		s.writeErr(w, "ERR_DB", "热点候选读取失败。")
		return
	}

	// Low-fan high-view references (views/fans >= 20, views >= 10000).
	lowFanRefs, err := s.todayLowFanReferences()
	if err != nil {
		s.writeErr(w, "ERR_DB", "爆款选题读取失败。")
		return
	}

	// Outlier works across tracked creators.
	outliers := []todayOutlierWork{}
	now := time.Now()
	creatorRows, err := s.Store.DB.Query(`SELECT id, name, platform FROM tracked_creators WHERE ` + store.CreatorCanCollect + ` AND platform IN (` + store.EditorialPlatformsSQL + `)`)
	if err != nil {
		s.writeErr(w, "ERR_DB", "博主列表读取失败。")
		return
	}
	type creatorRef struct{ id, name, platform string }
	creators := []creatorRef{}
	for creatorRows.Next() {
		var c creatorRef
		if err := creatorRows.Scan(&c.id, &c.name, &c.platform); err != nil {
			creatorRows.Close()
			s.writeErr(w, "ERR_DB", "博主数据不完整。")
			return
		}
		creators = append(creators, c)
	}
	creatorRows.Close()
	if creatorRows.Err() != nil {
		s.writeErr(w, "ERR_DB", "博主列表读取失败。")
		return
	}
	for _, c := range creators {
		works, err := s.creatorWorkOutliers(c.id, c.name, c.platform, now)
		if err != nil {
			s.writeErr(w, "ERR_DB", "博主作品读取失败。")
			return
		}
		outliers = append(outliers, works...)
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

	links, err := todayLinks(s.Store.DB, hotspots, lowFanRefs, outliers)
	if err != nil {
		s.writeErr(w, "ERR_DB", "候选关联信息读取失败。")
		return
	}
	writeOK(w, map[string]any{
		"links":        links,
		"hotspots":     hotspots,
		"lowFanRefs":   lowFanRefs,
		"outlierWorks": outliers,
	})
}

func (s *Server) creatorWorkOutliers(creatorID, creatorName, platform string, now time.Time) ([]todayOutlierWork, error) {
	rows, err := s.Store.DB.Query(
		`SELECT id, title, url, views, likes, published_at FROM creator_works WHERE creator_id = ?
         AND NOT EXISTS (SELECT 1 FROM settings WHERE key=? || creator_works.id)`, creatorID, workHiddenKey)
	if err != nil {
		return nil, err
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
		if err := rows.Scan(&rw.id, &rw.title, &urlRaw, &viewsRaw, &likesRaw, &pubRaw); err != nil {
			return nil, err
		}
		rw.url = scanNullableString(urlRaw)
		if !todayWorkPlatform(platform, rw.url) {
			continue
		}
		rw.views = scanNullableInt(viewsRaw)
		rw.likes = scanNullableInt(likesRaw)
		rw.published = scanNullableString(pubRaw)
		works = append(works, rw)
		if rw.views != nil && workSettled(rw.published, now) {
			baseline = append(baseline, *rw.views)
		}
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	med := medianOf(baseline)
	if med == nil || *med <= 0 || len(baseline) < 5 {
		return nil, nil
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
	return out, nil
}

func (s *Server) todayLowFanReferences() ([]Reference, error) {
	rows, err := s.Store.DB.Query(`SELECT ` + referenceSelect + ` FROM references_items WHERE ` +
		liveReferenceFilter + ` AND status='active' AND fans > 0 AND views >= 10000
		AND (views * 1.0 / fans) >= 20 ORDER BY ` + referenceSortOrder("lowfan"))
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	result := []Reference{}
	for len(result) < 5 && rows.Next() {
		ref, err := scanReference(rows)
		if err != nil {
			return nil, err
		}
		if todayReferencePlatform(ref.Platform, ref.URL) {
			computeReferenceMetrics(&ref)
			result = append(result, ref)
		}
	}
	return result, rows.Err()
}
