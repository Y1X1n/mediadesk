package api

import (
	"bytes"
	"encoding/csv"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"

	"mediadesk-go/internal/ai"
	"mediadesk-go/internal/store"
)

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
	out := make([]map[string]any, 0, len(discoverColumns))
	for _, col := range discoverColumns {
		key := col["key"]
		cond, condParams := discoverColumnCondition(key)
		var count int
		if err := s.Store.DB.QueryRow(
			`SELECT COUNT(*) FROM references_items WHERE status = 'active' AND `+cond, condParams...).Scan(&count); err != nil {
			s.writeErr(w, "ERR_DB", err.Error())
			return
		}
		out = append(out, map[string]any{"key": key, "label": col["label"], "count": count})
	}
	writeOK(w, out)
}

// discoverColumnCondition returns the SQL condition for a discover column
// key (shared by list filtering and column counting so they cannot drift).
func discoverColumnCondition(key string) (string, []any) {
	switch key {
	case "douyin", "xiaohongshu", "youtube", "github":
		return "platform = ?", []any{key}
	case "lowfan":
		return "fans IS NOT NULL AND fans < 5000 AND likes IS NOT NULL AND likes >= 500", nil
	case "zhishi":
		return "collects IS NOT NULL AND likes IS NOT NULL AND likes > 0 AND collects * 2 >= likes", nil
	case "aigc":
		return "(category = 'aigc' OR lower(title) LIKE '%ai%' OR lower(category) LIKE '%ai%')", nil
	case "checklist":
		return "(category = 'checklist' OR title LIKE '%清单%')", nil
	default:
		return "1 = 1", nil
	}
}

// discoverFilterConditions builds the WHERE conditions for list/export from
// the same filter object so both paths return identical result sets.
func discoverFilterConditions(filter map[string]any) ([]string, []any) {
	status := strFieldDef(filter, "status", "active")
	conds := []string{"status = ?"}
	params := []any{status}
	if filter["starredOnly"] == true {
		conds = append(conds, "is_starred = 1")
	}
	if filter["lowFansOnly"] == true {
		conds = append(conds, "fans IS NOT NULL AND fans < 5000")
	}
	if keyword := strings.ToLower(strings.TrimSpace(strField(filter, "keyword"))); keyword != "" {
		cond, kwParams := keywordCondition(keyword)
		conds = append(conds, cond)
		params = append(params, kwParams...)
	}
	if column := strField(filter, "column"); column != "" {
		cond, colParams := discoverColumnCondition(column)
		conds = append(conds, cond)
		params = append(params, colParams...)
	}
	return conds, params
}

func (s *Server) handleDiscoverList(w http.ResponseWriter, args []json.RawMessage) {
	filter := argObject(args, 0)
	conds, params := discoverFilterConditions(filter)
	queryLimit := 2000
	if v, ok := filter["limit"].(float64); ok && v > 0 {
		queryLimit = int(v)
	}
	queryOffset := 0
	if v, ok := filter["offset"].(float64); ok && v > 0 {
		queryOffset = int(v)
	}
	orderBy := referenceSortOrder(strFieldDef(filter, "sort", "latest"))
	rows, err := s.queryReferencesWhere(strings.Join(conds, " AND "), params, queryLimit, queryOffset, orderBy)
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	writeOK(w, rows)
}

