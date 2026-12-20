package api

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"net/http"
	"sort"
	"strings"
	"time"

	"mediadesk-go/internal/corpus"
	"mediadesk-go/internal/store"
)

type Creator struct {
	Hidden       bool     `json:"hidden,omitempty"`
	ID           string   `json:"id"`
	Platform     string   `json:"platform"`
	UID          *string  `json:"uid"`
	Name         string   `json:"name"`
	ProfileURL   *string  `json:"profileUrl"`
	AvatarURL    *string  `json:"avatarUrl"`
	IPLocation   *string  `json:"ipLocation"`
	Bio          string   `json:"bio"`
	Tags         []string `json:"tags"`
	Followers    *int64   `json:"followers"`
	TotalLikes   *int64   `json:"totalLikes"`
	TotalWorks   *int64   `json:"totalWorks"`
	LastSyncedAt *string  `json:"lastSyncedAt"`
	CreatedAt    string   `json:"createdAt"`
	UpdatedAt    string   `json:"updatedAt"`
	Category     string   `json:"category"`
	Starred      bool     `json:"starred"`
}

type CreatorWork struct {
	Hidden         bool     `json:"hidden,omitempty"`
	ID             string   `json:"id"`
	CreatorID      string   `json:"creatorId"`
	PlatformItemID *string  `json:"platformItemId"`
	Title          string   `json:"title"`
	URL            *string  `json:"url"`
	CoverURL       *string  `json:"coverUrl"`
	PublishedAt    *string  `json:"publishedAt"`
	DurationSec    *int64   `json:"durationSec"`
	Views          *int64   `json:"views"`
	Likes          *int64   `json:"likes"`
	Collects       *int64   `json:"collects"`
	Shares         *int64   `json:"shares"`
	Comments       *int64   `json:"comments"`
	Transcript     *string  `json:"transcript"`
	OutlierScore   *float64 `json:"outlierScore"`
	CreatedAt      string   `json:"createdAt"`
	UpdatedAt      string   `json:"updatedAt"`
}

const creatorColumns = `id, platform, uid, name, profile_url, avatar_url, ip_location, bio, tags_json, followers, total_likes, total_works, last_synced_at, created_at, updated_at, category, starred`

func scanCreator(row interface{ Scan(dest ...any) error }) (Creator, error) {
	var c Creator
	var uid, profileURL, avatarURL, ipLocation, tagsJSON, lastSynced sql.NullString
	var followers, totalLikes, totalWorks sql.NullInt64
	var starred int
	err := row.Scan(&c.ID, &c.Platform, &uid, &c.Name, &profileURL, &avatarURL, &ipLocation,
		&c.Bio, &tagsJSON, &followers, &totalLikes, &totalWorks, &lastSynced, &c.CreatedAt, &c.UpdatedAt,
		&c.Category, &starred)
	if err != nil {
		return c, err
	}
	c.Starred = starred != 0
	c.UID = scanNullableString(uid)
	c.ProfileURL = scanNullableString(profileURL)
	c.AvatarURL = scanNullableString(avatarURL)
	c.IPLocation = scanNullableString(ipLocation)
	c.LastSyncedAt = scanNullableString(lastSynced)
	c.Followers = scanNullableInt(followers)
	c.TotalLikes = scanNullableInt(totalLikes)
	c.TotalWorks = scanNullableInt(totalWorks)
	c.Tags = []string{}
	if tagsJSON.Valid {
		c.Tags = parseJSONStringArray(tagsJSON.String)
	}
	return c, nil
}

func (s *Server) getCreator(id string) (Creator, error) {
	return scanCreator(s.Store.DB.QueryRow(
		`SELECT `+creatorColumns+` FROM tracked_creators WHERE id = ?`, id))
}

