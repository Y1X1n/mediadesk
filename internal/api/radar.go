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
	exposure := liveReferenceFilter
	scope := "live"
	if filter["archived"] == true {
		exposure = retiredReferenceFilter
		scope = "archived"
	}
	conds := []string{exposure}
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
	s.attachDuplicateMarks(out, scope)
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
	s.importMaterialFile(w, args, "csv")
}

func (s *Server) handleRadarImportJson(w http.ResponseWriter, args []json.RawMessage) {
	s.importMaterialFile(w, args, "json")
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
