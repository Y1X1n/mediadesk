package analytics

import (
	"fmt"
	"time"

	"mediadesk-go/internal/store"
)

// ImportCollectedCreatorWorks upserts collected benchmark works by
// (creator_id, platform_item_id), updating metrics on re-collection and
// syncing creator follower/total counters. Single transaction.
func (s *Service) ImportCollectedCreatorWorks(creatorID string, rows any, followers *int64, collectedAt time.Time) (count, inserted, updated int, err error) {
	var platform string
	err = s.Store.DB.QueryRow(`SELECT platform FROM tracked_creators WHERE id = ?`, creatorID).Scan(&platform)
	if err != nil {
		return 0, 0, 0, fmt.Errorf("博主不存在")
	}
	normalized, err := NormalizeCollectedWorks(rows, platform)
	if err != nil {
		return 0, 0, 0, err
	}
	if followers != nil && *followers < 0 {
		return 0, 0, 0, fmt.Errorf("粉丝数无效")
	}
	collectedISO := collectedAt.UTC().Format("2006-01-02T15:04:05.000Z")
	tx, err := s.Store.DB.Begin()
	if err != nil {
		return 0, 0, 0, err
	}
	committed := false
	defer func() {
		if !committed {
			tx.Rollback()
		}
	}()
	for _, row := range normalized {
		var existingID string
		err := tx.QueryRow(
			`SELECT id FROM creator_works WHERE creator_id = ? AND platform_item_id = ?`,
			creatorID, row.PlatformItemID).Scan(&existingID)
		if err == nil && existingID != "" {
			coverURL, durationSec := extraCoverDuration(row.Extra)
			if _, err := tx.Exec(
				`UPDATE creator_works SET title = ?, url = ?, cover_url = COALESCE(?, cover_url),
				 published_at = ?, duration_sec = COALESCE(?, duration_sec), views = ?,
				 likes = ?, collects = ?, shares = ?, comments = ?, updated_at = ?
				 WHERE creator_id = ? AND platform_item_id = ?`,
				row.Title, row.URL, coverURL, row.PublishedAt, durationSec, row.Views, row.Likes, row.Collects,
				row.Shares, row.Comments, collectedISO, creatorID, row.PlatformItemID); err != nil {
				return 0, 0, 0, err
			}
			updated++
			continue
		}
		coverURL, durationSec := extraCoverDuration(row.Extra)
		if _, err := tx.Exec(
			`INSERT INTO creator_works (id, creator_id, platform_item_id, title, url, cover_url,
			 published_at, duration_sec, views, likes, collects, shares, comments, transcript,
			 breakdown_json, created_at, updated_at)
			 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?)`,
			newUUIDString(), creatorID, row.PlatformItemID, row.Title, row.URL, coverURL, row.PublishedAt,
			durationSec, row.Views, row.Likes, row.Collects, row.Shares, row.Comments, collectedISO, collectedISO); err != nil {
			return 0, 0, 0, err
		}
		inserted++
	}
	if followers != nil {
		if _, err := tx.Exec(
			`UPDATE tracked_creators SET followers = ?, total_works = ?, last_synced_at = ?, updated_at = ? WHERE id = ?`,
			*followers, len(normalized), collectedISO, collectedISO, creatorID); err != nil {
			return 0, 0, 0, err
		}
	} else if len(normalized) > 0 {
		if _, err := tx.Exec(
			`UPDATE tracked_creators SET total_works = ?, last_synced_at = ?, updated_at = ? WHERE id = ?`,
			len(normalized), collectedISO, collectedISO, creatorID); err != nil {
			return 0, 0, 0, err
		}
	}
	if err := tx.Commit(); err != nil {
		return 0, 0, 0, err
	}
	committed = true
	return len(normalized), inserted, updated, nil
}

var _ = store.NowISO

// extraCoverDuration extracts cover URL / duration seconds persisted with a
// collected work's extra payload (keys written by collectors).
func extraCoverDuration(extra map[string]any) (*string, *int64) {
	var cover *string
	if v, ok := extra["coverUrl"].(string); ok && v != "" {
		cover = &v
	}
	var duration *int64
	switch v := extra["durationSec"].(type) {
	case float64:
		n := int64(v)
		duration = &n
	case int64:
		duration = &v
	case int:
		n := int64(v)
		duration = &n
	}
	return cover, duration
}
