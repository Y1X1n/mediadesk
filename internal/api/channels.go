package api

// 渠道账号（channel_accounts）、每日快照与总览统计。
import (
	"database/sql"
	"encoding/json"
	"net/http"
	"strings"
	"time"

	"mediadesk-go/internal/openchannel"
	"mediadesk-go/internal/store"
)

func (s *Server) scanChannel(row interface{ Scan(dest ...any) error }) (Channel, error) {
	var c Channel
	var accountID, platformUID, profileURL, avatarURL, oauthExp, diagnosisJSON, lastSynced sql.NullString
	var followers, totalReads, totalPlays, totalLikes sql.NullInt64
	var authMode string
	err := row.Scan(&c.ID, &accountID, &c.Platform, &c.HandleName, &platformUID, &profileURL,
		&followers, &totalReads, &totalPlays, &diagnosisJSON, &lastSynced, &c.CreatedAt, &c.UpdatedAt,
		&authMode, &avatarURL, &oauthExp, &totalLikes)
	if err != nil {
		return c, err
	}
	c.AccountID = scanNullableString(accountID)
	c.PlatformUID = scanNullableString(platformUID)
	c.ProfileURL = scanNullableString(profileURL)
	c.AvatarURL = scanNullableString(avatarURL)
	c.OAuthExpiresAt = scanNullableString(oauthExp)
	c.LastSyncedAt = scanNullableString(lastSynced)
	c.Followers = scanNullableInt(followers)
	c.TotalReads = scanNullableInt(totalReads)
	c.TotalPlays = scanNullableInt(totalPlays)
	c.TotalLikes = scanNullableInt(totalLikes)
	c.AuthMode = authMode
	if diagnosisJSON.Valid && diagnosisJSON.String != "" {
		var d any
		if json.Unmarshal([]byte(diagnosisJSON.String), &d) == nil {
			c.Diagnosis = d
		}
	}
	return c, nil
}

const channelColumns = `id, account_id, platform, handle_name, platform_uid, profile_url,
	followers, total_reads, total_plays, diagnosis_json, last_synced_at, created_at, updated_at,
	auth_mode, avatar_url, oauth_expires_at, total_likes`

func (s *Server) getChannel(id string) (Channel, error) {
	row := s.Store.DB.QueryRow(`SELECT `+channelColumns+` FROM channel_accounts WHERE id = ?`, id)
	return s.scanChannel(row)
}

