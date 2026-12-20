package store

import "context"

type NewsFeed struct {
	ID            string  `json:"id"`
	Name          string  `json:"name"`
	URL           string  `json:"url"`
	Category      string  `json:"category"`
	Enabled       bool    `json:"enabled"`
	LastFetchedAt *string `json:"lastFetchedAt"`
	LastError     *string `json:"lastError"`
	CreatedAt     string  `json:"createdAt"`
}

func scanNewsFeed(row interface{ Scan(dest ...any) error }) (NewsFeed, error) {
	var f NewsFeed
	var enabled int

	err := row.Scan(&f.ID, &f.Name, &f.URL, &f.Category, &enabled, &f.LastFetchedAt, &f.LastError, &f.CreatedAt)
	if err != nil {
		return f, err
	}
	f.Enabled = enabled != 0

	return f, nil
}

const liveNewsFeedFilter = "url NOT LIKE 'https://aihot.news/import/%'"
const LiveNewsItemFilter = "(feed_id IS NULL OR feed_id IN (SELECT id FROM news_feeds WHERE " + liveNewsFeedFilter + "))"

const newsFeedColumns = `id, name, url, category, enabled, last_fetched_at, last_error, created_at`

func (s *Store) NewsFeed(id string) (NewsFeed, error) {
	return scanNewsFeed(s.DB.QueryRow(`SELECT `+newsFeedColumns+` FROM news_feeds WHERE id = ?`, id))
}

func (s *Store) NewsFeeds(ctx context.Context, enabledOnly bool) ([]NewsFeed, error) {
	query := `SELECT ` + newsFeedColumns + ` FROM news_feeds WHERE ` + liveNewsFeedFilter
	if enabledOnly {
		query += " AND enabled=1"
	}
	rows, err := s.DB.QueryContext(ctx, query+" ORDER BY created_at,id")
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []NewsFeed{}
	for rows.Next() {
		feed, err := scanNewsFeed(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, feed)
	}
	return out, rows.Err()
}

func (s *Store) FeedFailure(ctx context.Context, f NewsFeed, message string) error {
	_, err := s.DB.ExecContext(ctx, `UPDATE news_feeds SET last_error=? WHERE id=? AND url=? AND category=? AND enabled=1`, message, f.ID, f.URL, f.Category)
	return err
}
