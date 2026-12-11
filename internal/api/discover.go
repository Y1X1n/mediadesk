package api

import (
	"bytes"
	"encoding/csv"
	"encoding/json"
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
