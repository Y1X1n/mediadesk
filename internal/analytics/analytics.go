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
	tx, err := s.Store.DB.Begin()
	if err != nil {
		return 0, nil, err
	}
	defer func() {
		_ = tx.Rollback()
		if err != nil {
			s.recordCollectionError(channelID, err)
		}
	}()
	var mode string
	if err = tx.QueryRow("SELECT auth_mode FROM channel_accounts WHERE id=?", channelID).Scan(&mode); err != nil {
		return 0, nil, err
	}
	if mode == DouyinOpenMode {
		return 0, nil, fmt.Errorf("此账号只接受已绑定的抖音开放平台数据")
	}
	if uid != nil && boundUID == nil {
		if _, err := tx.Exec(`UPDATE channel_accounts SET platform_uid = ? WHERE id = ?`, *uid, channelID); err != nil {
			return 0, nil, err
		}
	}

	count, plays, err = saveChannelBatchTx(tx, channelID, normalized, followers, collectedAt, false)
	if err != nil {
		return 0, nil, err
	}
	if err = tx.Commit(); err != nil {
		return 0, nil, err
	}
	return count, plays, nil
}

const DouyinOpenMode = "douyin_open"

func SaveOpenChannelPageTx(tx *sql.Tx, channelID, uid string, rows []CollectedRow, collectedAt time.Time) error {
	var bound bool
	if err := tx.QueryRow(`SELECT EXISTS(SELECT 1 FROM channel_accounts WHERE id=? AND platform='douyin' AND auth_mode=? AND platform_uid=?)`, channelID, DouyinOpenMode, uid).Scan(&bound); err != nil {
		return err
	}
	if !bound || uid == "" || len(rows) == 0 {
		return fmt.Errorf("抖音开放平台账号未绑定或无可用作品")
	}
	normalized, err := NormalizeCollectedWorks(rows, "douyin")
	if err != nil {
		return err
	}
	_, _, err = saveChannelBatchTx(tx, channelID, normalized, nil, collectedAt, true)
	return err
}

func saveChannelBatchTx(tx *sql.Tx, channelID string, normalized []NormalizedWork, followers *int64, collectedAt time.Time, partial bool) (count int, plays *int64, err error) {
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

	// A single page cannot determine whether an older work has been removed.
	if !partial {
		if _, err := tx.Exec(`UPDATE channel_works SET active = 0 WHERE channel_account_id = ?`, channelID); err != nil {
			return 0, nil, err
		}
	}
	for _, row := range normalized {
		extraJSON, _ := json.Marshal(row.Extra)
		var existingID string
		err := tx.QueryRow(
			`SELECT id FROM channel_works WHERE channel_account_id = ? AND platform_item_id = ?`,
			channelID, row.PlatformItemID).Scan(&existingID)
		if err != nil && err != sql.ErrNoRows {
			return 0, nil, err
		}
		if err == nil && existingID != "" {
			if _, err := tx.Exec(
				`UPDATE channel_works SET title = ?, url = ?, published_at = ?, views = ?,
				 likes = ?, collects = ?, shares = ?, comments = ?, extra_json = ?,
				 collected_at = ?, active = 1, updated_at = ?
				 WHERE channel_account_id = ? AND platform_item_id = ?`,
				row.Title, row.URL, row.PublishedAt, row.Views, row.Likes, row.Collects,
				row.Shares, row.Comments, string(extraJSON), collectedISO, collectedISO,
				channelID, row.PlatformItemID); err != nil {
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
				return 0, nil, err
			}
		}
		if partial {
			if _, err := tx.Exec(`UPDATE channel_works SET source_id='official' WHERE channel_account_id=? AND platform_item_id=?`, channelID, row.PlatformItemID); err != nil {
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
		return 0, nil, err
	}
	if err := recordSnapshotTx(tx, channelID, statDate, followers, nil, nil, plays); err != nil {
		return 0, nil, err
	}
	if _, err := tx.Exec(
		`UPDATE channel_accounts SET followers = COALESCE(?, followers), total_plays = COALESCE(?, total_plays),
		   last_synced_at = ?, updated_at = ? WHERE id = ?`,
		followers, plays, collectedISO, collectedISO, channelID); err != nil {
		return 0, nil, err
	}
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
