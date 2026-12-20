package collectors

import (
	"context"
	_ "embed"
	"encoding/json"
	"fmt"
	"strings"
	"time"

	"mediadesk-go/internal/analytics"
)

type youtubeWorkRow struct {
	ID            *string `json:"id"`
	Title         string  `json:"title"`
	URL           *string `json:"url"`
	Views         string  `json:"views"`
	Likes         string  `json:"likes"`
	Comments      string  `json:"comments"`
	CoverURL      *string `json:"coverUrl"`
	PublishedText string  `json:"publishedText"`
}

func parseRelativeDate(text string, now time.Time) *string {
	text = strings.TrimSpace(text)
	if text == "" {
		return nil
	}
	for _, layout := range []string{"Jan 2, 2006", "January 2, 2006", "2006-01-02", time.RFC3339} {
		if t, err := time.Parse(layout, text); err == nil {
			s := t.UTC().Format("2006-01-02T15:04:05.000Z")
			return &s
		}
	}
	lower := strings.ToLower(text)
	numRe := mustRegexp(`(\d+)`)
	m := numRe.FindStringSubmatch(lower)
	if m == nil {
		return nil
	}
	n, _ := strconvAtoi(m[1])
	var delta time.Duration
	switch {
	case strings.Contains(lower, "hour") || strings.Contains(lower, "小时"):
		delta = time.Duration(n) * time.Hour
	case strings.Contains(lower, "day") || strings.Contains(lower, "天"):
		delta = time.Duration(n) * 24 * time.Hour
	case strings.Contains(lower, "week") || strings.Contains(lower, "周"):
		delta = time.Duration(n) * 7 * 24 * time.Hour
	case strings.Contains(lower, "month") || strings.Contains(lower, "月"):
		delta = time.Duration(n) * 30 * 24 * time.Hour
	case strings.Contains(lower, "year") || strings.Contains(lower, "年"):
		delta = time.Duration(n) * 365 * 24 * time.Hour
	default:
		return nil
	}
	s := now.Add(-delta).UTC().Format("2006-01-02T15:04:05.000Z")
	return &s
}

func strconvAtoi(s string) (int, error) {
	n := 0
	for _, r := range s {
		if r < '0' || r > '9' {
			return 0, fmt.Errorf("not a number")
		}
		n = n*10 + int(r-'0')
	}
	return n, nil
}

func CollectYoutubeWorks(ctx context.Context, driver *ChromeCdpDriver, channelUID string) (analytics.CollectResultRows, error) {
	ex := newExecutor(driver)
	if strings.TrimSpace(channelUID) != "" {
		uploadURL := "https://studio.youtube.com/channel/" + channelUID + "/videos/upload"
		if err := driver.OpenTarget(ctx, uploadURL); err != nil {
			return analytics.CollectResultRows{}, err
		}
		ex.invalidate()
	} else {
		_ = driver.Evaluate(ctx, `(location.href = location.href.replace(/(\/channel\/[^/]+).*/, '$1/videos/upload'), 1)`, nil)
		ex.invalidate()
		for poll := 0; poll < 33; poll++ {
			rawProbe, callErr := ex.call(ctx, "readYoutubeWorks")
			if callErr == nil {
				var probe struct {
					Rows []youtubeWorkRow `json:"rows"`
				}
				_ = json.Unmarshal(rawProbe, &probe)
				if len(probe.Rows) > 0 {
					break
				}
			}
			driver.Sleep(300)
		}
	}
	if err := checkHumanGate(ctx, ex); err != nil {
		return analytics.CollectResultRows{}, err
	}
	byID := map[string]analytics.CollectedRow{}
	previous := ""
	idle := 0
	for round := 0; round < 200; round++ {
		raw, err := ex.call(ctx, "readYoutubeWorks")
		if err != nil {
			return analytics.CollectResultRows{}, err
		}
		var page struct {
			Rows      []youtubeWorkRow `json:"rows"`
			Signature string           `json:"signature"`
		}
		if err := json.Unmarshal(raw, &page); err != nil {
			return analytics.CollectResultRows{}, err
		}
		for i := 0; i < 40 && len(page.Rows) == 0; i++ {
			driver.Sleep(250)
			raw, _ = ex.call(ctx, "readYoutubeWorks")
			_ = json.Unmarshal(raw, &page)
		}
		for _, r := range page.Rows {
			key := r.Title
			if r.ID != nil {
				key = *r.ID
			}
			extra := map[string]any{}
			if r.CoverURL != nil && *r.CoverURL != "" {
				extra["coverUrl"] = *r.CoverURL
			}
			byID[key] = analytics.CollectedRow{
				ID: r.ID, Title: r.Title, URL: r.URL,
				PublishedAt: parseRelativeDate(r.PublishedText, time.Now()),
				Views:       parseCountToken(r.Views), Likes: parseCountToken(r.Likes),
				Comments: parseCountToken(r.Comments), Extra: extra,
			}
		}
		sig := page.Signature
		if sig != "" && sig == previous {
			idle++
			if idle >= 3 {
				break
			}
		} else {
			idle = 0
		}
		previous = sig
		_, _ = ex.call(ctx, "scrollWorkList")
		driver.Sleep(1000)
	}
	return analytics.CollectResultRows{Rows: rowsFromMap(byID)}, nil
}