func (s *Server) listChannels() ([]Channel, error) {
	rows, err := s.Store.DB.Query(`SELECT ` + channelColumns + ` FROM channel_accounts ORDER BY created_at, handle_name`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Channel{}
	for rows.Next() {
		c, err := s.scanChannel(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, c)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	counts := map[string]int{}
	if workRows, werr := s.Store.DB.Query(`SELECT channel_account_id, COUNT(*) FROM channel_works WHERE active = 1 GROUP BY channel_account_id`); werr == nil {
		for workRows.Next() {
			var id string
			var n int
			if workRows.Scan(&id, &n) == nil {
				counts[id] = n
			}
		}
		workRows.Close()
	}
	for i := range out {
		out[i].WorksCount = counts[out[i].ID]
	}
	return out, nil
}

func scanSnapshot(row interface{ Scan(dest ...any) error }) (Snapshot, error) {
	var sn Snapshot
	var followers, newFollowers, reads, plays sql.NullInt64
	err := row.Scan(&sn.ID, &sn.ChannelAccountID, &sn.StatDate, &followers, &newFollowers, &reads, &plays, &sn.CreatedAt)
	if err != nil {
		return sn, err
	}
	sn.Followers = scanNullableInt(followers)
	sn.NewFollowers = scanNullableInt(newFollowers)
	sn.Reads = scanNullableInt(reads)
	sn.Plays = scanNullableInt(plays)
	return sn, nil
}

const snapshotColumns = `id, channel_account_id, stat_date, followers, new_followers, reads, plays, created_at`

// ---------- analytics ----------

func (s *Server) handleUpsertChannel(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	id := strField(obj, "id")
	now := store.NowISO()
	if strField(obj, "authMode") == openchannel.Mode || strings.HasPrefix(id, "douyin-open-") {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "已授权的开放平台账号请从每日研究更新")
		return
	}
	if id != "" {
		if c, err := s.getChannel(id); err == nil {
			if c.AuthMode == openchannel.Mode {
				s.writeErr(w, "ERR_INVALID_ARGUMENT", "已绑定开放平台，不能用普通渠道覆盖")
				return
			}
			sets := []string{}
			params := []any{}
			for key, col := range map[string]string{
				"accountId": "account_id", "handleName": "handle_name", "platformUid": "platform_uid",
				"profileUrl": "profile_url", "avatarUrl": "avatar_url", "authMode": "auth_mode",
			} {
				if v, ok := obj[key]; ok {
					sets = append(sets, col+" = ?")
					params = append(params, v)
				}
			}
			for _, key := range []string{"followers", "totalReads", "totalPlays", "totalLikes"} {
				if v, ok := obj[key]; ok {
					col := map[string]string{"followers": "followers", "totalReads": "total_reads", "totalPlays": "total_plays", "totalLikes": "total_likes"}[key]
					sets = append(sets, col+" = ?")
					params = append(params, v)
				}
			}
			if len(sets) > 0 {
				sets = append(sets, "updated_at = ?")
				params = append(params, now, id)
				if _, err := s.Store.DB.Exec(`UPDATE channel_accounts SET `+strings.Join(sets, ", ")+` WHERE id = ?`, params...); err != nil {
					s.writeErr(w, "ERR_DB", err.Error())
					return
				}
			}
			channel, err := s.getChannel(id)
			if err != nil {
				s.writeErr(w, "ERR_DB", err.Error())
				return
			}
			writeOK(w, channel)
			return
		}
	}
	platform := strField(obj, "platform")
	handleName := strings.TrimSpace(strField(obj, "handleName"))
	if platform == "" || handleName == "" {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "平台与账号名必填。")
		return
	}
	valid := false
	for _, p := range channelPlatforms {
		if p["id"] == platform {
			valid = true
		}
	}
	if !valid {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "未知平台。")
		return
	}
	if id == "" {
		id = newUUID()
	}
	authMode := strField(obj, "authMode")
	if authMode == "" {
		authMode = "manual"
	}
	_, err := s.Store.DB.Exec(
		`INSERT INTO channel_accounts (id, account_id, platform, handle_name, platform_uid, profile_url, followers, total_reads, total_plays, diagnosis_json, last_synced_at, created_at, updated_at, auth_mode, avatar_url, oauth_expires_at, total_likes)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?, ?, ?, ?, ?)`,
		id, strFieldPtr(obj, "accountId"), platform, handleName, strFieldPtr(obj, "platformUid"),
		strFieldPtr(obj, "profileUrl"), intFieldPtr(obj, "followers"), intFieldPtr(obj, "totalReads"),
		intFieldPtr(obj, "totalPlays"), now, now, authMode, strFieldPtr(obj, "avatarUrl"),
		strFieldPtr(obj, "oauthExpiresAt"), intFieldPtr(obj, "totalLikes"))
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	channel, err := s.getChannel(id)
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	writeOK(w, channel)
}

func (s *Server) handleDeleteChannel(w http.ResponseWriter, args []json.RawMessage) {
	id := ""
	if len(args) > 0 {
		_ = json.Unmarshal(args[0], &id)
	}
	if _, err := s.Store.DB.Exec(`DELETE FROM channel_accounts WHERE id = ?`, id); err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	writeOK(w, map[string]any{"deleted": true})
}

// Keep malformed historical dates out of charts and totals without rewriting the archive.
const validSnapshotDate = `stat_date BETWEEN '0001-01-01' AND ? AND date(stat_date,'+0 days') = stat_date`

func (s *Server) handleListSnapshots(w http.ResponseWriter, args []json.RawMessage) {
	id := ""
	if len(args) > 0 {
		_ = json.Unmarshal(args[0], &id)
	}
	limit := 30
	if len(args) > 1 {
		var n int
		if json.Unmarshal(args[1], &n) == nil && n > 0 {
			limit = n
		}
	}
	rows, err := s.Store.DB.Query(
		`SELECT `+snapshotColumns+` FROM channel_daily_snapshots WHERE channel_account_id = ? AND `+validSnapshotDate+
			` ORDER BY stat_date DESC LIMIT ?`, id, store.LocalDateString(time.Now()), limit)
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	defer rows.Close()
	out := []Snapshot{}
	for rows.Next() {
		sn, err := scanSnapshot(rows)
		if err != nil {
			s.writeErr(w, "ERR_DB", err.Error())
			return
		}
		out = append(out, sn)
	}
	writeOK(w, out)
}

