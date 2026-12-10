package api

import (
	"bytes"
	"database/sql"
	"encoding/csv"
	"encoding/json"
	"net/http"
	"sort"
	"strings"

	"mediadesk-go/internal/store"
)

type Reference struct {
	ID              string  `json:"id"`
	Source          string  `json:"source"`
	SourceItemID    *string `json:"sourceItemId"`
	URL             *string `json:"url"`
	Title           string  `json:"title"`
	Author          string  `json:"author"`
	PublishedAt     *string `json:"publishedAt"`
	ObservedAt      string  `json:"observedAt"`
	Views           *int64  `json:"views"`
	Likes           *int64  `json:"likes"`
	Comments        *int64  `json:"comments"`
	Shares          *int64  `json:"shares"`
	Fans            *int64  `json:"fans"`
	ContentText     string  `json:"contentText"`
	IsStarred       bool    `json:"isStarred"`
	Deconstruct     any     `json:"deconstruct"`
	Platform        string  `json:"platform"`
	Category        string  `json:"category"`
	CoverURL        *string `json:"coverUrl"`
	DurationSec     *int64  `json:"durationSec"`
	Collects        *int64  `json:"collects"`
	Status          string  `json:"status"`
	Transcript      *string `json:"transcript"`
	DeepBreakdown   any     `json:"deepBreakdown"`
	CommentAnalysis any     `json:"commentAnalysis"`
	CreatedAt       string  `json:"createdAt"`
	UpdatedAt       string  `json:"updatedAt"`
}

const referenceSelect = `id, source, source_item_id, url, title, author, published_at, observed_at,
	views, likes, comments, shares, fans, content_text, is_starred, deconstruct_json,
	platform, category, cover_url, duration_sec, collects, status,
	comment_analysis_json, deep_breakdown_json, created_at, updated_at`

func parseJSONOrNull(raw sql.NullString) any {
	if !raw.Valid || strings.TrimSpace(raw.String) == "" {
		return nil
	}
	var v any
	if json.Unmarshal([]byte(raw.String), &v) != nil {
		return nil
	}
	return v
}

func normalizeRefSource(source string) string {
	switch source {
	case "csv", "json", "deepseek_search", "url_fetch", "manual", "news", "laowangba":
		return source
	default:
		return "manual"
	}
}

func scanReference(row interface{ Scan(dest ...any) error }) (Reference, error) {
	var r Reference
	var sourceItemID, url, publishedAt, coverURL sql.NullString
	var views, likes, comments, shares, fans, durationSec, collects sql.NullInt64
	var starred int
	var deconstructRaw, commentRaw, deepRaw sql.NullString
	err := row.Scan(&r.ID, &r.Source, &sourceItemID, &url, &r.Title, &r.Author, &publishedAt,
		&r.ObservedAt, &views, &likes, &comments, &shares, &fans, &r.ContentText, &starred,
		&deconstructRaw, &r.Platform, &r.Category, &coverURL, &durationSec, &collects,
		&r.Status, &commentRaw, &deepRaw, &r.CreatedAt, &r.UpdatedAt)
	if err != nil {
		return r, err
	}
	r.Source = normalizeRefSource(r.Source)
	r.SourceItemID = scanNullableString(sourceItemID)
	r.URL = scanNullableString(url)
	r.PublishedAt = scanNullableString(publishedAt)
	r.CoverURL = scanNullableString(coverURL)
	r.Views = scanNullableInt(views)
	r.Likes = scanNullableInt(likes)
	r.Comments = scanNullableInt(comments)
	r.Shares = scanNullableInt(shares)
	r.Fans = scanNullableInt(fans)
	r.DurationSec = scanNullableInt(durationSec)
	r.Collects = scanNullableInt(collects)
	r.IsStarred = starred != 0
	r.Deconstruct = parseJSONOrNull(deconstructRaw)
	r.CommentAnalysis = parseJSONOrNull(commentRaw)
	r.DeepBreakdown = parseJSONOrNull(deepRaw)
	if r.Platform == "" {
		r.Platform = "web"
	}
	if r.Category == "" {
		r.Category = "待分类"
	}
	if r.Status == "" {
		r.Status = "active"
	}
	transcript := r.ContentText
	r.Transcript = &transcript
	return r, nil
}

