package api

import (
	"bytes"
	"encoding/csv"
	"encoding/json"
	"net/http"
	"sort"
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
