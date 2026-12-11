package api

import (
	"bytes"
	"encoding/csv"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"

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
		_ = s.Store.DB.QueryRow(
			`SELECT COUNT(*) FROM references_items WHERE status = 'active' AND `+cond, condParams...).Scan(&count)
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
	orderBy := "created_at DESC"
	switch strFieldDef(filter, "sort", "latest") {
	case "likes":
		orderBy = "(likes IS NULL) ASC, likes DESC, created_at DESC"
	case "collects":
		orderBy = "(collects IS NULL) ASC, collects DESC, created_at DESC"
	case "fans":
		orderBy = "(fans IS NULL) ASC, fans DESC, created_at DESC"
	}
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
	conds, params := discoverFilterConditions(filter)
	refs, err := s.queryReferencesWhere(strings.Join(conds, " AND "), params, 100000, 0, "created_at DESC")
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	strOrEmpty := func(v *string) string {
		if v == nil {
			return ""
		}
		return *v
	}
	var buf bytes.Buffer
	wr := csv.NewWriter(&buf)
	_ = wr.Write([]string{"id", "title", "url", "author", "platform", "category", "views", "likes", "comments", "shares", "collects", "fans", "publishedAt", "status"})
	for _, r := range refs {
		num := func(v *int64) string {
			if v == nil {
				return ""
			}
			return jsonNumber(*v)
		}
		_ = wr.Write([]string{
			r.ID, r.Title, strOrEmpty(r.URL), r.Author, r.Platform, r.Category,
			num(r.Views), num(r.Likes), num(r.Comments), num(r.Shares), num(r.Collects), num(r.Fans),
			strOrEmpty(r.PublishedAt), r.Status,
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