func (s *Server) getReference(id string) (Reference, error) {
	return scanReference(s.Store.DB.QueryRow(
		`SELECT `+referenceSelect+` FROM references_items WHERE id = ?`, id))
}

func (s *Server) listAllReferences() ([]Reference, error) {
	rows, err := s.Store.DB.Query(
		`SELECT ` + referenceSelect + ` FROM references_items ORDER BY created_at DESC LIMIT 2000`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Reference{}
	for rows.Next() {
		r, err := scanReference(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

type parsedRef struct {
	Source       string
	SourceItemID *string
	URL          *string
	Title        string
	Author       string
	PublishedAt  *string
	Views        *int64
	Likes        *int64
	Comments     *int64
	Shares       *int64
	Fans         *int64
	Collects     *int64
	ContentText  string
	Platform     string
	Category     string
	CoverURL     *string
	DurationSec  *int64
}

// upsertParsedRef inserts or updates by (source, source_item_id) when the
// source item id is present; returns true when a new row was inserted.
func (s *Server) upsertParsedRef(p parsedRef) (Reference, bool, error) {
	now := store.NowISO()
	if p.SourceItemID != nil && *p.SourceItemID != "" {
		var existingID string
		err := s.Store.DB.QueryRow(
			`SELECT id FROM references_items WHERE source = ? AND source_item_id = ?`,
			p.Source, *p.SourceItemID).Scan(&existingID)
		if err == nil {
			_, err = s.Store.DB.Exec(
				`UPDATE references_items SET url = ?, title = ?, author = ?, published_at = ?,
				 views = ?, likes = ?, comments = ?, shares = ?, fans = ?, collects = ?,
				 content_text = ?, platform = ?, category = ?, cover_url = ?, duration_sec = ?, updated_at = ?
				 WHERE id = ?`,
				p.URL, p.Title, p.Author, p.PublishedAt, p.Views, p.Likes, p.Comments, p.Shares,
				p.Fans, p.Collects, p.ContentText, p.Platform, p.Category, p.CoverURL, p.DurationSec, now, existingID)
			if err != nil {
				return Reference{}, false, err
			}
			ref, err := s.getReference(existingID)
			return ref, false, err
		}
	}
	id := newUUID()
	platform := p.Platform
	if platform == "" {
		platform = "web"
	}
	category := p.Category
	if category == "" {
		category = "待分类"
	}
	_, err := s.Store.DB.Exec(
		`INSERT INTO references_items (id, account_id, source, source_item_id, url, title, author,
		 published_at, observed_at, views, likes, comments, shares, fans, content_text, is_starred,
		 deconstruct_json, created_at, updated_at, platform, category, cover_url, duration_sec,
		 collects, status, comment_analysis_json, deep_breakdown_json)
		 VALUES (?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, ?, ?, ?, ?, ?, ?, ?, 'active', NULL, NULL)`,
		id, p.Source, p.SourceItemID, p.URL, p.Title, p.Author, p.PublishedAt, now,
		p.Views, p.Likes, p.Comments, p.Shares, p.Fans, p.ContentText, now, now,
		platform, category, p.CoverURL, p.DurationSec, p.Collects)
	if err != nil {
		return Reference{}, false, err
	}
	ref, err := s.getReference(id)
	return ref, true, err
}

func (s *Server) handleRadarList(w http.ResponseWriter, args []json.RawMessage) {
	filter := argObject(args, 0)
	refs, err := s.listAllReferences()
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	keyword := strings.ToLower(strings.TrimSpace(strField(filter, "keyword")))
	source := strField(filter, "source")
	out := []Reference{}
	for _, r := range refs {
		if keyword != "" && !strings.Contains(strings.ToLower(r.Title+" "+r.Author+" "+r.ContentText), keyword) {
			continue
		}
		if source != "" && r.Source != source {
			continue
		}
		if filter["starredOnly"] == true && !r.IsStarred {
			continue
		}
		if filter["lowFansHighLikes"] == true {
			if r.Fans == nil || *r.Fans >= 5000 || r.Likes == nil || *r.Likes < 500 {
				continue
			}
		}
		out = append(out, r)
	}
	if limit, ok := filter["limit"].(float64); ok && limit > 0 && float64(len(out)) > limit {
		out = out[:int(limit)]
	}
	writeOK(w, out)
}

func (s *Server) handleRadarGet(w http.ResponseWriter, args []json.RawMessage) {
	ref, err := s.getReference(argString(args, 0))
	if err != nil {
		if id := strField(argObject(args, 0), "id"); id != "" {
			ref, err = s.getReference(id)
		}
	}
	if err != nil {
		s.writeErr(w, "ERR_NOT_FOUND", "参考条目不存在。")
		return
	}
	writeOK(w, ref)
}

func (s *Server) handleRadarToggleStar(w http.ResponseWriter, args []json.RawMessage) {
	id := argString(args, 0)
	if id == "" {
		id = strField(argObject(args, 0), "id")
	}
	ref, err := s.getReference(id)
	if err != nil {
		s.writeErr(w, "ERR_NOT_FOUND", "参考条目不存在。")
		return
	}
	next := 0
	if !ref.IsStarred {
		next = 1
	}
	if _, err := s.Store.DB.Exec(`UPDATE references_items SET is_starred = ?, updated_at = ? WHERE id = ?`,
		next, store.NowISO(), id); err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	ref.IsStarred = next != 0
	writeOK(w, ref)
}

func (s *Server) handleRadarImportText(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	text := strings.TrimSpace(strField(obj, "text"))
	if text == "" {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "参考正文不能为空。")
		return
	}
	title := strField(obj, "title")
	if title == "" {
		title = strings.SplitN(text, "\n", 2)[0]
	}
	if r := []rune(title); len(r) > 160 {
		title = string(r[:160])
	}
	var urlPtr *string
	if u := strField(obj, "url"); u != "" {
		urlPtr = &u
	}
	ref, _, err := s.upsertParsedRef(parsedRef{
		Source: "manual", URL: urlPtr, Title: title, ContentText: text, Platform: "web",
	})
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	writeOK(w, ref)
}

func parseReferenceCSV(text string, source string) (items []parsedRef, failed []map[string]any) {
	headers, rows, err := parseCSVText(text)
	if err != nil {
		return nil, []map[string]any{{"row": 1, "message": err.Error()}}
	}
	idxTitle := headerIndex(headers, "title", "标题", "name", "名称")
	idxURL := headerIndex(headers, "url", "链接", "link")
	idxAuthor := headerIndex(headers, "author", "作者")
	idxViews := headerIndex(headers, "views", "播放", "播放量", "play")
	idxLikes := headerIndex(headers, "likes", "点赞", "点赞量")
	idxComments := headerIndex(headers, "comments", "评论", "评论量")
	idxShares := headerIndex(headers, "shares", "转发", "转发量", "分享", "分享量")
	idxFans := headerIndex(headers, "fans", "粉丝", "粉丝数")
	idxCollects := headerIndex(headers, "collects", "favorites", "收藏", "收藏量")
	idxContent := headerIndex(headers, "contentText", "content", "正文", "内容", "summary", "摘要", "desc", "description")
	idxPublished := headerIndex(headers, "publishedAt", "发布时间", "published_at", "date", "日期")
	idxPlatform := headerIndex(headers, "platform", "平台")
	idxCategory := headerIndex(headers, "category", "分类")
	idxID := headerIndex(headers, "id", "itemId", "sourceItemId", "作品id", "编号")
	strPtr := func(s string) *string {
		s = strings.TrimSpace(s)
		if s == "" {
			return nil
		}
		return &s
	}
	for i, row := range rows {
		title := cell(row, idxTitle)
		if title == "" {
			failed = append(failed, map[string]any{"row": i + 2, "message": "标题为空"})
			continue
		}
		items = append(items, parsedRef{
			Source: source, SourceItemID: strPtr(cell(row, idxID)), URL: strPtr(cell(row, idxURL)),
			Title: title, Author: cell(row, idxAuthor), PublishedAt: strPtr(cell(row, idxPublished)),
			Views: parseMetricValue(cell(row, idxViews)), Likes: parseMetricValue(cell(row, idxLikes)),
			Comments: parseMetricValue(cell(row, idxComments)), Shares: parseMetricValue(cell(row, idxShares)),
			Fans: parseMetricValue(cell(row, idxFans)), Collects: parseMetricValue(cell(row, idxCollects)),
			ContentText: cell(row, idxContent), Platform: cell(row, idxPlatform), Category: cell(row, idxCategory),
		})
	}
	return items, failed
}

func (s *Server) upsertParsedBatch(items []parsedRef, failed []map[string]any, total int) map[string]any {
	inserted, updated := 0, 0
	for _, item := range items {
		_, isNew, err := s.upsertParsedRef(item)
		if err != nil {
			failed = append(failed, map[string]any{"row": 0, "message": err.Error()})
			continue
		}
		if isNew {
			inserted++
		} else {
			updated++
		}
	}
	if failed == nil {
		failed = []map[string]any{}
	}
	return map[string]any{"total": total, "inserted": inserted, "updated": updated, "failed": failed}
}

func (s *Server) textArgOrUnsupported(w http.ResponseWriter, args []json.RawMessage, dialogHint string) (string, bool) {
	if len(args) > 0 {
		var text string
		if json.Unmarshal(args[0], &text) == nil && strings.TrimSpace(text) != "" {
			return text, true
		}
		if obj := argObject(args, 0); obj != nil {
			for _, key := range []string{"text", "csv", "json"} {
				if v := strField(obj, key); v != "" {
					return v, true
				}
			}
		}
	}
	s.writeErr(w, "ERR_UNSUPPORTED", dialogHint)
	return "", false
}

func (s *Server) handleRadarImportCsv(w http.ResponseWriter, args []json.RawMessage) {
	text, ok := s.textArgOrUnsupported(w, args, "文件选择对话框将在发布里程碑接入；当前可用前端文件读取后传入文本。")
	if !ok {
		return
	}
	items, failed := parseReferenceCSV(text, "csv")
	writeOK(w, s.upsertParsedBatch(items, failed, len(items)+len(failed)))
}

func (s *Server) handleRadarImportJson(w http.ResponseWriter, args []json.RawMessage) {
	text, ok := s.textArgOrUnsupported(w, args, "文件选择对话框将在发布里程碑接入；当前可用前端文件读取后传入文本。")
	if !ok {
		return
	}
	var rawItems []map[string]any
	if err := json.Unmarshal([]byte(text), &rawItems); err != nil {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "JSON 数组解析失败。")
		return
	}
	items := []parsedRef{}
	failed := []map[string]any{}
	strPtr := func(v any) *string {
		if s, ok := v.(string); ok && strings.TrimSpace(s) != "" {
			return &s
		}
		return nil
	}
	numPtr := func(v any) *int64 {
		if n, ok := v.(float64); ok {
			iv := int64(n)
			return &iv
		}
		if s, ok := v.(string); ok {
			return parseMetricValue(s)
		}
		return nil
	}
	for i, raw := range rawItems {
		title := strField(raw, "title")
		if title == "" {
			title = strField(raw, "name")
		}
		if strings.TrimSpace(title) == "" {
			failed = append(failed, map[string]any{"row": i + 1, "message": "标题为空"})
			continue
		}
		content := strField(raw, "contentText")
		if content == "" {
			content = strField(raw, "content")
		}
		if content == "" {
			content = strField(raw, "summary")
		}
		items = append(items, parsedRef{
			Source: "json", SourceItemID: strPtr(raw["id"]), URL: strPtr(raw["url"]),
			Title: title, Author: strField(raw, "author"), PublishedAt: strPtr(raw["publishedAt"]),
			Views: numPtr(raw["views"]), Likes: numPtr(raw["likes"]), Comments: numPtr(raw["comments"]),
			Shares: numPtr(raw["shares"]), Fans: numPtr(raw["fans"]), Collects: numPtr(raw["collects"]),
			ContentText: content, Platform: strField(raw, "platform"), Category: strField(raw, "category"),
		})
	}
	writeOK(w, s.upsertParsedBatch(items, failed, len(rawItems)))
}

func (s *Server) handleRadarImportSearch(w http.ResponseWriter, args []json.RawMessage) {
	var rawItems []map[string]any
	if len(args) > 0 {
		_ = json.Unmarshal(args[0], &rawItems)
	}
	items := []parsedRef{}
	for _, raw := range rawItems {
		title := strField(raw, "title")
		if strings.TrimSpace(title) == "" {
			continue
		}
		content := strField(raw, "summary")
		if content == "" {
			content = strField(raw, "snippet")
		}
		var urlPtr *string
		if u := strField(raw, "url"); u != "" {
			urlPtr = &u
		}
		items = append(items, parsedRef{
			Source: "deepseek_search", URL: urlPtr, Title: title, ContentText: content, Platform: "web",
		})
	}
	writeOK(w, s.upsertParsedBatch(items, nil, len(rawItems)))
}

// ---------- discover ----------

var discoverColumns = []map[string]string{
	{"key": "douyin", "label": "抖音爆款"},
	{"key": "xiaohongshu", "label": "小红书爆款"},
	{"key": "github", "label": "GitHub 项目"},
	{"key": "youtube", "label": "YouTube"},
	{"key": "checklist", "label": "清单类视频"},
	{"key": "aigc", "label": "AIGC"},
	{"key": "zhishi", "label": "知识大赏"},
	{"key": "lowfan", "label": "低粉高赞"},
}

func (s *Server) handleDiscoverColumns(w http.ResponseWriter) {
	writeOK(w, discoverColumns)
}

func (s *Server) handleDiscoverList(w http.ResponseWriter, args []json.RawMessage) {
	filter := argObject(args, 0)
	status := strFieldDef(filter, "status", "active")
	refs, err := s.listAllReferences()
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	rows := []Reference{}
	for _, r := range refs {
		if r.Status == status {
			rows = append(rows, r)
		}
	}
	if keyword := strings.ToLower(strings.TrimSpace(strField(filter, "keyword"))); keyword != "" {
		filtered := []Reference{}
		for _, r := range rows {
			if strings.Contains(strings.ToLower(r.Title+" "+r.Author+" "+r.ContentText), keyword) {
				filtered = append(filtered, r)
			}
		}
		rows = filtered
	}
	if filter["starredOnly"] == true {
		filtered := []Reference{}
		for _, r := range rows {
			if r.IsStarred {
				filtered = append(filtered, r)
			}
		}
		rows = filtered
	}
	if filter["lowFansOnly"] == true {
		filtered := []Reference{}
		for _, r := range rows {
			if r.Fans != nil && *r.Fans < 5000 {
				filtered = append(filtered, r)
			}
		}
		rows = filtered
	}
	column := strField(filter, "column")
	if column != "" {
		filtered := []Reference{}
		for _, r := range rows {
			keep := false
			switch column {
			case "douyin", "xiaohongshu", "youtube", "github":
				keep = r.Platform == column
			case "lowfan":
				keep = r.Fans != nil && *r.Fans < 5000 && r.Likes != nil && *r.Likes >= 500
			case "zhishi":
				keep = r.Collects != nil && r.Likes != nil && *r.Likes > 0 && float64(*r.Collects) >= 0.5*float64(*r.Likes)
			case "aigc":
				keep = r.Category == "aigc" || strings.Contains(strings.ToLower(r.Title+" "+r.Category), "ai")
			case "checklist":
				keep = r.Category == "checklist" || strings.Contains(r.Title, "清单")
			default:
				keep = true
			}
			if keep {
				filtered = append(filtered, r)
			}
		}
		rows = filtered
	}
	valueOf := func(r Reference, key string) int64 {
		var v *int64
		switch key {
		case "likes":
			v = r.Likes
		case "collects":
			v = r.Collects
		case "fans":
			v = r.Fans
		}
		if v == nil {
			return -1
		}
		return *v
	}
	sortKey := strFieldDef(filter, "sort", "latest")
	if sortKey != "latest" {
		sort.SliceStable(rows, func(i, j int) bool {
			return valueOf(rows[i], sortKey) > valueOf(rows[j], sortKey)
		})
	}
	writeOK(w, rows)
}

func (s *Server) handleDiscoverSetStatus(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	id := strField(obj, "id")
	status := strField(obj, "status")
	if _, err := s.getReference(id); err != nil {
		s.writeErr(w, "ERR_NOT_FOUND", "参考条目不存在。")
		return
	}
	if _, err := s.Store.DB.Exec(`UPDATE references_items SET status = ?, updated_at = ? WHERE id = ?`,
		status, store.NowISO(), id); err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	ref, _ := s.getReference(id)
	writeOK(w, ref)
}

func (s *Server) handleDiscoverImportResolved(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	title := strings.TrimSpace(strField(obj, "title"))
	if title == "" {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "标题为空。")
		return
	}
	var urlPtr, idPtr *string
	if u := strField(obj, "url"); u != "" {
		urlPtr = &u
	}
	if v := strField(obj, "sourceItemId"); v != "" {
		idPtr = &v
	} else if v := strField(obj, "id"); v != "" {
		idPtr = &v
	}
	numPtr := func(key string) *int64 {
		if n, ok := obj[key].(float64); ok {
			iv := int64(n)
			return &iv
		}
		if s, ok := obj[key].(string); ok {
			return parseMetricValue(s)
		}
		return nil
	}
	content := strField(obj, "contentText")
	if content == "" {
		content = strField(obj, "content")
	}
	if content == "" {
		content = strField(obj, "summary")
	}
	ref, _, err := s.upsertParsedRef(parsedRef{
		Source: strFieldDef(obj, "source", "manual"), SourceItemID: idPtr, URL: urlPtr,
		Title: title, Author: strField(obj, "author"), PublishedAt: strStringPtr(obj, "publishedAt"),
		Views: numPtr("views"), Likes: numPtr("likes"), Comments: numPtr("comments"),
		Shares: numPtr("shares"), Fans: numPtr("fans"), Collects: numPtr("collects"),
		ContentText: content, Platform: strFieldDef(obj, "platform", "web"),
		Category: strField(obj, "category"),
	})
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	writeOK(w, ref)
}

func strStringPtr(obj map[string]any, key string) *string {
	if v, ok := obj[key].(string); ok && v != "" {
		return &v
	}
	return nil
}

func (s *Server) handleDiscoverExportCsv(w http.ResponseWriter, args []json.RawMessage) {
	filter := argObject(args, 0)
	refs, err := s.listAllReferences()
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	status := strFieldDef(filter, "status", "active")
	var buf bytes.Buffer
	wr := csv.NewWriter(&buf)
	_ = wr.Write([]string{"id", "title", "url", "author", "platform", "category", "views", "likes", "comments", "shares", "collects", "fans", "publishedAt", "status"})
	for _, r := range refs {
		if r.Status != status {
			continue
		}
		num := func(v *int64) string {
			if v == nil {
				return ""
			}
			return jsonNumber(*v)
		}
		_ = wr.Write([]string{
			r.ID, r.Title, strPtrValue(r.URL).(string), r.Author, r.Platform, r.Category,
			num(r.Views), num(r.Likes), num(r.Comments), num(r.Shares), num(r.Collects), num(r.Fans),
			strPtrValue(r.PublishedAt).(string), r.Status,
		})
	}
	wr.Flush()
	writeOK(w, map[string]any{"csv": buf.String()})
}

func jsonNumber(v int64) string {
	return strings.TrimSpace(jsonNumberRaw(v))
}

func jsonNumberRaw(v int64) string {
	data, _ := json.Marshal(v)
	return string(data)
}

// ---------- topics ----------

type TopicCollection struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	Description string `json:"description"`
	SortOrder   int    `json:"sortOrder"`
	ItemCount   int    `json:"itemCount"`
	CreatedAt   string `json:"createdAt"`
}

