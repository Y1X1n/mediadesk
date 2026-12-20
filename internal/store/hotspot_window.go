package store

import (
	"context"
	"database/sql"
	"time"
)

type HotspotReader interface {
	QueryContext(context.Context, string, ...any) (*sql.Rows, error)
}

type BoardHit struct {
	ID, FeedID, Name, Category, URL, Title, Summary string
	Position                                        int
	At                                              time.Time
	Current                                         bool
}

// A link can belong to several boards. Only its owning feed can promote
// the current item to a reference. Other boards retain their sampled title.
func BoardHits(ctx context.Context, db HotspotReader, start, end time.Time, itemID string) ([]BoardHit, error) {
	query := `WITH active AS (SELECT id, name, category FROM news_feeds
            WHERE enabled=1 AND category LIKE 'hotspot-%' AND ` + liveNewsFeedFilter + `)
        SELECT n.id, f.id, f.name, f.category, n.url, COALESCE(NULLIF(p.title,''), n.title),
            p.summary, p.position, s.sampled_at,
            COALESCE(n.feed_id=f.id AND (p.title='' OR p.title=n.title)
                AND p.summary=substr(COALESCE(n.summary,''),1,420), 0)
        FROM active f JOIN feed_samples s ON s.feed_id=f.id
        JOIN feed_positions p ON p.sample=s.seq JOIN news_items n ON n.id=p.item
        WHERE julianday(s.sampled_at) BETWEEN julianday(?) AND julianday(?)`
	args := []any{start.UTC().Format(time.RFC3339Nano), end.UTC().Format(time.RFC3339Nano)}
	if itemID != "" {
		query += " AND n.id=?"
		args = append(args, itemID)
	}
	rows, err := db.QueryContext(ctx, query+" ORDER BY s.seq DESC,p.position,n.id", args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	hits := []BoardHit{}
	seen := make(map[[2]string]bool)
	for rows.Next() {
		var hit BoardHit
		var at string
		if err := rows.Scan(&hit.ID, &hit.FeedID, &hit.Name, &hit.Category, &hit.URL, &hit.Title, &hit.Summary, &hit.Position, &at, &hit.Current); err != nil {
			return nil, err
		}
		hit.At, err = time.Parse(time.RFC3339Nano, at)
		if err != nil || hit.At.Before(start) || hit.At.After(end) {
			continue
		}
		key := [2]string{hit.FeedID, hit.ID}
		if seen[key] {
			continue
		}
		seen[key] = true
		hits = append(hits, hit)
	}
	return hits, rows.Err()
}
