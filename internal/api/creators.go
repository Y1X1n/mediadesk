package api

import (
	"database/sql"
	"encoding/json"
	"net/http"
	"sort"
	"strings"
	"time"

	"mediadesk-go/internal/store"
)

type Creator struct {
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
}

type CreatorWork struct {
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

const creatorColumns = `id, platform, uid, name, profile_url, avatar_url, ip_location, bio, tags_json, followers, total_likes, total_works, last_synced_at, created_at, updated_at`

func scanCreator(row interface{ Scan(dest ...any) error }) (Creator, error) {
	var c Creator
	var uid, profileURL, avatarURL, ipLocation, tagsJSON, lastSynced sql.NullString
	var followers, totalLikes, totalWorks sql.NullInt64
	err := row.Scan(&c.ID, &c.Platform, &uid, &c.Name, &profileURL, &avatarURL, &ipLocation,
		&c.Bio, &tagsJSON, &followers, &totalLikes, &totalWorks, &lastSynced, &c.CreatedAt, &c.UpdatedAt)
	if err != nil {
		return c, err
	}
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
	platform := strField(argObject(args, 0), "platform")
	query := `SELECT ` + creatorColumns + ` FROM tracked_creators`
	var rows *sql.Rows
	var err error
	if platform != "" {
		rows, err = s.Store.DB.Query(query+` WHERE platform = ? ORDER BY created_at`, platform)
	} else {
		rows, err = s.Store.DB.Query(query + ` ORDER BY created_at`)
	}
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
	writeOK(w, out)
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
	rows, err := s.Store.DB.Query(
		`SELECT id, creator_id, platform_item_id, title, url, cover_url, published_at, duration_sec,
		 views, likes, collects, shares, comments, transcript, created_at, updated_at
		 FROM creator_works WHERE creator_id = ? ORDER BY published_at DESC`, id)
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	defer rows.Close()
	works := []CreatorWork{}
	for rows.Next() {
		var work CreatorWork
		var itemID, url, cover, published, transcript sql.NullString
		var duration, views, likes, collects, shares, comments sql.NullInt64
		if err := rows.Scan(&work.ID, &work.CreatorID, &itemID, &work.Title, &url, &cover,
			&published, &duration, &views, &likes, &collects, &shares, &comments, &transcript,
			&work.CreatedAt, &work.UpdatedAt); err != nil {
			s.writeErr(w, "ERR_DB", err.Error())
			return
		}
		work.PlatformItemID = scanNullableString(itemID)
		work.URL = scanNullableString(url)
		work.CoverURL = scanNullableString(cover)
		work.PublishedAt = scanNullableString(published)
		work.DurationSec = scanNullableInt(duration)
		work.Views = scanNullableInt(views)
		work.Likes = scanNullableInt(likes)
		work.Collects = scanNullableInt(collects)
		work.Shares = scanNullableInt(shares)
		work.Comments = scanNullableInt(comments)
		work.Transcript = scanNullableString(transcript)
		works = append(works, work)
	}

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
			ratio := 0.0
			if *median > 0 {
				ratio = float64(entry.value) / float64(*median)
				ratio = float64(int(ratio*10)) / 10
				if float64(int(ratio*10))/10 != ratio {
					// one-decimal rounding
					ratio = float64(int(ratio*10+0.5)) / 10
				}
			}
			hits = append(hits, map[string]any{
				"workId": entry.work.ID, "title": entry.work.Title,
				"value": entry.value, "ratio": ratio,
			})
		}
	}
	var sumLikes, sumComments int64
	for _, work := range works {
		if work.Likes != nil {
			sumLikes += *work.Likes
		}
		if work.Comments != nil {
			sumComments += *work.Comments
		}
	}
	var commentLikeRatio any
	if sumLikes > 0 {
		ratio := float64(sumComments) / float64(sumLikes) * 100
		commentLikeRatio = float64(int(ratio*10+0.5)) / 10
	} else {
		commentLikeRatio = nil
	}
	last30 := 0
	nowMs := time.Now().UnixMilli()
	for _, work := range works {
		if work.PublishedAt == nil {
			continue
		}
		if t, err := time.Parse(time.RFC3339Nano, *work.PublishedAt); err == nil {
			if nowMs-t.UnixMilli() <= 30*86400000 {
				last30++
			}
		}
	}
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
		"creator": creator,
		"works":   works,
		"overview": map[string]any{
			"metric": metric, "sampleSize": len(valued), "median": median,
			"hitThreshold": threshold, "hits": hits,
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
		_, err := s.Store.DB.Exec(
			`UPDATE tracked_creators SET name = ?, profile_url = ?, avatar_url = ?, bio = ?,
			 tags_json = ?, followers = ?, total_likes = ?, total_works = ?, updated_at = ? WHERE id = ?`,
			name, profileURL, avatarURL, strField(obj, "bio"), marshalStringArray(tags),
			intFieldPtr(obj, "followers"), intFieldPtr(obj, "totalLikes"), intFieldPtr(obj, "totalWorks"), now, existing.ID)
		if err != nil {
			s.writeErr(w, "ERR_DB", err.Error())
			return
		}
		creator, _ := s.getCreator(existing.ID)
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
	creator, _ := s.getCreator(id)
	writeOK(w, creator)
}