func (s *Server) handleRecordSnapshot(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	channelID := strField(obj, "channelAccountId")
	if _, err := s.getChannel(channelID); err != nil {
		s.writeErr(w, "ERR_NOT_FOUND", "渠道账号不存在。")
		return
	}
	today := store.LocalDateString(time.Now())
	statDate := today
	if _, provided := obj["statDate"]; provided {
		statDate = strField(obj, "statDate")
		d, err := time.Parse(time.DateOnly, statDate)
		if err != nil || d.Year() < 1 || statDate > today {
			s.writeErr(w, "ERR_INVALID_ARGUMENT", "请填写有效日期（YYYY-MM-DD），不能晚于今天。")
			return
		}
	}
	values := make(map[string]int64)
	for _, key := range []string{"followers", "newFollowers", "reads", "plays"} {
		if obj[key] == nil {
			continue
		}
		v, ok := obj[key].(float64)
		if !ok || v < 0 || v > 1<<53-1 || float64(int64(v)) != v {
			s.writeErr(w, "ERR_INVALID_ARGUMENT", "指标必须为非负安全整数。")
			return
		}
		values[key] = int64(v)
	}
	if len(values) == 0 {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "请填写至少一个指标。")
		return
	}

	tx, err := s.Store.DB.Begin()
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	defer tx.Rollback()
	now := store.NowISO()
	// Merge only the supplied fields, including an explicit zero. A second
	// same-day entry must not erase other metrics or race a read/modify/write.
	sn, err := scanSnapshot(tx.QueryRow(
		`INSERT INTO channel_daily_snapshots (id, channel_account_id, stat_date, followers, new_followers, reads, plays, created_at)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?)
		 ON CONFLICT(channel_account_id, stat_date) DO UPDATE SET
		   followers = COALESCE(excluded.followers, followers),
		   new_followers = COALESCE(excluded.new_followers, new_followers),
		   reads = COALESCE(excluded.reads, reads),
		   plays = COALESCE(excluded.plays, plays)
		 RETURNING `+snapshotColumns,
		newUUID(), channelID, statDate, obj["followers"], obj["newFollowers"], obj["reads"], obj["plays"], now))
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	// A backfill is a historical fact, not a new current account reading.
	if followers, ok := values["followers"]; ok && statDate == today {
		if _, err := tx.Exec(`UPDATE channel_accounts SET followers = ?, updated_at = ? WHERE id = ?`, followers, now, channelID); err != nil {
			s.writeErr(w, "ERR_DB", err.Error())
			return
		}
	}
	if err := tx.Commit(); err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	writeOK(w, sn)
}

func existingFollowers(s *Snapshot) *int64 {
	if s == nil {
		return nil
	}
	return s.Followers
}
func existingNewFollowers(s *Snapshot) *int64 {
	if s == nil {
		return nil
	}
	return s.NewFollowers
}
func existingReads(s *Snapshot) *int64 {
	if s == nil {
		return nil
	}
	return s.Reads
}
func existingPlays(s *Snapshot) *int64 {
	if s == nil {
		return nil
	}
	return s.Plays
}

type channelWithLatest struct {
	Channel
	Latest *Snapshot `json:"latest"`
}

// Latest remains a real single-day snapshot. Card totals independently use
// the most recent observation of each metric, so a reads-only day cannot mask
// a known follower or play count. This is a read-time view, not a migration.
func (s *Server) channelSnapshotSummary(ch Channel, today string) (channelWithLatest, error) {
	out := channelWithLatest{Channel: ch}
	rows, err := s.Store.DB.Query(`SELECT `+snapshotColumns+` FROM channel_daily_snapshots WHERE channel_account_id = ? AND `+validSnapshotDate+` ORDER BY stat_date DESC`, ch.ID, today)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	var followers, reads, plays *int64
	for rows.Next() {
		sn, err := scanSnapshot(rows)
		if err != nil {
			return out, err
		}
		if out.Latest == nil {
			out.Latest = &sn
		}
		if followers == nil {
			followers = sn.Followers
		}
		if reads == nil {
			reads = sn.Reads
		}
		if plays == nil {
			plays = sn.Plays
		}
		if followers != nil && reads != nil && plays != nil {
			break
		}
	}
	if followers != nil {
		out.Followers = followers
	}
	if reads != nil {
		out.TotalReads = reads
	}
	if plays != nil {
		out.TotalPlays = plays
	}
	return out, rows.Err()
}