type xWorkRow struct {
	ID          *string `json:"id"`
	Title       string  `json:"title"`
	URL         *string `json:"url"`
	PublishedAt *string `json:"publishedAt"`
	Label       *string `json:"label"`
	CoverURL    *string `json:"coverUrl"`
}

func CollectXWorks(ctx context.Context, driver *ChromeCdpDriver, profileURL string) (analytics.CollectResultRows, error) {
	ex := newExecutor(driver)
	if err := driver.OpenTarget(ctx, profileURL); err != nil {
		return analytics.CollectResultRows{}, err
	}
	ex.invalidate()
	for poll := 0; poll < 20; poll++ {
		rawProbe, callErr := ex.call(ctx, "readXWorks")
		if callErr == nil {
			var probe struct {
				Rows []xWorkRow `json:"rows"`
			}
			_ = json.Unmarshal(rawProbe, &probe)
			if len(probe.Rows) > 0 {
				break
			}
		}
		driver.Sleep(300)
	}
	if err := checkHumanGate(ctx, ex); err != nil {
		return analytics.CollectResultRows{}, err
	}
	byID := map[string]analytics.CollectedRow{}
	previous := ""
	idle := 0
	for round := 0; round < 200; round++ {
		raw, err := ex.call(ctx, "readXWorks")
		if err != nil {
			return analytics.CollectResultRows{}, err
		}
		var page struct {
			Rows      []xWorkRow `json:"rows"`
			Signature string     `json:"signature"`
		}
		if err := json.Unmarshal(raw, &page); err != nil {
			return analytics.CollectResultRows{}, err
		}
		for i := 0; i < 40 && len(page.Rows) == 0; i++ {
			driver.Sleep(250)
			raw, _ = ex.call(ctx, "readXWorks")
			_ = json.Unmarshal(raw, &page)
		}
		for _, r := range page.Rows {
			views, likes, comments, favorites, shares := int64(0), int64(0), int64(0), int64(0), int64(0)
			if r.Label != nil {
				views, likes, comments, favorites, shares = parseXLabel(*r.Label)
			}
			extra := map[string]any{}
			if r.CoverURL != nil && *r.CoverURL != "" {
				extra["coverUrl"] = *r.CoverURL
			}
			key := r.Title
			if r.ID != nil {
				key = *r.ID
			}
			byID[key] = analytics.CollectedRow{
				ID: r.ID, Title: truncateRunes(r.Title, 500), URL: r.URL, PublishedAt: r.PublishedAt,
				Views: &views, Likes: &likes, Comments: &comments, Favorites: &favorites, Shares: &shares,
				Extra: extra,
			}
		}
		sig := page.Signature
		if sig != "" && sig == previous {
			idle++
			if idle >= 3 {
				break
			}
		} else {
			idle = 0
		}
		previous = sig
		_, _ = ex.call(ctx, "scrollWorkList")
		driver.Sleep(1000)
	}
	return analytics.CollectResultRows{Rows: rowsFromMap(byID)}, nil
}