func (s *Server) handleTopicsCollections(w http.ResponseWriter) {
	rows, err := s.Store.DB.Query(
		`SELECT c.id, c.name, c.description, c.sort_order, c.created_at,
		 (SELECT COUNT(*) FROM topic_collection_items i WHERE i.collection_id = c.id) AS item_count
		 FROM topic_collections c ORDER BY c.sort_order, c.created_at`)
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	defer rows.Close()
	out := []TopicCollection{}
	for rows.Next() {
		var c TopicCollection
		if err := rows.Scan(&c.ID, &c.Name, &c.Description, &c.SortOrder, &c.CreatedAt, &c.ItemCount); err != nil {
			s.writeErr(w, "ERR_DB", err.Error())
			return
		}
		out = append(out, c)
	}
	writeOK(w, out)
}

func (s *Server) handleTopicsCreateCollection(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	name := strings.TrimSpace(strField(obj, "name"))
	if name == "" {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "选题集名称不能为空。")
		return
	}
	var maxOrder sql.NullInt64
	_ = s.Store.DB.QueryRow(`SELECT MAX(sort_order) FROM topic_collections`).Scan(&maxOrder)
	order := 0
	if maxOrder.Valid {
		order = int(maxOrder.Int64) + 1
	}
	id := newUUID()
	now := store.NowISO()
	if _, err := s.Store.DB.Exec(
		`INSERT INTO topic_collections (id, name, description, sort_order, created_at) VALUES (?, ?, ?, ?, ?)`,
		id, name, strField(obj, "description"), order, now); err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	writeOK(w, TopicCollection{ID: id, Name: name, Description: strField(obj, "description"), SortOrder: order, ItemCount: 0, CreatedAt: now})
}