func (s *Server) handleOverview(w http.ResponseWriter, args []json.RawMessage) {
	metric := "followers"
	if len(args) > 0 {
		_ = json.Unmarshal(args[0], &metric)
	}
	rangeDays := 7
	if len(args) > 1 {
		var n int
		if json.Unmarshal(args[1], &n) == nil && (n == 14 || n == 30) {
			rangeDays = n
		}
	}
	column := map[string]string{
		"followers": "followers", "reads": "reads", "plays": "plays", "new_followers": "new_followers",
	}[metric]
	if column == "" {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "未知指标："+metric)
		return
	}
	now := time.Now()
	dates := []string{}
	for i := rangeDays - 1; i >= 0; i-- {
		dates = append(dates, store.LocalDateString(now.AddDate(0, 0, -i)))
	}
	rows, err := s.Store.DB.Query(
		`SELECT stat_date, SUM(`+column+`) FROM channel_daily_snapshots WHERE stat_date >= ? AND `+validSnapshotDate+` GROUP BY stat_date`, dates[0], dates[len(dates)-1])
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	valueByDate := map[string]*int64{}
	for rows.Next() {
		var date string
		var value sql.NullInt64
		if err := rows.Scan(&date, &value); err != nil {
			rows.Close()
			s.writeErr(w, "ERR_DB", err.Error())
			return
		}
		valueByDate[date] = scanNullableInt(value)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		s.writeErr(w, "ERR_DB", "趋势数据读取失败。")
		return
	}
	series := []map[string]any{}
	for _, date := range dates {
		series = append(series, map[string]any{"date": date, "value": valueByDate[date]})
	}
	channels, err := s.listChannels()
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	withLatest := []channelWithLatest{}
	var totalFollowers *int64
	for _, ch := range channels {
		summary, err := s.channelSnapshotSummary(ch, dates[len(dates)-1])
		if err != nil {
			s.writeErr(w, "ERR_DB", err.Error())
			return
		}
		withLatest = append(withLatest, summary)
		followersValue := summary.Followers
		if followersValue != nil {
			if totalFollowers == nil {
				v := *followersValue
				totalFollowers = &v
			} else {
				*totalFollowers += *followersValue
			}
		}
	}
	recentProjects := []map[string]any{}
	prows, err := s.Store.DB.Query(`SELECT id, title, stage, updated_at FROM projects ORDER BY updated_at DESC LIMIT 5`)
	if err != nil {
		s.writeErr(w, "ERR_DB", "近期项目读取失败。")
		return
	}
	for prows.Next() {
		var id, title, stage, updated string
		if err := prows.Scan(&id, &title, &stage, &updated); err != nil {
			prows.Close()
			s.writeErr(w, "ERR_DB", "近期项目数据不完整。")
			return
		}
		recentProjects = append(recentProjects, map[string]any{"id": id, "title": title, "stage": stage, "updatedAt": updated})
	}
	prows.Close()
	if prows.Err() != nil {
		s.writeErr(w, "ERR_DB", "近期项目读取失败。")
		return
	}
	recentPublishes := []map[string]any{}
	prrows, err := s.Store.DB.Query(
		`SELECT pr.id, pr.project_id, p.title, pr.platform, pr.status, pr.updated_at FROM publish_records pr JOIN projects p ON p.id = pr.project_id ORDER BY pr.updated_at DESC LIMIT 5`)
	if err != nil {
		s.writeErr(w, "ERR_DB", "发布动态读取失败。")
		return
	}
	for prrows.Next() {
		var id, projectID, title, platform, status, updated string
		if err := prrows.Scan(&id, &projectID, &title, &platform, &status, &updated); err != nil {
			prrows.Close()
			s.writeErr(w, "ERR_DB", "发布数据不完整。")
			return
		}
		recentPublishes = append(recentPublishes, map[string]any{
			"id": id, "projectId": projectID, "title": title, "platform": platform, "status": status, "updatedAt": updated,
		})
	}
	prrows.Close()
	if prrows.Err() != nil {
		s.writeErr(w, "ERR_DB", "发布动态读取失败。")
		return
	}
	writeOK(w, map[string]any{
		"metric": metric, "rangeDays": rangeDays,
		"totalFollowers": totalFollowers, "series": series,
		"channels": withLatest, "recentProjects": recentProjects, "recentPublishes": recentPublishes,
	})
}
