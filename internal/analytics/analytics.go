// Package analytics owns channel collection persistence: per-work rows,
// daily follower totals, per-work metric snapshots, same-age reviews and
// due-list computation. Storage semantics mirror the existing workspace
// database (schema v5) so both application generations share one file.
package analytics

import (
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"sort"
	"strings"
	"time"

	"mediadesk-go/internal/store"
)

type Service struct {
	Store *store.Store
}

func New(st *store.Store) *Service { return &Service{Store: st} }

// CollectedRow is one collected work as produced by collectors or the bridge.
type CollectedRow struct {
	ID          *string        `json:"id"`
	Title       string         `json:"title"`
	URL         *string        `json:"url"`
	PublishedAt *string        `json:"publishedAt"`
	Views       *int64         `json:"views"`
	Likes       *int64         `json:"likes"`
	Comments    *int64         `json:"comments"`
	Favorites   *int64         `json:"favorites"`
	Collects    *int64         `json:"collects"`
	Shares      *int64         `json:"shares"`
	Extra       map[string]any `json:"extra"`
}

type NormalizedWork struct {
	PlatformItemID string
	Title          string
	URL            *string
	PublishedAt    *string
	Views          *int64
	Likes          *int64
	Collects       *int64
	Shares         *int64
	Comments       *int64
	Extra          map[string]any
}

func metricValue(v any, field string) (*int64, error) {
	if v == nil {
		return nil, nil
	}
	f, ok := v.(float64)
	if !ok {
		return nil, fmt.Errorf("采集指标「%s」无效", field)
	}
	if f != float64(int64(f)) || f < 0 {
		return nil, fmt.Errorf("采集指标「%s」无效", field)
	}
	n := int64(f)
	return &n, nil
}

func strPtr(v any) *string {
	if s, ok := v.(string); ok {
		return &s
	}
	return nil
}

// NormalizeCollectedWorks validates raw collected rows (from collectors or the
// extension bridge) and assigns stable IDs, synthesizing a content hash when
// the platform page exposes no unique ID (e.g. video channels list).
func NormalizeCollectedWorks(rows any, platform string) ([]NormalizedWork, error) {
	data, err := json.Marshal(rows)
	if err != nil {
		return nil, err
	}
	var rawRows []map[string]any
	if err := json.Unmarshal(data, &rawRows); err != nil {
		return nil, fmt.Errorf("作品列表格式不对")
	}
	seen := map[string]bool{}
	out := make([]NormalizedWork, 0, len(rawRows))
	for i, row := range rawRows {
		title := strings.TrimSpace(strField(row, "title"))
		if title == "" || len([]rune(title)) > 500 {
			return nil, fmt.Errorf("第 %d 条作品标题无效", i+1)
		}
		urlVal := strPtr(row["url"])
		if urlVal != nil && !strings.HasPrefix(*urlVal, "https://") {
			return nil, fmt.Errorf("第 %d 条作品链接无效", i+1)
		}
		publishedAt := strPtr(row["publishedAt"])
		if publishedAt != nil {
			if _, err := time.Parse(time.RFC3339Nano, *publishedAt); err != nil {
				return nil, fmt.Errorf("第 %d 条作品发布时间无效", i+1)
			}
		}
		var platformItemID string
		if rawID, ok := row["id"].(string); ok && strings.TrimSpace(rawID) != "" {
			if strings.ContainsAny(rawID, " \t\n") {
				return nil, fmt.Errorf("第 %d 条作品 ID 无效", i+1)
			}
			platformItemID = strings.TrimSpace(rawID)
		} else {
			urlStr := ""
			if urlVal != nil {
				urlStr = *urlVal
			}
			pubStr := ""
			if publishedAt != nil {
				pubStr = *publishedAt
			}
			sum := sha256.Sum256([]byte(platform + "|" + title + "|" + urlStr + "|" + pubStr))
			platformItemID = "h:" + hex.EncodeToString(sum[:])[:40]
		}
		if seen[platformItemID] {
			return nil, fmt.Errorf("作品信息无效或重复")
		}
		seen[platformItemID] = true
		views, err := metricValue(row["views"], "views")
		if err != nil {
			return nil, err
		}
		likes, err := metricValue(row["likes"], "likes")
		if err != nil {
			return nil, err
		}
		comments, err := metricValue(row["comments"], "comments")
		if err != nil {
			return nil, err
		}
		collects, err := metricValue(row["favorites"], "favorites")
		if err != nil {
			return nil, err
		}
		if collects == nil {
			collects, err = metricValue(row["collects"], "collects")
			if err != nil {
				return nil, err
			}
		}
		shares, err := metricValue(row["shares"], "shares")
		if err != nil {
			return nil, err
		}
		extra := map[string]any{}
		if e, ok := row["extra"].(map[string]any); ok {
			extra = e
		}
		out = append(out, NormalizedWork{
			PlatformItemID: platformItemID, Title: title, URL: urlVal, PublishedAt: publishedAt,
			Views: views, Likes: likes, Collects: collects, Shares: shares, Comments: comments, Extra: extra,
		})
	}
	return out, nil
}