func (s *Server) handleTopicsDeleteCollection(w http.ResponseWriter, args []json.RawMessage) {
	id := strField(argObject(args, 0), "id")
	if id == "" {
		id = argString(args, 0)
	}
	if _, err := s.Store.DB.Exec(`DELETE FROM topic_collections WHERE id = ?`, id); err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	writeOK(w, map[string]any{"deleted": true})
}

type topicItem struct {
	Reference
	CollectionIDs []string `json:"collectionIds"`
}

func (s *Server) handleTopicsList(w http.ResponseWriter, args []json.RawMessage) {
	filterName := "all"
	if len(args) > 0 {
		var s string
		if json.Unmarshal(args[0], &s) == nil && s != "" {
			filterName = s
		} else if obj := argObject(args, 0); obj != nil {
			if v := strField(obj, "filter"); v != "" {
				filterName = v
			}
		}
	}
	refs, err := s.listAllReferences()
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	collectionMap := map[string][]string{}
	crows, _ := s.Store.DB.Query(`SELECT collection_id, reference_id FROM topic_collection_items`)
	if crows != nil {
		for crows.Next() {
			var cid, rid string
			if crows.Scan(&cid, &rid) == nil {
				collectionMap[rid] = append(collectionMap[rid], cid)
			}
		}
		crows.Close()
	}
	out := []topicItem{}
	for _, r := range refs {
		hasComments := r.CommentAnalysis != nil
		hasBreakdown := r.Deconstruct != nil
		switch filterName {
		case "both":
			if !hasComments || !hasBreakdown {
				continue
			}
		case "comments":
			if !hasComments {
				continue
			}
		case "breakdown":
			if !hasBreakdown {
				continue
			}
		case "pending":
			if hasComments || hasBreakdown {
				continue
			}
		}
		ids := collectionMap[r.ID]
		if ids == nil {
			ids = []string{}
		}
		out = append(out, topicItem{Reference: r, CollectionIDs: ids})
	}
	writeOK(w, out)
}