func (s *Server) handleCreatorsDelete(w http.ResponseWriter, args []json.RawMessage) {
	id := strField(argObject(args, 0), "id")
	if id == "" {
		id = argString(args, 0)
	}
	if _, err := s.Store.DB.Exec(`DELETE FROM tracked_creators WHERE id = ?`, id); err != nil {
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
	if _, err := s.getCreator(id); err != nil {
		s.writeErr(w, "ERR_NOT_FOUND", "博主不存在。")
		return
	}
	if strings.TrimSpace(text) == "" {
		s.writeErr(w, "ERR_UNSUPPORTED", "文件选择对话框将在发布里程碑接入；当前可用前端文件读取后传入文本。")
		return
	}
	headers, rows, err := parseCSVText(text)
	if err != nil {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", err.Error())
		return
	}
	if headerIndex(headers, "title", "标题") < 0 {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "作品 CSV 缺少标题列。")
		return
	}
	idx := func(aliases ...string) int { return headerIndex(headers, aliases...) }
	iTitle := idx("title", "标题")
	iID := idx("id", "itemid", "platformitemid", "bvid", "作品id")
	iURL := idx("url", "链接")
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
	inserted, failed := 0, 0
	now := store.NowISO()
	for _, row := range rows {
		title := cell(row, iTitle)
		if title == "" {
			failed++
			continue
		}
		itemID := strPtr(cell(row, iID))
		if itemID != nil {
			var count int
			_ = s.Store.DB.QueryRow(
				`SELECT COUNT(*) FROM creator_works WHERE creator_id = ? AND platform_item_id = ?`,
				id, *itemID).Scan(&count)
			if count > 0 {
				continue
			}
		}
		_, err := s.Store.DB.Exec(
			`INSERT INTO creator_works (id, creator_id, platform_item_id, title, url, cover_url, published_at, duration_sec, views, likes, collects, shares, comments, transcript, breakdown_json, created_at, updated_at)
			 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`,
			newUUID(), id, itemID, title, strPtr(cell(row, iURL)), strPtr(cell(row, iCover)),
			strPtr(cell(row, iPublished)), parseMetricValue(cell(row, iDuration)),
			parseMetricValue(cell(row, iViews)), parseMetricValue(cell(row, iLikes)),
			parseMetricValue(cell(row, iCollects)), parseMetricValue(cell(row, iShares)),
			parseMetricValue(cell(row, iComments)), strPtr(cell(row, iTranscript)), now, now)
		if err != nil {
			failed++
			continue
		}
		inserted++
	}
	writeOK(w, map[string]any{"rows": len(rows), "inserted": inserted, "failed": failed})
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