func strField(obj map[string]any, key string) string {
	if v, ok := obj[key].(string); ok {
		return v
	}
	return ""
}

func (s *Service) channelPlatform(channelID string) (string, *string, error) {
	var platform string
	var uid sql.NullString
	err := s.Store.DB.QueryRow(
		`SELECT platform, platform_uid FROM channel_accounts WHERE id = ?`, channelID).Scan(&platform, &uid)
	if err != nil {
		return "", nil, fmt.Errorf("渠道账号不存在")
	}
	var uidPtr *string
	if uid.Valid {
		uidPtr = &uid.String
	}
	return platform, uidPtr, nil
}

func (s *Service) recordCollectionError(channelID string, err error) {
	msg := err.Error()
	if len(msg) > 500 {
		msg = msg[:500]
	}
	_, _ = s.Store.DB.Exec(
		`INSERT INTO channel_collection_state (channel_account_id, synced_at, count, error, followers)
		 VALUES (?, NULL, 0, ?, NULL)
		 ON CONFLICT(channel_account_id) DO UPDATE SET error = excluded.error`,
		channelID, msg)
}

// RecordChannelCollectionError exposes error-state recording for schedulers.
func (s *Service) RecordChannelCollectionError(channelID string, err error) {
	s.recordCollectionError(channelID, err)
}

func isDigits(s string) bool {
	if s == "" {
		return false
	}
	for _, r := range s {
		if r < '0' || r > '9' {
			return false
		}
	}
	return true
}

