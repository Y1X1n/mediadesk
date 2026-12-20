package analytics

import (
	"database/sql"
	"fmt"
	"time"

	"mediadesk-go/internal/store"
)

type txLike interface {
	Exec(query string, args ...any) (sql.Result, error)
	QueryRow(query string, args ...any) *sql.Row
}

func recordSnapshotTx(tx txLike, channelID, statDate string, followers, newFollowers, reads, plays *int64) error {
	var existing struct {
		ID           string
		Followers    sql.NullInt64
		NewFollowers sql.NullInt64
		Reads        sql.NullInt64
		Plays        sql.NullInt64
	}
	err := tx.QueryRow(
		`SELECT id, followers, new_followers, reads, plays FROM channel_daily_snapshots
		 WHERE channel_account_id = ? AND stat_date = ?`, channelID, statDate).
		Scan(&existing.ID, &existing.Followers, &existing.NewFollowers, &existing.Reads, &existing.Plays)
	id := newUUIDString()
	if err == nil {
		id = existing.ID
	} else if err != sql.ErrNoRows {
		return err
	}
	pick := func(incoming *int64, current sql.NullInt64) any {
		if incoming != nil {
			return *incoming
		}
		if current.Valid {
			return current.Int64
		}
		return nil
	}
	_, err = tx.Exec(
		`INSERT INTO channel_daily_snapshots (id, channel_account_id, stat_date, followers, new_followers, reads, plays, created_at)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?)
		 ON CONFLICT(channel_account_id, stat_date) DO UPDATE SET
		   followers = excluded.followers, new_followers = excluded.new_followers,
		   reads = excluded.reads, plays = excluded.plays`,
		id, channelID, statDate,
		pick(followers, existing.Followers), pick(newFollowers, existing.NewFollowers),
		pick(reads, existing.Reads), pick(plays, existing.Plays), store.NowISO())
	return err
}

// RecordSnapshot merges a daily snapshot (used by followers-only paths).
func (s *Service) RecordSnapshot(channelID string, statDate string, followers, plays *int64) error {
	if statDate == "" {
		statDate = store.LocalDateString(time.Now())
	}
	if _, _, err := s.channelPlatform(channelID); err != nil {
		return err
	}
	tx, err := s.Store.DB.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if err := recordSnapshotTx(tx, channelID, statDate, followers, nil, nil, plays); err != nil {
		return err
	}
	if followers != nil {
		if _, err := tx.Exec(`UPDATE channel_accounts SET followers = ?, updated_at = ? WHERE id = ?`,
			*followers, store.NowISO(), channelID); err != nil {
			return err
		}
	}
	return tx.Commit()
}

type FollowerHistoryEntry struct {
	Day   string `json:"day"`
	Total *int64 `json:"total"`
	Net   *int64 `json:"net"`
	Gain  *int64 `json:"gain"`
	Loss  *int64 `json:"loss"`
}

type FollowerCollectResult struct {
	Total    int64                  `json:"total"`
	TodayNet *int64                 `json:"todayNet"`
	History  []FollowerHistoryEntry `json:"history"`
}

type FollowersDaily struct {
	ChannelAccountID string `json:"channelAccountId"`
	Day              string `json:"day"`
	Total            int64  `json:"total"`
	Gain             *int64 `json:"gain"`
	Loss             *int64 `json:"loss"`
	Source           string `json:"source"`
	CollectedAt      string `json:"collectedAt"`
}

