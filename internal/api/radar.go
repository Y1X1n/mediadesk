package api

import (
	"context"
	"encoding/json"
	"net/http"
	"strings"
	"time"

	"mediadesk-go/internal/store"
)

func (s *Server) handleRadarList(w http.ResponseWriter, args []json.RawMessage) {
	filter := argObject(args, 0)
	conds := []string{}
	params := []any{}
	if keyword := strings.ToLower(strings.TrimSpace(strField(filter, "keyword"))); keyword != "" {
		cond, kwParams := keywordCondition(keyword)
		conds = append(conds, cond)
		params = append(params, kwParams...)
	}
	if source := strField(filter, "source"); source != "" {
		conds = append(conds, "source = ?")
		params = append(params, source)
	}
	if filter["starredOnly"] == true {
		conds = append(conds, "is_starred = 1")
	}
	if filter["lowFansHighLikes"] == true {
		conds = append(conds, "fans IS NOT NULL AND fans < 5000 AND likes IS NOT NULL AND likes >= 500")
	}
	queryLimit := 2000
	if limit, ok := filter["limit"].(float64); ok && limit > 0 {
		queryLimit = int(limit)
	}
	queryOffset := 0
	if v, ok := filter["offset"].(float64); ok && v > 0 {
		queryOffset = int(v)
	}
	out, err := s.queryReferencesWhere(strings.Join(conds, " AND "), params, queryLimit, queryOffset, referenceSortOrder(strFieldDef(filter, "sort", "latest")))
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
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

// ---------- radar external import/search (frontend contract) ----------

func (s *Server) handleRadarSearch(w http.ResponseWriter, args []json.RawMessage) {
	if !s.aiOrErr(w) {
		return
	}
	obj := argObject(args, 0)
	query := firstArgString(args, obj, "query")
	count := 12
	if len(args) > 1 {
		var n int
		if json.Unmarshal(args[1], &n) == nil && n > 0 {
			count = n
		}
	} else if v, ok := obj["count"].(float64); ok && v > 0 {
		count = int(v)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()
	items, err := s.AI.SearchHot(ctx, query, count)
	if err != nil {
		s.writeErr(w, "ERR_PROVIDER_REQUEST", s.sanitizeSecrets(err.Error()))
		return
	}
	writeOK(w, items)
}

func (s *Server) handleRadarImportUrl(w http.ResponseWriter, args []json.RawMessage) {
	target := argString(args, 0)
	if target == "" {
		target = strField(argObject(args, 0), "url")
	}
	if strings.TrimSpace(target) == "" {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "URL 不能为空。")
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 90*time.Second)
	defer cancel()
	page, err := s.fetchPage(ctx, strings.TrimSpace(target))
	if err != nil {
		s.writeErr(w, "ERR_PROVIDER_REQUEST", s.sanitizeSecrets(err.Error()))
		return
	}
	canonical := page.CanonicalURL
	if canonical == "" {
		canonical = strings.TrimSpace(target)
	}
	title := page.Title
	if title == "" || title == "未命名页面" {
		title = "网页抓取：" + canonical
	}
	urlPtr := canonical
	ref, isNew, err := s.upsertParsedRef(parsedRef{
		Source: "url_fetch", SourceItemID: &urlPtr, URL: &urlPtr,
		Title: title, Author: page.Author, PublishedAt: page.PublishedAt,
		ContentText: page.ContentMarkdown, Platform: platformOfResearchURL(canonical),
	})
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	writeOK(w, map[string]any{"item": ref, "created": isNew})
}