// SaveCollectedChannelWorks validates and upserts one collection batch in a
// single transaction, snapshots the day's metrics, merges the daily snapshot,
// and — on any failure — rolls back leaving previous data untouched.
func (s *Service) SaveCollectedChannelWorks(
	channelID string,
	rows any,
	followers *int64,
	uid *string,
	collectedAt time.Time,
) (count int, plays *int64, err error) {
	platform, boundUID, err := s.channelPlatform(channelID)
	if err != nil {
		return 0, nil, err
	}
	normalized, err := NormalizeCollectedWorks(rows, platform)
	if err != nil {
		s.recordCollectionError(channelID, err)
		return 0, nil, err
	}
	if uid != nil {
		if !isDigits(*uid) || len(*uid) > 20 {
			e := fmt.Errorf("平台 UID 格式无效")
			s.recordCollectionError(channelID, e)
			return 0, nil, e
		}
		if boundUID != nil && *boundUID != *uid {
			e := fmt.Errorf("登录账号与历史数据不一致，请切回原账号或新增渠道账号")
			s.recordCollectionError(channelID, e)
			return 0, nil, e
		}
	}
	if followers != nil && *followers < 0 {
		e := fmt.Errorf("粉丝数无效")
		s.recordCollectionError(channelID, e)
		return 0, nil, e
	}
	collectedISO := collectedAt.UTC().Format("2006-01-02T15:04:05.000Z")
	statDate := store.LocalDateString(collectedAt)
	if len(normalized) > 0 {
		allViews := true
		var sum int64
		for _, row := range normalized {
			if row.Views == nil {
				allViews = false
				break
			}
			sum += *row.Views
		}
		if allViews {
			plays = &sum
		}
	}

	tx, err := s.Store.DB.Begin()
	if err != nil {
		return 0, nil, err
	}
	committed := false
	defer func() {
		if !committed {
			tx.Rollback()
		}
	}()
	if uid != nil && boundUID == nil {
		if _, err := tx.Exec(`UPDATE channel_accounts SET platform_uid = ? WHERE id = ?`, *uid, channelID); err != nil {
			s.recordCollectionError(channelID, err)
			return 0, nil, err
		}
	}
	if _, err := tx.Exec(`UPDATE channel_works SET active = 0 WHERE channel_account_id = ?`, channelID); err != nil {
		s.recordCollectionError(channelID, err)
		return 0, nil, err
	}
	for _, row := range normalized {
		extraJSON, _ := json.Marshal(row.Extra)
		var existingID string
		err := tx.QueryRow(
			`SELECT id FROM channel_works WHERE channel_account_id = ? AND platform_item_id = ?`,
			channelID, row.PlatformItemID).Scan(&existingID)
		if err == nil && existingID != "" {
			if _, err := tx.Exec(
				`UPDATE channel_works SET title = ?, url = ?, published_at = ?, views = ?,
				 likes = ?, collects = ?, shares = ?, comments = ?, extra_json = ?,
				 collected_at = ?, active = 1, updated_at = ?
				 WHERE channel_account_id = ? AND platform_item_id = ?`,
				row.Title, row.URL, row.PublishedAt, row.Views, row.Likes, row.Collects,
				row.Shares, row.Comments, string(extraJSON), collectedISO, collectedISO,
				channelID, row.PlatformItemID); err != nil {
				s.recordCollectionError(channelID, err)
				return 0, nil, err
			}
		} else {
			if _, err := tx.Exec(
				`INSERT INTO channel_works (id, channel_account_id, platform_item_id, title, url,
				 published_at, views, likes, collects, shares, comments, extra_json, collected_at,
				 active, created_at, updated_at)
				 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
				newUUIDString(), channelID, row.PlatformItemID, row.Title, row.URL, row.PublishedAt,
				row.Views, row.Likes, row.Collects, row.Shares, row.Comments, string(extraJSON),
				collectedISO, collectedISO, collectedISO); err != nil {
				s.recordCollectionError(channelID, err)
				return 0, nil, err
			}
		}
		if _, err := tx.Exec(
			`INSERT INTO work_metric_snapshots (channel_account_id, platform_item_id, stat_date,
			 views, likes, collects, shares, comments, extra_json, collected_at)
			 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
			 ON CONFLICT(channel_account_id, platform_item_id, stat_date) DO UPDATE SET
			   views = excluded.views, likes = excluded.likes, collects = excluded.collects,
			   shares = excluded.shares, comments = excluded.comments,
			   extra_json = excluded.extra_json, collected_at = excluded.collected_at`,
			channelID, row.PlatformItemID, statDate, row.Views, row.Likes, row.Collects,
			row.Shares, row.Comments, string(extraJSON), collectedISO); err != nil {
			s.recordCollectionError(channelID, err)
			return 0, nil, err
		}
	}
	if _, err := tx.Exec(
		`INSERT INTO channel_collection_state (channel_account_id, synced_at, count, error, followers)
		 VALUES (?, ?, ?, '', ?)
		 ON CONFLICT(channel_account_id) DO UPDATE SET
		   synced_at = excluded.synced_at, count = excluded.count, error = '',
		   followers = COALESCE(excluded.followers, channel_collection_state.followers)`,
		channelID, collectedISO, len(normalized), followers); err != nil {
		s.recordCollectionError(channelID, err)
		return 0, nil, err
	}
	if err := recordSnapshotTx(tx, channelID, statDate, followers, nil, nil, plays); err != nil {
		s.recordCollectionError(channelID, err)
		return 0, nil, err
	}
	if followers != nil {
		if _, err := tx.Exec(`UPDATE channel_accounts SET followers = ?, updated_at = ? WHERE id = ?`,
			*followers, collectedISO, channelID); err != nil {
			s.recordCollectionError(channelID, err)
			return 0, nil, err
		}
	}
	if err := tx.Commit(); err != nil {
		s.recordCollectionError(channelID, err)
		return 0, nil, err
	}
	committed = true
	return len(normalized), plays, nil
}

func newUUIDString() string {
	b := make([]byte, 16)
	// crypto/rand via helper in this package (see uuid.go usage pattern).
	fillRandom(b)
	b[6] = (b[6] & 0x0f) | 0x40
	b[8] = (b[8] & 0x3f) | 0x80
	return fmt.Sprintf("%s-%s-%s-%s-%s",
		hex.EncodeToString(b[0:4]), hex.EncodeToString(b[4:6]),
		hex.EncodeToString(b[6:8]), hex.EncodeToString(b[8:10]),
		hex.EncodeToString(b[10:16]))
}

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

func nullIntPtr(v sql.NullInt64) *int64 {
	if !v.Valid {
		return nil
	}
	n := v.Int64
	return &n
}

type ChannelWork struct {
	ID               string         `json:"id"`
	ChannelAccountID string         `json:"channelAccountId"`
	PlatformItemID   *string        `json:"platformItemId"`
	Title            string         `json:"title"`
	URL              *string        `json:"url"`
	PublishedAt      *string        `json:"publishedAt"`
	Views            *int64         `json:"views"`
	Likes            *int64         `json:"likes"`
	Collects         *int64         `json:"collects"`
	Shares           *int64         `json:"shares"`
	Comments         *int64         `json:"comments"`
	Extra            map[string]any `json:"extra"`
	OutlierScore     *float64       `json:"outlierScore"`
	CollectedAt      string         `json:"collectedAt"`
	Active           bool           `json:"active"`
}

func scanChannelWork(row interface{ Scan(dest ...any) error }) (ChannelWork, error) {
	var w ChannelWork
	var itemID, url, published sql.NullString
	var views, likes, collects, shares, comments sql.NullInt64
	var extraRaw string
	var active int
	err := row.Scan(&w.ID, &w.ChannelAccountID, &itemID, &w.Title, &url, &published,
		&views, &likes, &collects, &shares, &comments, &extraRaw, &w.CollectedAt, &active)
	if err != nil {
		return w, err
	}
	if itemID.Valid {
		w.PlatformItemID = &itemID.String
	}
	if url.Valid {
		w.URL = &url.String
	}
	if published.Valid {
		w.PublishedAt = &published.String
	}
	w.Views = nullIntPtr(views)
	w.Likes = nullIntPtr(likes)
	w.Collects = nullIntPtr(collects)
	w.Shares = nullIntPtr(shares)
	w.Comments = nullIntPtr(comments)
	w.Extra = map[string]any{}
	_ = json.Unmarshal([]byte(extraRaw), &w.Extra)
	w.Active = active != 0
	return w, nil
}

const channelWorkColumns = `id, channel_account_id, platform_item_id, title, url, published_at,
	views, likes, collects, shares, comments, extra_json, collected_at, active`

func (s *Service) ListChannelWorks(channelID string, limit int) ([]ChannelWork, error) {
	if limit <= 0 {
		limit = 1000
	}
	if limit > 10000 {
		limit = 10000
	}
	rows, err := s.Store.DB.Query(
		`SELECT `+channelWorkColumns+` FROM channel_works
		 WHERE channel_account_id = ? AND active = 1 ORDER BY published_at DESC, title ASC LIMIT ?`,
		channelID, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []ChannelWork{}
	for rows.Next() {
		w, err := scanChannelWork(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, w)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	computeChannelOutliers(out)
	return out, nil
}

type CollectionState struct {
	SyncedAt  *string `json:"syncedAt"`
	Count     int     `json:"count"`
	Error     string  `json:"error"`
	Followers *int64  `json:"followers"`
}

func (s *Service) GetCollectionState(channelID string) CollectionState {
	var syncedAt sql.NullString
	var count int
	var errText string
	var followers sql.NullInt64
	err := s.Store.DB.QueryRow(
		`SELECT synced_at, count, error, followers FROM channel_collection_state WHERE channel_account_id = ?`,
		channelID).Scan(&syncedAt, &count, &errText, &followers)
	if err != nil {
		return CollectionState{Error: ""}
	}
	state := CollectionState{Count: count, Error: errText, Followers: nullIntPtr(followers)}
	if syncedAt.Valid {
		state.SyncedAt = &syncedAt.String
	}
	return state
}

type WorkMetricSnapshot struct {
	ChannelAccountID string `json:"channelAccountId"`
	PlatformItemID   string `json:"platformItemId"`
	StatDate         string `json:"statDate"`
	Views            *int64 `json:"views"`
	Likes            *int64 `json:"likes"`
	Collects         *int64 `json:"collects"`
	Shares           *int64 `json:"shares"`
	Comments         *int64 `json:"comments"`
	CollectedAt      string `json:"collectedAt"`
}

func (s *Service) ListWorkMetricSnapshots(channelID, itemID string) ([]WorkMetricSnapshot, error) {
	rows, err := s.Store.DB.Query(
		`SELECT channel_account_id, platform_item_id, stat_date, views, likes, collects, shares, comments, collected_at
		 FROM work_metric_snapshots WHERE channel_account_id = ? AND platform_item_id = ? ORDER BY stat_date ASC`,
		channelID, itemID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []WorkMetricSnapshot{}
	for rows.Next() {
		var sn WorkMetricSnapshot
		var views, likes, collects, shares, comments sql.NullInt64
		if err := rows.Scan(&sn.ChannelAccountID, &sn.PlatformItemID, &sn.StatDate,
			&views, &likes, &collects, &shares, &comments, &sn.CollectedAt); err != nil {
			return nil, err
		}
		sn.Views = nullIntPtr(views)
		sn.Likes = nullIntPtr(likes)
		sn.Collects = nullIntPtr(collects)
		sn.Shares = nullIntPtr(shares)
		sn.Comments = nullIntPtr(comments)
		out = append(out, sn)
	}
	return out, rows.Err()
}

type WorkReviewMetrics struct {
	Views        int64   `json:"views"`
	Likes        int64   `json:"likes"`
	Comments     int64   `json:"comments"`
	Favorites    int64   `json:"favorites"`
	Shares       int64   `json:"shares"`
	Interactions int64   `json:"interactions"`
	StatDate     *string `json:"statDate"`
}

type WorkReview struct {
	ChannelAccountID string             `json:"channelAccountId"`
	PlatformItemID   string             `json:"platformItemId"`
	Title            string             `json:"title"`
	PublishedAt      *string            `json:"publishedAt"`
	AgeDays          int                `json:"ageDays"`
	Current          *WorkReviewMetrics `json:"current"`
	Previous         *PreviousWork      `json:"previous"`
	FansGain         *int64             `json:"fansGain"`
}

type PreviousWork struct {
	PlatformItemID string            `json:"platformItemId"`
	Title          string            `json:"title"`
	Metrics        WorkReviewMetrics `json:"metrics"`
}

func (s *Service) snapshotAt(channelID, itemID string, at time.Time) *WorkReviewMetrics {
	var views, likes, collects, shares, comments sql.NullInt64
	var statDate string
	err := s.Store.DB.QueryRow(
		`SELECT stat_date, views, likes, collects, shares, comments FROM work_metric_snapshots
		 WHERE channel_account_id = ? AND platform_item_id = ? AND stat_date <= ?
		 ORDER BY stat_date DESC LIMIT 1`,
		channelID, itemID, store.LocalDateString(at)).Scan(&statDate, &views, &likes, &collects, &shares, &comments)
	if err != nil {
		return nil
	}
	val := func(v sql.NullInt64) int64 {
		if !v.Valid {
			return 0
		}
		return v.Int64
	}
	m := WorkReviewMetrics{
		Views: val(views), Likes: val(likes), Comments: val(comments),
		Favorites: val(collects), Shares: val(shares), StatDate: &statDate,
	}
	m.Interactions = m.Likes + m.Comments + m.Favorites + m.Shares
	return &m
}

func (s *Service) GetWorkReview(channelID, itemID string, ageDays int) (WorkReview, error) {
	review := WorkReview{ChannelAccountID: channelID, PlatformItemID: itemID, AgeDays: ageDays}
	work, err := scanChannelWork(s.Store.DB.QueryRow(
		`SELECT `+channelWorkColumns+` FROM channel_works WHERE channel_account_id = ? AND platform_item_id = ?`,
		channelID, itemID))
	if err != nil {
		return review, fmt.Errorf("未找到该采集作品")
	}
	review.Title = work.Title
	review.PublishedAt = work.PublishedAt
	if work.PublishedAt == nil {
		return review, nil
	}
	published, err := time.Parse(time.RFC3339Nano, *work.PublishedAt)
	if err != nil {
		return review, nil
	}
	targetTime := published.Add(time.Duration(ageDays) * 24 * time.Hour)
	if targetTime.After(time.Now()) {
		targetTime = time.Now()
	}
	review.Current = s.snapshotAt(channelID, itemID, targetTime)

	var prevItemID sql.NullString
	var prevTitle string
	var prevPublished sql.NullString
	err = s.Store.DB.QueryRow(
		`SELECT platform_item_id, title, published_at FROM channel_works
		 WHERE channel_account_id = ? AND platform_item_id <> ?
		   AND published_at IS NOT NULL AND published_at < ?
		   AND EXISTS (SELECT 1 FROM work_metric_snapshots s
		               WHERE s.channel_account_id = channel_works.channel_account_id
		                 AND s.platform_item_id = channel_works.platform_item_id
		                 AND s.stat_date <= ?)
		 ORDER BY published_at DESC LIMIT 1`,
		channelID, itemID, *work.PublishedAt,
		store.LocalDateString(published.Add(time.Duration(ageDays)*24*time.Hour))).Scan(&prevItemID, &prevTitle, &prevPublished)
	if err == nil && prevItemID.Valid && prevPublished.Valid {
		if pt, err := time.Parse(time.RFC3339Nano, prevPublished.String); err == nil {
			if m := s.snapshotAt(channelID, prevItemID.String, pt.Add(time.Duration(ageDays)*24*time.Hour)); m != nil {
				review.Previous = &PreviousWork{
					PlatformItemID: prevItemID.String, Title: prevTitle, Metrics: *m,
				}
			}
		}
	}
	fansAt := func(day string) *int64 {
		var total sql.NullInt64
		err := s.Store.DB.QueryRow(
			`SELECT total FROM followers_daily WHERE channel_account_id = ? AND day <= ? ORDER BY day DESC LIMIT 1`,
			channelID, day).Scan(&total)
		if err != nil || !total.Valid {
			return nil
		}
		return &total.Int64
	}
	from := fansAt(store.LocalDateString(published))
	to := fansAt(store.LocalDateString(targetTime))
	if from != nil && to != nil {
		gain := *to - *from
		review.FansGain = &gain
	}
	return review, nil
}

func fmtNum(n int64) string {
	return fmt.Sprintf("%d", n)
}

func BuildWorkReviewText(review WorkReview) string {
	lines := []string{fmt.Sprintf("📈 发布 %d 天复盘｜%s", review.AgeDays, truncateRunes(review.Title, 40))}
	cur := review.Current
	if cur == nil {
		lines = append(lines, "暂无这个时间点以前的指标采样，无法复盘。")
		return strings.Join(lines, "\n")
	}
	rate := "–"
	if cur.Views > 0 {
		rate = fmt.Sprintf("%.1f%%", float64(cur.Interactions)/float64(cur.Views)*100)
	}
	lines = append(lines, fmt.Sprintf("播放 %s，互动 %s，互动率 %s", fmtNum(cur.Views), fmtNum(cur.Interactions), rate))
	if review.Previous != nil && review.Previous.Metrics.Views > 0 {
		prev := review.Previous
		var compare string
		if cur.Views >= prev.Metrics.Views {
			compare = fmt.Sprintf("%.1f 倍", float64(cur.Views)/float64(prev.Metrics.Views))
		} else {
			compare = fmt.Sprintf("%.0f%%", float64(cur.Views)/float64(prev.Metrics.Views)*100)
		}
		lines = append(lines, fmt.Sprintf("同龄对比：上一条「%s」第 %d 天播放 %s，本条是它的 %s",
			truncateRunes(prev.Title, 24), review.AgeDays, fmtNum(prev.Metrics.Views), compare))
	}
	if review.FansGain != nil {
		sign := ""
		if *review.FansGain >= 0 {
			sign = "+"
		}
		lines = append(lines, fmt.Sprintf("发布后涨粉 %s%s", sign, fmtNum(*review.FansGain)))
	}
	return strings.Join(lines, "\n")
}

func truncateRunes(s string, max int) string {
	r := []rune(s)
	if len(r) > max {
		return string(r[:max])
	}
	return s
}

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

func fillRandom(b []byte) { _, _ = rand.Read(b) }

// CollectResultRows is the shared result shape returned by collectors.
type CollectResultRows struct {
	Rows      []CollectedRow `json:"rows"`
	Followers *int64         `json:"followers"`
	UID       *string        `json:"uid"`
}

func parseChannelPublished(pub *string) (time.Time, bool) {
	if pub == nil || strings.TrimSpace(*pub) == "" {
		return time.Time{}, false
	}
	s := strings.TrimSpace(*pub)
	for _, layout := range []string{time.RFC3339, "2006-01-02T15:04:05.000Z", "2006-01-02 15:04:05", "2006-01-02"} {
		if t, err := time.Parse(layout, s); err == nil {
			return t, true
		}
	}
	return time.Time{}, false
}

func medianInt64s(values []int64) *int64 {
	if len(values) == 0 {
		return nil
	}
	sorted := append([]int64{}, values...)
	sort.Slice(sorted, func(i, j int) bool { return sorted[i] < sorted[j] })
	mid := len(sorted) / 2
	if len(sorted)%2 == 1 {
		v := sorted[mid]
		return &v
	}
	v := (sorted[mid-1] + sorted[mid]) / 2
	return &v
}

// computeChannelOutliers annotates works with views / settled-baseline
// median (baseline excludes works younger than 7 days; needs >=5 samples).
func computeChannelOutliers(works []ChannelWork) {
	now := time.Now()
	baseline := []int64{}
	for _, w := range works {
		if w.Views == nil {
			continue
		}
		if t, ok := parseChannelPublished(w.PublishedAt); ok && now.Sub(t) < 7*24*time.Hour {
			continue
		}
		baseline = append(baseline, *w.Views)
	}
	med := medianInt64s(baseline)
	if med == nil || *med <= 0 || len(baseline) < 5 {
		return
	}
	for i := range works {
		if works[i].Views != nil {
			v := float64(*works[i].Views) / float64(*med)
			works[i].OutlierScore = &v
		}
	}
}