func (s *Server) handleTopicsAssign(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	refID, collectionID := strField(obj, "referenceId"), strField(obj, "collectionId")
	if _, err := s.getReference(refID); err != nil {
		s.writeErr(w, "ERR_NOT_FOUND", "参考条目不存在。")
		return
	}
	_, err := s.Store.DB.Exec(
		`INSERT OR IGNORE INTO topic_collection_items (collection_id, reference_id, added_at) VALUES (?, ?, ?)`,
		collectionID, refID, store.NowISO())
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	writeOK(w, map[string]any{"assigned": true})
}

func (s *Server) handleTopicsRemove(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	_, err := s.Store.DB.Exec(
		`DELETE FROM topic_collection_items WHERE collection_id = ? AND reference_id = ?`,
		strField(obj, "collectionId"), strField(obj, "referenceId"))
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	writeOK(w, map[string]any{"removed": true})
}

// ---------- angles ----------

type Angle struct {
	ID          string  `json:"id"`
	ReferenceID *string `json:"referenceId"`
	AccountID   *string `json:"accountId"`
	Statement   string  `json:"statement"`
	Audience    string  `json:"audience"`
	LocatorText string  `json:"locatorText"`
	Limitations string  `json:"limitations"`
	Notes       string  `json:"notes"`
	CreatedAt   string  `json:"createdAt"`
}