func (s *Server) handleCreatorsList(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	platform := strField(obj, "platform")
	query := `SELECT ` + creatorColumns + ` FROM tracked_creators WHERE 1=1`
	var params []any
	if platform != "" {
		query += ` AND platform = ?`
		params = append(params, platform)
	}
	if keyword := strings.TrimSpace(strField(obj, "keyword")); keyword != "" {
		query += ` AND name LIKE ?`
		params = append(params, "%"+keyword+"%")
	}
	if category := strings.TrimSpace(strField(obj, "category")); category != "" {
		query += ` AND category = ?`
		params = append(params, category)
	}
	if v, ok := obj["starredOnly"].(bool); ok && v {
		query += ` AND starred = 1`
	}
	query += ` ORDER BY starred DESC, created_at`
	rows, err := s.Store.DB.Query(query, params...)
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	defer rows.Close()
	out := []Creator{}
	for rows.Next() {
		c, err := scanCreator(rows)
		if err != nil {
			s.writeErr(w, "ERR_DB", err.Error())
			return
		}
		out = append(out, c)
	}
	if err := rows.Err(); err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	rows.Close()
	hidden, err := s.hiddenCreators()
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	for i := range out {
		out[i].Hidden = hidden[out[i].ID]
	}
	writeOK(w, out)
}

func (s *Server) handleCreatorsSetMeta(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	id := strField(obj, "id")
	if id == "" {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "请指定博主 id。")
		return
	}
	sets := []string{}
	var params []any
	if v, ok := obj["category"].(string); ok {
		sets = append(sets, "category = ?")
		params = append(params, strings.TrimSpace(v))
	}
	if v, ok := obj["starred"].(bool); ok {
		starred := 0
		if v {
			starred = 1
		}
		sets = append(sets, "starred = ?")
		params = append(params, starred)
	}
	if v, ok := obj["profileUrl"].(string); ok {
		link := strings.TrimSpace(v)
		if link == "" {
			s.writeErr(w, "ERR_INVALID_ARGUMENT", "主页链接不能为空。")
			return
		}
		var platform string
		if err := s.Store.DB.QueryRow(`SELECT platform FROM tracked_creators WHERE id = ?`, id).Scan(&platform); err != nil {
			s.writeErr(w, "ERR_NOT_FOUND", "博主不存在，请刷新后重试。")
			return
		}
		if platform == "douyin" && !douyinProfileRe.MatchString(link) {
			s.writeErr(w, "ERR_INVALID_ARGUMENT", "抖音主页链接应形如 https://www.douyin.com/user/…")
			return
		}
		sets = append(sets, "profile_url = ?")
		params = append(params, link)
	}
	if len(sets) == 0 {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "请提供 category、starred 或 profileUrl。")
		return
	}
	sets = append(sets, "updated_at = ?")
	params = append(params, store.NowISO(), id)
	res, err := s.Store.DB.Exec(`UPDATE tracked_creators SET `+strings.Join(sets, ", ")+` WHERE id = ?`, params...)
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	if n, _ := res.RowsAffected(); n == 0 {
		s.writeErr(w, "ERR_NOT_FOUND", "博主不存在，请刷新后重试。")
		return
	}
	c, err := s.getCreator(id)
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	writeOK(w, c)
}

func metricOf(work CreatorWork, metric string) *int64 {
	switch metric {
	case "likes":
		return work.Likes
	case "collects":
		return work.Collects
	case "comments":
		return work.Comments
	default:
		return work.Views
	}
}