func (s *Server) handleDiscoverSetStatus(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	id := strField(obj, "id")
	if id == "" {
		id = argString(args, 0)
	}
	status := strField(obj, "status")
	if status == "" {
		status = argString(args, 1)
	}
	if status != "active" && status != "junk" && status != "hidden" {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "请选择正常素材、已隐藏或不合适。")
		return
	}
	result, err := s.Store.DB.Exec(`UPDATE references_items SET status = ?, updated_at = ? WHERE id = ?`,
		status, store.NowISO(), id)
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	count, err := result.RowsAffected()
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	if count == 0 {
		s.writeErr(w, "ERR_NOT_FOUND", "参考条目不存在。")
		return
	}
	ref, err := s.getReference(id)
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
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
	if strField(obj, "sourceLayer") == "douyin_public" {
		if idPtr == nil || urlPtr == nil || !ai.IsCanonicalDouyinWork(*urlPtr, *idPtr) {
			s.writeErr(w, "ERR_INVALID_ARGUMENT", "尚未定位到有效的抖音作品，不能入库。")
			return
		}
		// One SQLite statement: concurrent partial reads cannot erase a saved
		// title or transcript. Avoid the update path used by general imports.
		id, now := newUUID(), store.NowISO()
		result, err := s.Store.DB.Exec(
			`INSERT INTO references_items (id,source,source_item_id,url,title,author,observed_at,views,likes,comments,
              shares,fans,content_text,created_at,updated_at,platform,collects,duration_sec)
             SELECT ?, 'url_fetch', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'douyin', ?, ?
             WHERE NOT EXISTS (SELECT 1 FROM references_items
               WHERE source_item_id=? AND (platform='douyin' OR source='url_fetch'))`,
			id, *idPtr, *urlPtr, title, strField(obj, "author"), now, numPtr("views"), numPtr("likes"), numPtr("comments"),
			numPtr("shares"), numPtr("fans"), strField(obj, "contentText"), now, now, numPtr("collects"), numPtr("durationSec"), *idPtr)
		if err != nil {
			s.writeErr(w, "ERR_DB", err.Error())
			return
		}
		if rows, _ := result.RowsAffected(); rows == 0 {
			s.writeErr(w, "ERR_ALREADY_EXISTS", "该作品已在素材库中，未覆盖已有记录。")
			return
		}
		ref, err := s.getReference(id)
		if err != nil {
			s.writeErr(w, "ERR_DB", err.Error())
			return
		}
		writeOK(w, ref)
		return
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
	conds, params := discoverFilterConditions(filter)
	// A supplied selection is always an intersection with the visible filter.
	// Stale/empty selections must never silently export the entire library.
	selected := 0
	if input, ok := filter["referenceIds"]; ok {
		values, valid := input.([]any)
		if !valid || len(values) == 0 || len(values) > 100000 {
			s.writeErr(w, "ERR_INVALID_ARGUMENT", "请选择需要导出的素材。")
			return
		}
		ids := map[string]bool{}
		for _, v := range values {
			id, valid := v.(string)
			if !valid || strings.TrimSpace(id) == "" || ids[id] {
				s.writeErr(w, "ERR_INVALID_ARGUMENT", "勾选项无效，请重新选择。")
				return
			}
			ids[id] = true
		}
		selected = len(values)
		raw, _ := json.Marshal(values)
		conds = append(conds, `id IN (SELECT value FROM json_each(?))`)
		params = append(params, string(raw))
	}
	where := strings.Join(conds, " AND ")
	var count int
	if err := s.Store.DB.QueryRow(`SELECT COUNT(*) FROM references_items WHERE `+where, params...).Scan(&count); err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	if count > 100000 {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "结果超过十万条，请缩小筛选范围后再导出。")
		return
	}
	refs, err := s.queryReferencesWhere(where, params, 100000, 0, referenceSortOrder(strField(filter, "sort")))
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	if len(refs) != count || selected > 0 && selected != len(refs) {
		s.writeErr(w, "ERR_STATE_CHANGED", "素材已变化，请重新核对筛选或勾选项。")
		return
	}
	protected := 0
	// CSV is often opened directly in a spreadsheet. Keep untrusted text
	// literal rather than allowing formula-looking metadata to be evaluated.
	safeText := func(value string) string {
		clean := strings.TrimSpace(value)
		if strings.HasPrefix(value, "\t") || strings.HasPrefix(value, "\r") || strings.HasPrefix(value, "\n") ||
			(len(clean) > 0 && strings.ContainsAny(clean[:1], "=+-@")) {
			protected++
			return "'" + value
		}
		return value
	}
	strOrEmpty := func(v *string) string {
		if v == nil {
			return ""
		}
		return *v
	}
	var buf bytes.Buffer
	wr := csv.NewWriter(&buf)
	_ = wr.Write([]string{"id", "title", "url", "author", "platform", "category", "views", "likes", "comments", "shares", "collects", "fans", "publishedAt", "status", "contentText", "source", "sourceItemId", "isStarred"})
	for _, r := range refs {
		num := func(v *int64) string {
			if v == nil {
				return ""
			}
			return jsonNumber(*v)
		}
		_ = wr.Write([]string{
			safeText(r.ID), safeText(r.Title), safeText(strOrEmpty(r.URL)), safeText(r.Author), safeText(r.Platform), safeText(r.Category),
			num(r.Views), num(r.Likes), num(r.Comments), num(r.Shares), num(r.Collects), num(r.Fans),
			safeText(strOrEmpty(r.PublishedAt)), safeText(r.Status), safeText(r.ContentText), safeText(r.Source), safeText(strOrEmpty(r.SourceItemID)), fmt.Sprint(r.IsStarred),
		})
	}
	wr.Flush()
	if err := wr.Error(); err != nil {
		s.writeErr(w, "ERR_IO", err.Error())
		return
	}
	writeOK(w, map[string]any{"csv": buf.String(), "count": len(refs), "protected": protected})
}

