package analytics

import (
	"database/sql"
	"fmt"
	"strings"
	"time"

	"mediadesk-go/internal/store"
)

type CollectionDue struct {
	ChannelAccountID string   `json:"channelAccountId"`
	Platform         string   `json:"platform"`
	HandleName       string   `json:"handleName"`
	Reasons          []string `json:"reasons"`
}

func (s *Service) GetCollectionDueList(now time.Time) ([]CollectionDue, error) {
	type channelRow struct {
		ID, Platform, HandleName string
	}
	rows, err := s.Store.DB.Query(`SELECT id, platform, handle_name FROM channel_accounts ORDER BY created_at`)
	if err != nil {
		return nil, err
	}
	channels := []channelRow{}
	for rows.Next() {
		var c channelRow
		if err := rows.Scan(&c.ID, &c.Platform, &c.HandleName); err != nil {
			rows.Close()
			return nil, err
		}
		channels = append(channels, c)
	}
	rows.Close()
	today := store.LocalDateString(now)
	due := []CollectionDue{}
	for _, ch := range channels {
		reasons := []string{}
		state := s.GetCollectionState(ch.ID)
		syncedDay := ""
		if state.SyncedAt != nil {
			if t, err := time.Parse(time.RFC3339Nano, *state.SyncedAt); err == nil {
				syncedDay = store.LocalDateString(t)
			}
		}
		if syncedDay != today {
			reasons = append(reasons, "account-works")
		}
		var followerCount int
		_ = s.Store.DB.QueryRow(
			`SELECT COUNT(*) FROM followers_daily WHERE channel_account_id = ? AND day = ?`,
			ch.ID, today).Scan(&followerCount)
		if followerCount == 0 {
			reasons = append(reasons, "followers")
		}
		recentRows, err := s.Store.DB.Query(
			`SELECT platform_item_id FROM channel_works
			 WHERE channel_account_id = ? AND published_at IS NOT NULL
			   AND published_at >= ? AND published_at <= ?
			 ORDER BY published_at DESC`,
			ch.ID, now.Add(-72*time.Hour).UTC().Format("2006-01-02T15:04:05.000Z"), now.UTC().Format("2006-01-02T15:04:05.000Z"))
		if err == nil {
			itemIDs := []string{}
			for recentRows.Next() {
				var itemID sql.NullString
				if recentRows.Scan(&itemID) == nil && itemID.Valid {
					itemIDs = append(itemIDs, itemID.String)
				}
			}
			recentRows.Close()
			for _, itemID := range itemIDs {
				var collectedAt sql.NullString
				err := s.Store.DB.QueryRow(
					`SELECT collected_at FROM work_metric_snapshots
					 WHERE channel_account_id = ? AND platform_item_id = ?
					 ORDER BY stat_date DESC LIMIT 1`, ch.ID, itemID).Scan(&collectedAt)
				stale := true
				if err == nil && collectedAt.Valid {
					if ct, err := time.Parse(time.RFC3339Nano, collectedAt.String); err == nil {
						stale = now.Sub(ct) > 6*time.Hour
					}
				}
				if stale {
					reasons = append(reasons, "recent-metrics")
					break
				}
			}
		}
		if len(reasons) > 0 {
			due = append(due, CollectionDue{ChannelAccountID: ch.ID, Platform: ch.Platform, HandleName: ch.HandleName, Reasons: reasons})
		}
	}
	return due, nil
}

type WeeklyChannel struct {
	Platform        string   `json:"platform"`
	HandleName      string   `json:"handleName"`
	ViewsGain       int64    `json:"viewsGain"`
	FansGain        *int64   `json:"fansGain"`
	PublishedTitles []string `json:"publishedTitles"`
}

type WeeklySummary struct {
	From           string          `json:"from"`
	To             string          `json:"to"`
	TotalViewsGain int64           `json:"totalViewsGain"`
	TotalFansGain  int64           `json:"totalFansGain"`
	PublishedCount int             `json:"publishedCount"`
	TopWork        *WeeklyTopWork  `json:"topWork"`
	Channels       []WeeklyChannel `json:"channels"`
}

type WeeklyTopWork struct {
	Title string `json:"title"`
	Gain  int64  `json:"gain"`
}