func medianOf(values []int64) *int64 {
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

func (s *Server) handleCreatorsDetail(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	id := strField(obj, "id")
	if id == "" {
		id = argString(args, 0)
	}
	metric := strFieldDef(obj, "metric", "views")
	if len(args) > 1 {
		if m := argString(args, 1); m != "" {
			metric = m
		}
	}
	creator, err := s.getCreator(id)
	if err != nil {
		s.writeErr(w, "ERR_NOT_FOUND", "博主不存在。")
		return
	}
	allWorks, err := s.listCreatorWorks(id)
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	hidden, err := s.hiddenCreators()
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	creator.Hidden = hidden[id]
	works := visibleCreatorWorks(allWorks)
	computeCreatorOutliers(works)

	type valuedEntry struct {
		work  CreatorWork
		value int64
	}
	valued := []valuedEntry{}
	values := []int64{}
	for _, work := range works {
		if v := metricOf(work, metric); v != nil {
			valued = append(valued, valuedEntry{work: work, value: *v})
			values = append(values, *v)
		}
	}
	median := medianOf(values)
	var threshold *int64
	if median != nil && *median > 0 {
		v := *median * 2
		threshold = &v
	}
	hits := []map[string]any{}
	if threshold != nil {
		sortedValued := append([]valuedEntry{}, valued...)
		sort.Slice(sortedValued, func(i, j int) bool { return sortedValued[i].value > sortedValued[j].value })
		for _, entry := range sortedValued {
			if entry.value < *threshold {
				continue
			}
			ratio := round1(float64(entry.value) / float64(*median))
			hits = append(hits, map[string]any{
				"workId": entry.work.ID, "title": entry.work.Title,
				"value": entry.value, "ratio": ratio,
			})
		}
	}
	last30, commentLikeRatio := creatorRecencyAndRatio(works, time.Now())
	sortedWorks := append([]CreatorWork{}, works...)
	sort.SliceStable(sortedWorks, func(i, j int) bool {
		var a, b string
		if sortedWorks[i].PublishedAt != nil {
			a = *sortedWorks[i].PublishedAt
		}
		if sortedWorks[j].PublishedAt != nil {
			b = *sortedWorks[j].PublishedAt
		}
		return a < b
	})
	if len(sortedWorks) > 20 {
		sortedWorks = sortedWorks[len(sortedWorks)-20:]
	}
	series := []map[string]any{}
	for _, work := range sortedWorks {
		date := ""
		if work.PublishedAt != nil && len(*work.PublishedAt) >= 10 {
			date = (*work.PublishedAt)[:10]
		}
		series = append(series, map[string]any{"date": date, "value": metricOf(work, metric)})
	}
	writeOK(w, map[string]any{
		"creator":    creator,
		"workAccess": s.creatorWorkAccess(creator),
		"works":      append(works, hiddenWorks(allWorks)...),
		"overview": map[string]any{
			"metric": metric, "sampleSize": len(valued), "median": median,
			"hitThreshold": threshold, "hits": hits, "hitCount": len(hits),
			"commentLikeRatio": commentLikeRatio, "last30Count": last30, "series": series,
		},
	})
}

func (s *Server) handleCreatorsAddManual(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	name := strings.TrimSpace(strField(obj, "name"))
	platform := strField(obj, "platform")
	if name == "" || platform == "" {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "博主名称与平台必填。")
		return
	}
	if !corpus.IsPlatform(platform) {
		s.writeErr(w, "ERR_UNSUPPORTED", "新增对标账号只支持抖音、视频号、TikTok 和 X。旧平台作品仍可查看。")
		return
	}
	now := store.NowISO()
	uid := optStringPtr(obj, "uid")
	profileURL := optStringPtr(obj, "profileUrl")
	avatarURL := optStringPtr(obj, "avatarUrl")
	tags := strSliceField(obj, "tags")
	findExisting := func() (Creator, bool) {
		var row *sql.Row
		if uid != nil && *uid != "" {
			row = s.Store.DB.QueryRow(`SELECT `+creatorColumns+` FROM tracked_creators WHERE platform = ? AND uid = ?`, platform, *uid)
		} else if profileURL != nil && *profileURL != "" {
			row = s.Store.DB.QueryRow(`SELECT `+creatorColumns+` FROM tracked_creators WHERE platform = ? AND profile_url = ?`, platform, *profileURL)
		} else {
			return Creator{}, false
		}
		c, err := scanCreator(row)
		return c, err == nil
	}
	if existing, found := findExisting(); found {
		if obj["createOnly"] == true {
			s.writeErr(w, "ERR_INVALID_ARGUMENT", "此主页已建档，请在跟踪或已隐藏名单中查看。")
			return
		}
		_, err := s.Store.DB.Exec(
			`UPDATE tracked_creators SET name = ?, profile_url = ?, avatar_url = ?, bio = ?,
			 tags_json = ?, followers = ?, total_likes = ?, total_works = ?, updated_at = ? WHERE id = ?`,
			name, profileURL, avatarURL, strField(obj, "bio"), marshalStringArray(tags),
			intFieldPtr(obj, "followers"), intFieldPtr(obj, "totalLikes"), intFieldPtr(obj, "totalWorks"), now, existing.ID)
		if err != nil {
			s.writeErr(w, "ERR_DB", err.Error())
			return
		}
		creator, err := s.getCreator(existing.ID)
		if err != nil {
			s.writeErr(w, "ERR_DB", err.Error())
			return
		}
		writeOK(w, creator)
		return
	}
	id := newUUID()
	_, err := s.Store.DB.Exec(
		`INSERT INTO tracked_creators (id, platform, uid, name, profile_url, avatar_url, ip_location, bio, tags_json, followers, total_likes, total_works, deep_report_json, last_synced_at, created_at, updated_at)
		 VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, NULL, NULL, ?, ?)`,
		id, platform, uid, name, profileURL, avatarURL, strField(obj, "bio"), marshalStringArray(tags),
		intFieldPtr(obj, "followers"), intFieldPtr(obj, "totalLikes"), intFieldPtr(obj, "totalWorks"), now, now)
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	creator, err := s.getCreator(id)
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	writeOK(w, creator)
}

