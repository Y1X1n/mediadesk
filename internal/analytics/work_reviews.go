package analytics

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"strings"
	"time"

	"mediadesk-go/internal/store"
)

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

// SearchChannelWorks pushes the keyword filter and pagination into SQL instead
// of loading the whole channel into memory. Outlier scores stay relative to the
// full channel baseline (median views of works older than 7 days), so a filtered
// page is scored against the same population as the unfiltered list.
func (s *Service) SearchChannelWorks(channelID, keyword string, limit, offset int) ([]ChannelWork, error) {
	if limit <= 0 {
		limit = 200
	}
	if limit > 10000 {
		limit = 10000
	}
	if offset < 0 {
		offset = 0
	}
	med := s.channelBaselineMedian(channelID)
	q := `SELECT ` + channelWorkColumns + ` FROM channel_works WHERE channel_account_id = ? AND active = 1`
	params := []any{channelID}
	if keyword = strings.TrimSpace(keyword); keyword != "" {
		q += ` AND title LIKE ?`
		params = append(params, "%"+keyword+"%")
	}
	q += ` ORDER BY published_at DESC, title ASC LIMIT ? OFFSET ?`
	params = append(params, limit, offset)
	rows, err := s.Store.DB.Query(q, params...)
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
		if med != nil && *med > 0 && w.Views != nil {
			v := float64(*w.Views) / float64(*med)
			w.OutlierScore = &v
		}
		out = append(out, w)
	}
	return out, rows.Err()
}

// channelBaselineMedian reads only views+published_at for the whole channel to
// compute the outlier baseline, avoiding a full-row scan of every work.
func (s *Service) channelBaselineMedian(channelID string) *int64 {
	rows, err := s.Store.DB.Query(
		`SELECT views, published_at FROM channel_works WHERE channel_account_id = ? AND active = 1 AND views IS NOT NULL`,
		channelID)
	if err != nil {
		return nil
	}
	defer rows.Close()
	now := time.Now()
	baseline := []int64{}
	for rows.Next() {
		var views int64
		var published sql.NullString
		if rows.Scan(&views, &published) != nil {
			continue
		}
		var pub *string
		if published.Valid {
			pub = &published.String
		}
		if t, ok := parseChannelPublished(pub); ok && now.Sub(t) < 7*24*time.Hour {
			continue
		}
		baseline = append(baseline, views)
	}
	if len(baseline) < 5 {
		return nil
	}
	return medianInt64s(baseline)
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
