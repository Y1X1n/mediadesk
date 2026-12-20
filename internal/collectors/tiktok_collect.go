package collectors

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"time"

	"mediadesk-go/internal/analytics"
	"mediadesk-go/internal/numparse"
)

type tiktokRawRow struct {
	ID            string `json:"id"`
	Title         string `json:"title"`
	URL           string `json:"url"`
	PublishedText string `json:"publishedText"`
	ViewsText     string `json:"viewsText"`
	LikesText     string `json:"likesText"`
	CommentsText  string `json:"commentsText"`
	SharesText    string `json:"sharesText"`
}

func parseTikTokDate(raw string) *string {
	text := strings.TrimSpace(raw)
	if text == "" {
		return nil
	}
	for _, layout := range []string{
		time.RFC3339,
		"2006-01-02 15:04:05",
		"2006-01-02 15:04",
		"2006-01-02",
		"Jan 2, 2006",
		"Jan 02, 2006",
		"01/02/2006",
	} {
		if t, err := time.Parse(layout, text); err == nil {
			iso := t.UTC().Format("2006-01-02T15:04:05.000Z")
			return &iso
		}
	}
	return nil
}

func normalizeTikTokRows(items []tiktokRawRow) []analytics.CollectedRow {
	out := make([]analytics.CollectedRow, 0, len(items))
	seen := map[string]bool{}
	for _, it := range items {
		id := strings.TrimSpace(it.ID)
		title := strings.TrimSpace(it.Title)
		link := strings.TrimSpace(it.URL)
		if title == "" && id == "" {
			continue
		}
		key := id
		if key == "" {
			key = link + "|" + title
		}
		if seen[key] {
			continue
		}
		seen[key] = true
		var idPtr, urlPtr *string
		if id != "" {
			idPtr = &id
		}
		if link != "" {
			urlPtr = &link
		}
		out = append(out, analytics.CollectedRow{
			ID:          idPtr,
			Title:       title,
			URL:         urlPtr,
			PublishedAt: parseTikTokDate(it.PublishedText),
			Views:       numparse.LeadingToken(it.ViewsText),
			Likes:       numparse.LeadingToken(it.LikesText),
			Comments:    numparse.LeadingToken(it.CommentsText),
			Shares:      numparse.LeadingToken(it.SharesText),
			Extra:       map[string]any{"platform": "tiktok"},
		})
	}
	return out
}

func collectTikTok(ctx context.Context, ex *executor) (analytics.CollectResultRows, error) {
	raw, err := ex.call(ctx, "readTikTokWorks")
	if err != nil {
		return analytics.CollectResultRows{}, fmt.Errorf("TikTok 后台读取失败：%w", err)
	}
	var snap struct {
		Error string         `json:"error"`
		Items []tiktokRawRow `json:"items"`
	}
	if err := json.Unmarshal(raw, &snap); err != nil {
		return analytics.CollectResultRows{}, fmt.Errorf("TikTok 后台返回格式异常")
	}
	if snap.Error != "" {
		return analytics.CollectResultRows{}, fmt.Errorf("%s", snap.Error)
	}
	return analytics.CollectResultRows{Rows: normalizeTikTokRows(snap.Items)}, nil
}
