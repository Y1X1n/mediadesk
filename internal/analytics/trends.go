package analytics

import (
	"mediadesk-go/internal/corpus"
	"mediadesk-go/internal/store"
)

type Trend struct {
	ID       string `json:"id"`
	Title    string `json:"title"`
	Summary  string `json:"summary,omitempty"`
	URL      string `json:"url"`
	Platform string `json:"platform,omitempty"`
	Position int    `json:"position"`
	Delta    int    `json:"delta"`
	Best     int    `json:"best"`
	Samples  int    `json:"samples"`
	Change   string `json:"change"`
	History  []int  `json:"history"`
}

// Positions compare consecutive successful snapshots of a single source.
func Trends(rows []store.FeedObservation) []Trend {
	out := []Trend{}
	for _, row := range rows {
		if len(row.Points) == 0 {
			continue
		}
		item := Trend{ID: row.ID, Title: row.Title, Summary: row.Summary, URL: row.URL, Platform: corpus.PlatformOf(row.URL), Position: row.Points[0].Position, Change: "baseline"}
		for i := len(row.Points) - 1; i >= 0; i-- {
			pos := row.Points[i].Position
			item.History = append(item.History, pos)
			if pos > 0 {
				item.Samples++
				if item.Best == 0 || item.Best > pos {
					item.Best = pos
				}
			}
		}
		if len(row.Points) > 1 {
			prev := row.Points[1].Position
			switch {
			case item.Position == 0:
				item.Change = "out"
			case prev == 0 && item.Samples > 1:
				item.Change = "back"
			case prev == 0:
				item.Change = "new"
			default:
				item.Delta = prev - item.Position
				if item.Delta > 0 {
					item.Change = "up"
				} else if item.Delta < 0 {
					item.Change = "down"
				} else {
					item.Change = "same"
				}
			}
		}
		out = append(out, item)
	}
	return out
}