func scanAngle(row interface{ Scan(dest ...any) error }) (Angle, error) {
	var a Angle
	var refID, accountID sql.NullString
	err := row.Scan(&a.ID, &refID, &accountID, &a.Statement, &a.Audience, &a.LocatorText, &a.Limitations, &a.Notes, &a.CreatedAt)
	if err != nil {
		return a, err
	}
	a.ReferenceID = scanNullableString(refID)
	a.AccountID = scanNullableString(accountID)
	return a, nil
}

const angleColumns = `id, reference_id, account_id, statement, audience, locator_text, limitations, notes, created_at`

func (s *Server) getAngle(id string) (Angle, error) {
	return scanAngle(s.Store.DB.QueryRow(`SELECT `+angleColumns+` FROM angles WHERE id = ?`, id))
}

func (s *Server) handleAnglesList(w http.ResponseWriter, args []json.RawMessage) {
	filter := argObject(args, 0)
	rows, err := s.Store.DB.Query(`SELECT ` + angleColumns + ` FROM angles ORDER BY created_at DESC`)
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	defer rows.Close()
	out := []Angle{}
	for rows.Next() {
		a, err := scanAngle(rows)
		if err != nil {
			s.writeErr(w, "ERR_DB", err.Error())
			return
		}
		if v := strField(filter, "referenceId"); v != "" && (a.ReferenceID == nil || *a.ReferenceID != v) {
			continue
		}
		if v := strField(filter, "accountId"); v != "" && (a.AccountID == nil || *a.AccountID != v) {
			continue
		}
		out = append(out, a)
	}
	writeOK(w, out)
}