func (s *Service) GetWeeklySummary(now time.Time) (WeeklySummary, error) {
	dayStart := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, now.Location())
	dow := (int(dayStart.Weekday()) + 6) % 7
	thisMonday := dayStart.AddDate(0, 0, -dow)
	from := thisMonday.AddDate(0, 0, -7)
	to := thisMonday.Add(-time.Second)
	fansAt := func(channelID, day string) *int64 {
		var total sql.NullInt64
		err := s.Store.DB.QueryRow(
			`SELECT total FROM followers_daily WHERE channel_account_id = ? AND day <= ? ORDER BY day DESC LIMIT 1`,
			channelID, day).Scan(&total)
		if err != nil || !total.Valid {
			return nil
		}
		return &total.Int64
	}
	channelRows, err := s.Store.DB.Query(`SELECT id, platform, handle_name FROM channel_accounts ORDER BY created_at`)
	if err != nil {
		return WeeklySummary{}, err
	}
	type chInfo struct{ id, platform, handle string }
	channelsInfo := []chInfo{}
	for channelRows.Next() {
		var c chInfo
		if err := channelRows.Scan(&c.id, &c.platform, &c.handle); err != nil {
			channelRows.Close()
			return WeeklySummary{}, err
		}
		channelsInfo = append(channelsInfo, c)
	}
	channelRows.Close()

	summary := WeeklySummary{From: store.LocalDateString(from), To: store.LocalDateString(to)}
	var bestGain int64
	for _, ch := range channelsInfo {
		wc := WeeklyChannel{Platform: ch.platform, HandleName: ch.handle, PublishedTitles: []string{}}
		workRows, err := s.Store.DB.Query(
			`SELECT platform_item_id, title, published_at FROM channel_works
			 WHERE channel_account_id = ? AND published_at IS NOT NULL AND published_at <= ?`,
			ch.id, to.UTC().Format("2006-01-02T15:04:05.000Z"))
		if err != nil {
			return summary, err
		}
		type workInfo struct {
			itemID, title, published string
		}
		works := []workInfo{}
		for workRows.Next() {
			var w workInfo
			var itemID sql.NullString
			if err := workRows.Scan(&itemID, &w.title, &w.published); err != nil {
				workRows.Close()
				return summary, err
			}
			if itemID.Valid {
				w.itemID = itemID.String
				works = append(works, w)
			}
		}
		workRows.Close()
		for _, w := range works {
			atTo := s.snapshotAt(ch.id, w.itemID, to)
			atFrom := s.snapshotAt(ch.id, w.itemID, from.Add(-time.Second))
			var gain int64
			if atTo != nil {
				gain = atTo.Views
			}
			if atFrom != nil {
				gain -= atFrom.Views
			}
			wc.ViewsGain += gain
			if gain > bestGain {
				bestGain = gain
				summary.TopWork = &WeeklyTopWork{Title: w.title, Gain: gain}
			}
			if pt, err := time.Parse(time.RFC3339Nano, w.published); err == nil && !pt.Before(from) && pt.Before(thisMonday) {
				wc.PublishedTitles = append(wc.PublishedTitles, w.title)
				summary.PublishedCount++
			}
		}
		fansFrom := fansAt(ch.id, store.LocalDateString(from.AddDate(0, 0, -1)))
		fansTo := fansAt(ch.id, store.LocalDateString(to))
		if fansFrom != nil && fansTo != nil {
			g := *fansTo - *fansFrom
			wc.FansGain = &g
			summary.TotalFansGain += g
		}
		summary.TotalViewsGain += wc.ViewsGain
		summary.Channels = append(summary.Channels, wc)
	}
	return summary, nil
}

func BuildWeeklyText(summary WeeklySummary) string {
	lines := []string{fmt.Sprintf("🗓 MediaDesk 周报｜%s ～ %s", summary.From[5:], summary.To[5:])}
	published := []string{}
	for _, c := range summary.Channels {
		published = append(published, c.PublishedTitles...)
	}
	line := fmt.Sprintf("发了 %d 条", summary.PublishedCount)
	if len(published) > 0 {
		shown := published
		if len(shown) > 6 {
			shown = shown[:6]
		}
		parts := []string{}
		for _, t := range shown {
			parts = append(parts, "「"+truncateRunes(t, 20)+"」")
		}
		line += "：" + strings.Join(parts, "、")
	}
	lines = append(lines, line)
	lines = append(lines, fmt.Sprintf("全平台新增播放 %s", fmtNum(summary.TotalViewsGain)))
	sign := ""
	if summary.TotalFansGain >= 0 {
		sign = "+"
	}
	lines = append(lines, fmt.Sprintf("各平台涨粉 %s%s", sign, fmtNum(summary.TotalFansGain)))
	lines = append(lines, "")
	sorted := append([]WeeklyChannel{}, summary.Channels...)
	for i := 0; i < len(sorted); i++ {
		for j := i + 1; j < len(sorted); j++ {
			if sorted[j].ViewsGain > sorted[i].ViewsGain {
				sorted[i], sorted[j] = sorted[j], sorted[i]
			}
		}
	}
	for _, c := range sorted {
		if c.ViewsGain == 0 && c.FansGain == nil {
			continue
		}
		text := fmt.Sprintf("%s %s：新增播放 %s", c.Platform, c.HandleName, fmtNum(c.ViewsGain))
		if c.FansGain != nil {
			s := ""
			if *c.FansGain >= 0 {
				s = "+"
			}
			text += fmt.Sprintf("｜涨粉 %s%s", s, fmtNum(*c.FansGain))
		}
		lines = append(lines, text)
	}
	if summary.TopWork != nil && summary.TopWork.Gain > 0 {
		lines = append(lines, "")
		lines = append(lines, fmt.Sprintf("这周最能打：「%s」新增 %s 播放", truncateRunes(summary.TopWork.Title, 30), fmtNum(summary.TopWork.Gain)))
	}
	return strings.Join(lines, "\n")
}
