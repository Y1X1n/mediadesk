package analytics

import (
	"database/sql"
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
			if _, err := tx.Exec(
				`UPDATE creator_works SET title = ?, url = ?, published_at = ?, views = ?,
				 likes = ?, collects = ?, shares = ?, comments = ?, updated_at = ?
				 WHERE creator_id = ? AND platform_item_id = ?`,
				row.Title, row.URL, row.PublishedAt, row.Views, row.Likes, row.Collects,
				row.Shares, row.Comments, collectedISO, creatorID, row.PlatformItemID); err != nil {
				return 0, 0, 0, err
			}
			updated++
			continue
		}
		if _, err := tx.Exec(
			`INSERT INTO creator_works (id, creator_id, platform_item_id, title, url, cover_url,
			 published_at, duration_sec, views, likes, collects, shares, comments, transcript,
			 breakdown_json, created_at, updated_at)
			 VALUES (?, ?, ?, ?, ?, NULL, ?, NULL, ?, ?, ?, ?, ?, NULL, NULL, ?, ?)`,
			newUUIDString(), creatorID, row.PlatformItemID, row.Title, row.URL, row.PublishedAt,
			row.Views, row.Likes, row.Collects, row.Shares, row.Comments, collectedISO, collectedISO); err != nil {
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

var _ = sql.ErrNoRows
var _ = store.NowISO