func (s *Server) handleAnglesCreate(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	statement := strings.TrimSpace(strField(obj, "statement"))
	if statement == "" {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "角度陈述不能为空。")
		return
	}
	id := newUUID()
	now := store.NowISO()
	_, err := s.Store.DB.Exec(
		`INSERT INTO angles (id, reference_id, account_id, statement, audience, locator_text, limitations, notes, created_at)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		id, optStringPtr(obj, "referenceId"), optStringPtr(obj, "accountId"), statement,
		strField(obj, "audience"), strField(obj, "locatorText"), strField(obj, "limitations"),
		strField(obj, "notes"), now)
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	angle, _ := s.getAngle(id)
	writeOK(w, angle)
}

func (s *Server) handleAnglesUpdate(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	id := strField(obj, "id")
	if _, err := s.getAngle(id); err != nil {
		s.writeErr(w, "ERR_NOT_FOUND", "角度不存在。")
		return
	}
	cols := map[string]string{
		"statement": "statement", "audience": "audience", "locatorText": "locator_text",
		"limitations": "limitations", "notes": "notes",
	}
	sets := []string{}
	params := []any{}
	for key, col := range cols {
		if v, ok := obj[key].(string); ok {
			sets = append(sets, col+" = ?")
			params = append(params, v)
		}
	}
	if len(sets) > 0 {
		params = append(params, id)
		if _, err := s.Store.DB.Exec(`UPDATE angles SET `+strings.Join(sets, ", ")+` WHERE id = ?`, params...); err != nil {
			s.writeErr(w, "ERR_DB", err.Error())
			return
		}
	}
	angle, _ := s.getAngle(id)
	writeOK(w, angle)
}

func (s *Server) handleAnglesDelete(w http.ResponseWriter, args []json.RawMessage) {
	id := strField(argObject(args, 0), "id")
	if id == "" {
		id = argString(args, 0)
	}
	if _, err := s.Store.DB.Exec(`DELETE FROM angles WHERE id = ?`, id); err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	writeOK(w, map[string]any{"deleted": true})
}

func (s *Server) handleAnglesCreateProject(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	angleID := strField(obj, "angleId")
	title := strings.TrimSpace(strField(obj, "title"))
	angle, err := s.getAngle(angleID)
	if err != nil {
		s.writeErr(w, "ERR_NOT_FOUND", "角度不存在。")
		return
	}
	if title == "" {
		title = angle.Statement
	}
	input := map[string]any{
		"title": title, "goal": angle.Statement, "sourceAngleId": angleID,
	}
	if angle.AccountID != nil {
		input["accountId"] = *angle.AccountID
	}
	if angle.ReferenceID != nil {
		input["sourceRefId"] = *angle.ReferenceID
	}
	project, err := s.createProjectInternal(input)
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	writeOK(w, project)
}
