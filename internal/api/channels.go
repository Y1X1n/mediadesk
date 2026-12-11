package api

// 渠道账号（channel_accounts）、每日快照与总览统计。
import (
	"database/sql"
	"encoding/json"
	"net/http"
	"strings"
	"time"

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
	return out, rows.Err()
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
	if id != "" {
		if _, err := s.getChannel(id); err == nil {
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
		`SELECT `+snapshotColumns+` FROM channel_daily_snapshots WHERE channel_account_id = ? ORDER BY stat_date DESC LIMIT ?`, id, limit)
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
	statDate := strField(obj, "statDate")
	if statDate == "" {
		statDate = store.LocalDateString(time.Now())
	}
	var existing *Snapshot
	row := s.Store.DB.QueryRow(`SELECT `+snapshotColumns+` FROM channel_daily_snapshots WHERE channel_account_id = ? AND stat_date = ?`, channelID, statDate)
	if sn, err := scanSnapshot(row); err == nil {
		existing = &sn
	}
	pick := func(key string, current *int64) any {
		if v, ok := obj[key]; ok {
			return v
		}
		if current == nil {
			return nil
		}
		return *current
	}
	now := store.NowISO()
	id := newUUID()
	if existing != nil {
		id = existing.ID
	}
	_, err := s.Store.DB.Exec(
		`INSERT INTO channel_daily_snapshots (id, channel_account_id, stat_date, followers, new_followers, reads, plays, created_at)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?)
		 ON CONFLICT(channel_account_id, stat_date) DO UPDATE SET
		   followers = excluded.followers, new_followers = excluded.new_followers,
		   reads = excluded.reads, plays = excluded.plays`,
		id, channelID, statDate,
		pick("followers", existingFollowers(existing)),
		pick("newFollowers", existingNewFollowers(existing)),
		pick("reads", existingReads(existing)),
		pick("plays", existingPlays(existing)),
		now)
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	if v, ok := obj["followers"]; ok && v != nil {
		_, _ = s.Store.DB.Exec(`UPDATE channel_accounts SET followers = ?, updated_at = ? WHERE id = ?`, v, now, channelID)
	}
	sn, err := scanSnapshot(s.Store.DB.QueryRow(`SELECT `+snapshotColumns+` FROM channel_daily_snapshots WHERE channel_account_id = ? AND stat_date = ?`, channelID, statDate))
	if err != nil {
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
		`SELECT stat_date, SUM(`+column+`) FROM channel_daily_snapshots WHERE stat_date >= ? GROUP BY stat_date`, dates[0])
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
		var latest *Snapshot
		sn, err := scanSnapshot(s.Store.DB.QueryRow(
			`SELECT `+snapshotColumns+` FROM channel_daily_snapshots WHERE channel_account_id = ? ORDER BY stat_date DESC LIMIT 1`, ch.ID))
		if err == nil {
			latest = &sn
		}
		withLatest = append(withLatest, channelWithLatest{Channel: ch, Latest: latest})
		followersValue := ch.Followers
		if latest != nil && latest.Followers != nil {
			followersValue = latest.Followers
		}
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
	prows, _ := s.Store.DB.Query(`SELECT id, title, stage, updated_at FROM projects ORDER BY updated_at DESC LIMIT 5`)
	if prows != nil {
		for prows.Next() {
			var id, title, stage, updated string
			if prows.Scan(&id, &title, &stage, &updated) == nil {
				recentProjects = append(recentProjects, map[string]any{"id": id, "title": title, "stage": stage, "updatedAt": updated})
			}
		}
		prows.Close()
	}
	recentPublishes := []map[string]any{}
	prrows, _ := s.Store.DB.Query(
		`SELECT pr.id, p.title, pr.platform, pr.status, pr.updated_at FROM publish_records pr JOIN projects p ON p.id = pr.project_id ORDER BY pr.updated_at DESC LIMIT 5`)
	if prrows != nil {
		for prrows.Next() {
			var id, title, platform, status, updated string
			if prrows.Scan(&id, &title, &platform, &status, &updated) == nil {
				recentPublishes = append(recentPublishes, map[string]any{
					"id": id, "title": title, "platform": platform, "status": status, "updatedAt": updated,
				})
			}
		}
		prrows.Close()
	}
	writeOK(w, map[string]any{
		"metric": metric, "rangeDays": rangeDays,
		"totalFollowers": totalFollowers, "series": series,
		"channels": withLatest, "recentProjects": recentProjects, "recentPublishes": recentPublishes,
	})
}