func jsonNumber(v int64) string {
	return strings.TrimSpace(jsonNumberRaw(v))
}

func jsonNumberRaw(v int64) string {
	data, _ := json.Marshal(v)
	return string(data)
}

// ---------- discover sync (refresh hotspot source, then import into references) ----------

func (s *Server) handleDiscoverSync(w http.ResponseWriter, args []json.RawMessage) {
	column := argString(args, 0)
	if column == "" {
		column = strField(argObject(args, 0), "column")
	}
	sourceKeys := map[string][]string{
		"douyin": {"douyin"},
		"github": {"github"},
	}
	keys, mapped := sourceKeys[column]
	if !mapped {
		notes := map[string]string{
			"xiaohongshu": "小红书栏目数据源为明日之星导入，请使用“导入明日之星数据”，或在资料搜索/口令解析里抓取。",
			"youtube":     "YouTube 栏目暂无自动拉取源，请用口令解析或资料搜索导入。",
			"checklist":   "清单类来自明日之星子集，请使用“导入明日之星数据”。",
			"aigc":        "AIGC 栏目来自明日之星子集，请使用“导入明日之星数据”。",
			"zhishi":      "知识大赏来自明日之星子集，请使用“导入明日之星数据”。",
			"lowfan":      "低粉爆款来自明日之星子集，请使用“导入明日之星数据”。",
		}
		note := notes[column]
		if note == "" {
			note = "该栏目暂无自动拉取源。"
		}
		writeOK(w, map[string]any{"fetched": 0, "inserted": 0, "updated": 0, "note": note})
		return
	}
	if err := s.ensureHotspotSources(); err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	fetched, inserted, updated := 0, 0, 0
	for _, key := range keys {
		var feedID, feedName, feedURL string
		err := s.Store.DB.QueryRow(
			`SELECT id, name, url FROM news_feeds WHERE category = ?`, "hotspot-"+key).
			Scan(&feedID, &feedName, &feedURL)
		if err != nil {
			continue
		}
		added, _ := s.refreshOneHotspotSource(feedID, feedName, feedURL, key)
		fetched += added
		rows, err := s.Store.DB.Query(
			`SELECT title, url, summary, source_name, published_at FROM news_items
			 WHERE feed_id = ? ORDER BY published_at DESC LIMIT 100`, feedID)
		if err != nil {
			continue
		}
		type newsRow struct{ title, url, summary, sourceName, published string }
		items := []newsRow{}
		for rows.Next() {
			var nr newsRow
			if rows.Scan(&nr.title, &nr.url, &nr.summary, &nr.sourceName, &nr.published) == nil {
				items = append(items, nr)
			}
		}
		rows.Close()
		for _, item := range items {
			urlVal := item.url
			published := item.published
			_, isNew, uerr := s.upsertParsedRef(parsedRef{
				Source: "discover_sync", SourceItemID: &urlVal, URL: &urlVal,
				Title: item.title, Author: item.sourceName, PublishedAt: &published,
				ContentText: item.summary, Platform: column, Category: column,
			})
			if uerr != nil {
				continue
			}
			if isNew {
				inserted++
			} else {
				updated++
			}
		}
	}
	writeOK(w, map[string]any{
		"fetched": fetched, "inserted": inserted, "updated": updated,
		"note": fmt.Sprintf("已刷新 %d 个来源并同步 %d 条到发现库", len(keys), inserted+updated),
	})
}