// SaveFollowersDaily stores today's live total and backfills missing history
// days; net-only history is walked backwards from today's total.
func (s *Service) SaveFollowersDaily(channelID string, result FollowerCollectResult, collectedAt time.Time) (backfilled int, today string, err error) {
	if _, _, err := s.channelPlatform(channelID); err != nil {
		return 0, "", err
	}
	if result.Total < 0 {
		return 0, "", fmt.Errorf("粉丝总数无效")
	}
	history := append([]FollowerHistoryEntry{}, result.History...)
	for _, h := range history {
		if len(h.Day) != 10 {
			return 0, "", fmt.Errorf("粉丝历史日期无效：%s", h.Day)
		}
		for _, v := range []*int64{h.Total, h.Gain, h.Loss} {
			if v != nil && *v < 0 {
				return 0, "", fmt.Errorf("粉丝历史数值无效")
			}
		}
	}
	collectedISO := collectedAt.UTC().Format("2006-01-02T15:04:05.000Z")
	today = store.LocalDateString(collectedAt)
	tx, err := s.Store.DB.Begin()
	if err != nil {
		return 0, "", err
	}
	committed := false
	defer func() {
		if !committed {
			tx.Rollback()
		}
	}()
	if _, err := tx.Exec(
		`INSERT INTO followers_daily (channel_account_id, day, total, gain, loss, source, collected_at)
		 VALUES (?, ?, ?, NULL, NULL, 'live', ?)
		 ON CONFLICT(day, channel_account_id) DO UPDATE SET
		   total = excluded.total, gain = COALESCE(excluded.gain, gain),
		   loss = COALESCE(excluded.loss, loss), source = 'live', collected_at = excluded.collected_at`,
		channelID, today, result.Total, collectedISO); err != nil {
		return 0, "", err
	}
	past := []FollowerHistoryEntry{}
	for _, h := range history {
		if h.Day < today {
			past = append(past, h)
		}
	}
	sortDescByDay(past)
	if len(past) > 0 && past[0].Total == nil {
		var todayNet int64
		if result.TodayNet != nil {
			todayNet = *result.TodayNet
		}
		run := result.Total - todayNet
		for i := range past {
			v := run
			past[i].Total = &v
			if past[i].Net != nil {
				run -= *past[i].Net
			}
		}
	}
	for _, h := range past {
		if h.Total == nil {
			continue
		}
		var source string
		err := tx.QueryRow(
			`SELECT source FROM followers_daily WHERE day = ? AND channel_account_id = ?`,
			h.Day, channelID).Scan(&source)
		if err == nil && source == "live" {
			continue
		}
		var gain *int64
		if h.Gain != nil {
			gain = h.Gain
		} else if h.Net != nil && *h.Net > 0 {
			gain = h.Net
		}
		if _, err := tx.Exec(
			`INSERT INTO followers_daily (channel_account_id, day, total, gain, loss, source, collected_at)
			 VALUES (?, ?, ?, ?, ?, 'backfill', ?)
			 ON CONFLICT(day, channel_account_id) DO UPDATE SET
			   total = excluded.total, gain = COALESCE(excluded.gain, gain),
			   loss = COALESCE(excluded.loss, loss), source = excluded.source,
			   collected_at = excluded.collected_at`,
			channelID, h.Day, *h.Total, gain, h.Loss, collectedISO); err != nil {
			return 0, "", err
		}
		backfilled++
	}
	if err := recordSnapshotTx(tx, channelID, today, &result.Total, nil, nil, nil); err != nil {
		return 0, "", err
	}
	if _, err := tx.Exec(`UPDATE channel_accounts SET followers = ?, updated_at = ? WHERE id = ?`,
		result.Total, collectedISO, channelID); err != nil {
		return 0, "", err
	}
	if err := tx.Commit(); err != nil {
		return 0, "", err
	}
	committed = true
	return backfilled, today, nil
}

func sortDescByDay(entries []FollowerHistoryEntry) {
	for i := 0; i < len(entries); i++ {
		for j := i + 1; j < len(entries); j++ {
			if entries[j].Day > entries[i].Day {
				entries[i], entries[j] = entries[j], entries[i]
			}
		}
	}
}

func (s *Service) ListFollowersDaily(channelID string, limit int) ([]FollowersDaily, error) {
	if limit <= 0 {
		limit = 90
	}
	if limit > 730 {
		limit = 730
	}
	rows, err := s.Store.DB.Query(
		`SELECT channel_account_id, day, total, gain, loss, source, collected_at
		 FROM followers_daily WHERE channel_account_id = ? ORDER BY day DESC LIMIT ?`, channelID, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []FollowersDaily{}
	for rows.Next() {
		var d FollowersDaily
		var gain, loss sql.NullInt64
		if err := rows.Scan(&d.ChannelAccountID, &d.Day, &d.Total, &gain, &loss, &d.Source, &d.CollectedAt); err != nil {
			return nil, err
		}
		d.Gain = nullIntPtr(gain)
		d.Loss = nullIntPtr(loss)
		out = append(out, d)
	}
	return out, rows.Err()
}
