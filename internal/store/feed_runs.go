package store

import (
	"context"
	"database/sql"
	"errors"
	"net/url"
	"strings"
)

type FeedRun struct {
	ID, URL, Name, Category, ETag, Modified string
	Unchanged                               bool
}
type FeedEntry struct{ ID, Title, URL, Summary, PublishedAt string }

func (s *Store) FeedValidators(id string) (string, string, error) {
	var etag, modified string
	err := s.DB.QueryRow("SELECT etag,modified FROM feed_validators WHERE feed_id=?", id).Scan(&etag, &modified)
	if errors.Is(err, sql.ErrNoRows) {
		err = nil
	}
	return etag, modified, err
}

// Commit a whole observation or none. Failed fetches must not replace the comparison window.
func (s *Store) SaveFeedRun(ctx context.Context, f FeedRun, items []FeedEntry) (int, error) {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return 0, err
	}
	defer tx.Rollback()
	now := NowISO()
	res, err := tx.ExecContext(ctx, `UPDATE news_feeds SET last_fetched_at=?,last_error='' WHERE id=? AND url=? AND enabled=1 AND category=?`, now, f.ID, f.URL, f.Category)
	if err != nil {
		return 0, err
	}
	if n, e := res.RowsAffected(); e != nil || n != 1 {
		return 0, errors.New("source changed")
	}
	if f.Unchanged {
		return 0, tx.Commit()
	}
	hot := strings.HasPrefix(f.Category, "hotspot-")
	var seq int64
	if hot {
		res, err = tx.Exec(`INSERT INTO feed_samples(feed_id,sampled_at) VALUES(?,?)`, f.ID, now)
		if err != nil {
			return 0, err
		}
		seq, err = res.LastInsertId()
	} else {
		_, err = tx.Exec(`INSERT OR REPLACE INTO feed_validators(feed_id,etag,modified) VALUES(?,?,?)`, f.ID, f.ETag, f.Modified)
	}
	if err != nil {
		return 0, err
	}
	seen := map[string]bool{}
	added := 0
	for i, e := range items {
		e.URL = strings.TrimSpace(e.URL)
		u, parseErr := url.Parse(e.URL)
		if parseErr != nil || u.Hostname() == "" || u.User != nil || (u.Scheme != "http" && u.Scheme != "https") || strings.TrimSpace(e.Title) == "" || seen[e.URL] {
			continue
		}
		seen[e.URL] = true
		if e.PublishedAt == "" {
			e.PublishedAt = now
		}
		res, err := tx.ExecContext(ctx, `INSERT INTO news_items(id,feed_id,title,url,source_name,summary,category,published_at,fetched_at,is_bookmarked,first_seen_at,last_seen_at,appear_count)
   VALUES(?,?,?,?,?,?,?,?,?,0,?,?,1) ON CONFLICT(url) DO NOTHING`, e.ID, f.ID, e.Title, e.URL, f.Name, e.Summary, f.Category, e.PublishedAt, now, now, now)
		if err != nil {
			return 0, err
		}
		n, err := res.RowsAffected()
		if err != nil {
			return 0, err
		}
		if n == 1 {
			added++
		} else {
			err = tx.QueryRow(`UPDATE news_items SET last_seen_at=?,appear_count=appear_count+1,
   title=CASE WHEN feed_id=? THEN ? ELSE title END, summary=CASE WHEN feed_id=? THEN ? ELSE summary END
   WHERE url=? RETURNING id`, now, f.ID, e.Title, f.ID, e.Summary, e.URL).Scan(&e.ID)
			if err != nil {
				return 0, err
			}
		}
		if hot {
			if _, err = tx.Exec(`INSERT INTO feed_positions(sample,item,position,title,summary) VALUES(?,?,?,?,?)`, seq, e.ID, i+1, e.Title, truncateSummary(e.Summary)); err != nil {
				return 0, err
			}
		}
	}
	if hot {
		if len(seen) == 0 {
			return 0, errors.New("empty observation")
		}
		_, err = tx.Exec(`DELETE FROM feed_samples WHERE feed_id=? AND seq NOT IN (SELECT seq FROM feed_samples WHERE feed_id=? ORDER BY seq DESC LIMIT 32)`, f.ID, f.ID)
		if err != nil {
			return 0, err
		}
	}
	if err = tx.Commit(); err != nil {
		return 0, err
	}
	return added, nil
}

type FeedPoint struct {
	At       string `json:"at"`
	Position int    `json:"position"`
}
type FeedObservation struct {
	ID, Title, URL, Summary string
	Points                  []FeedPoint
}

func (s *Store) FeedHistory(ctx context.Context, feed string) ([]FeedObservation, []string, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT s.seq,s.sampled_at,p.position,n.id,COALESCE(NULLIF(p.title,''),n.title),n.url,p.summary
 FROM feed_samples s JOIN feed_positions p ON p.sample=s.seq JOIN news_items n ON p.item=n.id
 WHERE s.feed_id=? ORDER BY s.seq DESC,p.position`, feed)
	if err != nil {
		return nil, nil, err
	}
	defer rows.Close()
	out := []FeedObservation{}
	index := map[string]int{}
	times := []string{}
	var last int64
	for rows.Next() {
		var r FeedObservation
		var p FeedPoint
		var seq int64
		if err = rows.Scan(&seq, &p.At, &p.Position, &r.ID, &r.Title, &r.URL, &r.Summary); err != nil {
			return nil, nil, err
		}
		if last != seq {
			last = seq
			times = append(times, p.At)
		}
		i, ok := index[r.ID]
		if !ok {
			if len(times) > 2 {
				continue
			}
			i = len(out)
			index[r.ID] = i
			r.Points = make([]FeedPoint, 32)
			out = append(out, r)
		}
		if len(times) <= 32 {
			out[i].Points[len(times)-1] = p
		}
	}
	for i := range out {
		out[i].Points = out[i].Points[:min(len(times), 32)]
	}
	return out, times, rows.Err()
}
