package store

import (
	"context"
	"strings"
)

func truncateSummary(text string) string {
	if len(text) <= 420 {
		return text
	}
	runes := []rune(text)
	return string(runes[:min(420, len(runes))])
}

type TopicTrace struct {
	FeedID   string `json:"feedId"`
	Name     string `json:"name"`
	Title    string `json:"title"`
	URL      string `json:"url"`
	LastSeen string `json:"lastSeen"`
	Best     int    `json:"best"`
	Current  int    `json:"current"`
	Matched  int    `json:"matched"`
	Total    int    `json:"total"`
}

func (s *Store) TraceTopic(ctx context.Context, keyword string) ([]TopicTrace, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT f.id,f.name,s.seq,s.sampled_at,p.position,COALESCE(NULLIF(p.title,''),n.title),n.url
 FROM feed_samples s JOIN news_feeds f ON f.id=s.feed_id JOIN feed_positions p ON p.sample=s.seq JOIN news_items n ON n.id=p.item
 WHERE f.category LIKE 'hotspot-%' ORDER BY f.id,s.seq DESC,p.position`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	keyword = strings.ToLower(strings.TrimSpace(keyword))
	result := []TopicTrace{}
	var trace TopicTrace
	var sample, hit int64
	for rows.Next() {
		var id, name, at, title, url string
		var seq int64
		var pos int
		if err := rows.Scan(&id, &name, &seq, &at, &pos, &title, &url); err != nil {
			return nil, err
		}
		if id != trace.FeedID {
			if trace.Matched > 0 {
				result = append(result, trace)
			}
			trace = TopicTrace{FeedID: id, Name: name}
		}
		if seq != sample {
			sample = seq
			trace.Total++
		}
		if seq == hit || !strings.Contains(strings.ToLower(title), keyword) {
			continue
		}
		hit = seq
		trace.Matched++
		if trace.Matched == 1 {
			trace.LastSeen = at
			trace.Title = title
			trace.URL = url
			if trace.Total == 1 {
				trace.Current = pos
			}
		}
		if trace.Best == 0 || trace.Best > pos {
			trace.Best = pos
		}
	}
	if trace.Matched > 0 {
		result = append(result, trace)
	}
	return result, rows.Err()
}