func (s *Server) handleCreatorsDelete(w http.ResponseWriter, args []json.RawMessage) {
	id := strField(argObject(args, 0), "id")
	if id == "" {
		id = argString(args, 0)
	}
	tx, err := s.Store.DB.Begin()
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	defer tx.Rollback()
	_, err = tx.Exec(`DELETE FROM settings WHERE key=? OR key IN (SELECT ?||id FROM creator_works WHERE creator_id=?)`, creatorHiddenKey+id, workHiddenKey, id)
	if err == nil {
		var result sql.Result
		result, err = tx.Exec(`DELETE FROM tracked_creators WHERE id=?`, id)
		if err == nil {
			if n, _ := result.RowsAffected(); n == 0 {
				s.writeErr(w, "ERR_NOT_FOUND", "博主已被移除。")
				return
			}
		}
	}
	if err == nil {
		err = tx.Commit()
	}
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	writeOK(w, map[string]any{"deleted": true})
}

func (s *Server) handleCreatorsImportWorksCsv(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	id := strField(obj, "id")
	text := strField(obj, "text")
	if id == "" {
		id = argString(args, 0)
	}
	creator, err := s.getCreator(id)
	if err != nil {
		s.writeErr(w, "ERR_NOT_FOUND", "博主不存在。")
		return
	}
	if !corpus.IsPlatform(creator.Platform) {
		s.writeErr(w, "ERR_UNSUPPORTED", "该平台只保留历史记录，不能导入新作品。")
		return
	}
	hidden, err := s.hiddenCreators()
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	if hidden[id] {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "请先恢复该账号，再导入作品。")
		return
	}
	if strings.TrimSpace(text) == "" {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "请选择包含作品标题的 CSV 文件。")
		return
	}
	headers, rows, err := parseCSVText(text)
	if err != nil {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", err.Error())
		return
	}
	if len(rows) == 0 {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "请在表头下添加作品。")
		return
	}
	if headerIndex(headers, "title", "标题") < 0 {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "作品 CSV 缺少标题列。")
		return
	}
	idx := func(aliases ...string) int { return headerIndex(headers, aliases...) }
	iTitle := idx("title", "标题")
	iID := idx("id", "itemid", "platformitemid", "bvid", "作品id")
	iURL := idx("url", "链接", "作品链接", "作品地址")
	iCover := idx("cover", "coverurl", "封面")
	iPublished := idx("publishedat", "published_at", "发布时间")
	iDuration := idx("duration", "durationsec", "时长")
	iViews := idx("views", "播放", "播放量")
	iLikes := idx("likes", "点赞", "点赞量")
	iCollects := idx("collects", "favorites", "收藏", "收藏量")
	iComments := idx("comments", "评论", "评论量")
	iShares := idx("shares", "转发", "shares")
	iTranscript := idx("transcript", "逐字稿")
	strPtr := func(s string) *string {
		s = strings.TrimSpace(s)
		if s == "" {
			return nil
		}
		return &s
	}
	// Use the platform identifier or the exact source URL if one is present.
	// With neither, accept only an exact duplicate of the whole normalized row.
	// A title alone cannot identify a work (e.g. recurring series).
	tx, err := s.Store.DB.Begin()
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	defer tx.Rollback()
	existing, err := readCreatorWorks(tx, id)
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	seen := make(map[string]bool, len(existing))
	duplicate := func(work CreatorWork) bool {
		keys := []string{}
		if work.PlatformItemID != nil && *work.PlatformItemID != "" {
			keys = append(keys, "id:"+*work.PlatformItemID)
		}
		if work.URL != nil && *work.URL != "" {
			keys = append(keys, "url:"+*work.URL)
		}
		if len(keys) == 0 {
			keys = append(keys, "row:"+mustJSON([]any{work.Title, work.PublishedAt, work.CoverURL, work.DurationSec, work.Views, work.Likes, work.Collects, work.Shares, work.Comments, work.Transcript}))
		}
		for _, key := range keys {
			if seen[key] {
				return true
			}
		}
		for _, key := range keys {
			seen[key] = true
		}
		return false
	}
	for _, work := range existing {
		duplicate(work)
	}
	inserted, skipped, failed := 0, 0, 0
	issues := []string{}
	fail := func(n int, reason string) {
		failed++
		if len(issues) < 5 {
			issues = append(issues, fmt.Sprintf("第 %d 条：%s", n+1, reason))
		}
	}
	now := store.NowISO()
	for index, row := range rows {
		title := strings.TrimSpace(cell(row, iTitle))
		if title == "" {
			fail(index, "缺少标题")
			continue
		}
		invalid := ""
		number := func(col int) *int64 {
			value := strings.TrimSpace(cell(row, col))
			switch value {
			case "", "-", "—", "--", "未知", "N/A":
				return nil
			}
			v := parseMetricValue(value)
			if v == nil || *v < 0 || *v > 9007199254740991 {
				invalid = headers[col] + " 不是有效的非负数字"
				return nil
			}
			return v
		}
		work := CreatorWork{Title: title, PlatformItemID: strPtr(cell(row, iID)), URL: strPtr(cell(row, iURL)), CoverURL: strPtr(cell(row, iCover)), PublishedAt: strPtr(cell(row, iPublished)), Transcript: strPtr(cell(row, iTranscript)), DurationSec: number(iDuration), Views: number(iViews), Likes: number(iLikes), Collects: number(iCollects), Shares: number(iShares), Comments: number(iComments)}
		if invalid != "" {
			fail(index, invalid)
			continue
		}
		if duplicate(work) {
			skipped++
			continue
		}
		_, err = tx.Exec(
			`INSERT INTO creator_works (id, creator_id, platform_item_id, title, url, cover_url, published_at, duration_sec, views, likes, collects, shares, comments, transcript, breakdown_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`,
			newUUID(), id, work.PlatformItemID, work.Title, work.URL, work.CoverURL, work.PublishedAt, work.DurationSec, work.Views, work.Likes, work.Collects, work.Shares, work.Comments, work.Transcript, now, now)
		if err != nil {
			s.writeErr(w, "ERR_DB", "导入失败，本次未写入："+err.Error())
			return
		}
		inserted++
	}
	if err = tx.Commit(); err != nil {
		s.writeErr(w, "ERR_DB", "导入失败："+err.Error())
		return
	}
	writeOK(w, map[string]any{"rows": len(rows), "inserted": inserted, "failed": failed, "skipped": skipped, "issues": issues})

}

// parseWorkPublished parses the published-at shapes collectors store.
func parseWorkPublished(pub *string) (time.Time, bool) {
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

func workSettled(pub *string, now time.Time) bool {
	t, ok := parseWorkPublished(pub)
	if !ok {
		return true
	}
	return now.Sub(t) >= 7*24*time.Hour
}

// computeCreatorOutliers annotates each work with views / baseline-median
// (baseline = settled works at least 7 days old; needs >=5 samples).
func computeCreatorOutliers(works []CreatorWork) {
	now := time.Now()
	baseline := []int64{}
	for _, w := range works {
		if w.Views != nil && workSettled(w.PublishedAt, now) {
			baseline = append(baseline, *w.Views)
		}
	}
	med := medianOf(baseline)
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
