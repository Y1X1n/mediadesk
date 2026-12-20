package api

import (
	"database/sql"
	"encoding/json"
	"errors"
	"mime"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"mediadesk-go/internal/playbook"
	"mediadesk-go/internal/store"
	"mediadesk-go/internal/workspace"
)

var validAssetKinds = []string{"ref_video", "product_media", "broll_proof", "review_cut", "comment_shot"}

func validAssetKind(kind string) bool {
	for _, k := range validAssetKinds {
		if k == kind {
			return true
		}
	}
	return false
}

func parseTagsJSON(raw string) []string {
	var tags []string
	if json.Unmarshal([]byte(raw), &tags) != nil || tags == nil {
		return []string{}
	}
	return tags
}

func assetRowToDTO(a store.PlaybookAssetRow) map[string]any {
	return map[string]any{
		"id": a.ID, "productId": a.ProductID, "kind": a.Kind, "title": a.Title,
		"relPath": a.RelPath, "sha256": a.SHA256, "mimeType": a.MimeType,
		"sizeBytes": a.SizeBytes, "durationSec": a.DurationSec, "tags": parseTagsJSON(a.TagsJSON),
		"sourceRefId": a.SourceRefID, "notes": a.Notes, "usageCount": a.UsageCount,
		"previewUrl": "/playbook-assets/" + a.ID, "createdAt": a.CreatedAt, "updatedAt": a.UpdatedAt,
	}
}

func (s *Server) handlePlaybookAssetFile(w http.ResponseWriter, r *http.Request) {
	id := strings.Trim(strings.TrimPrefix(r.URL.Path, "/playbook-assets/"), "/")
	if id == "" {
		http.NotFound(w, r)
		return
	}
	row, err := s.Store.GetPlaybookAsset(id)
	if err != nil || row.DeletedAt != nil {
		http.NotFound(w, r)
		return
	}
	abs, err := workspace.SafeJoin(s.Store.WorkspaceRoot, row.RelPath)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	http.ServeFile(w, r, abs)
}

func (s *Server) handleAssetList(w http.ResponseWriter, args []json.RawMessage) {
	filter := argObject(args, 0)
	items, err := s.Store.ListPlaybookAssets(strField(filter, "productId"), strField(filter, "kind"), strField(filter, "query"))
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	out := make([]map[string]any, 0, len(items))
	for _, a := range items {
		out = append(out, assetRowToDTO(a))
	}
	writeOK(w, map[string]any{"items": out, "kinds": validAssetKinds})
}

func mimeForPath(path string) string {
	if m := mime.TypeByExtension(strings.ToLower(filepath.Ext(path))); m != "" {
		return m
	}
	switch strings.ToLower(filepath.Ext(path)) {
	case ".mp4":
		return "video/mp4"
	case ".mov":
		return "video/quicktime"
	case ".webm":
		return "video/webm"
	case ".url":
		return "text/uri-list"
	case ".txt":
		return "text/plain; charset=utf-8"
	}
	return "application/octet-stream"
}

func (s *Server) resolveLocalSource(raw string) (string, error) {
	src := strings.TrimSpace(raw)
	if src == "" {
		return "", errors.New("请提供本地素材文件路径。")
	}
	if strings.HasPrefix(src, "file://") {
		src = strings.TrimPrefix(src, "file://")
	}
	if !filepath.IsAbs(src) {
		full, err := workspace.SafeJoin(s.Store.WorkspaceRoot, src)
		if err != nil {
			return "", err
		}
		src = full
	}
	info, err := os.Stat(src)
	if err != nil {
		return "", err
	}
	if info.IsDir() {
		return "", errors.New("素材路径必须是文件，不能是目录。")
	}
	return src, nil
}

func (s *Server) handleAssetImportLocal(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	kind := strings.TrimSpace(strFieldDef(obj, "kind", "ref_video"))
	if !validAssetKind(kind) {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "素材类型只能是 ref_video / product_media / broll_proof / review_cut / comment_shot。")
		return
	}
	srcRaw := strField(obj, "path")
	if srcRaw == "" {
		srcRaw = strField(obj, "localPath")
	}
	src, err := s.resolveLocalSource(srcRaw)
	if err != nil {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "素材文件不可读："+err.Error())
		return
	}
	pidStr := strings.TrimSpace(strField(obj, "productId"))
	var productID *string
	if pidStr != "" {
		if _, err := s.Store.GetPlaybookProduct(pidStr); errors.Is(err, sql.ErrNoRows) {
			s.writeErr(w, "ERR_NOT_FOUND", "商品档案不存在。")
			return
		} else if err != nil {
			s.writeErr(w, "ERR_DB", err.Error())
			return
		}
		productID = &pidStr
	}
	sha, size, err := workspace.HashFile(src)
	if err != nil {
		s.writeErr(w, "ERR_IO", err.Error())
		return
	}
	if existing, ok, err := s.Store.FindPlaybookAssetBySHA(sha); err == nil && ok {
		writeOK(w, map[string]any{"asset": assetRowToDTO(existing), "deduped": true})
		return
	}
	now := store.NowISO()
	shortID := strings.ReplaceAll(newUUID(), "-", "")
	shortID = shortID[:8]
	title := strings.TrimSpace(strField(obj, "title"))
	if title == "" {
		title = strings.TrimSuffix(filepath.Base(src), filepath.Ext(src))
	}
	slug := strings.TrimSpace(strField(obj, "slug"))
	if slug == "" {
		slug = title
	}
	rel, copiedSHA, copiedSize, err := workspace.ImportAssetFromFile(s.Store.WorkspaceRoot, src, kind, slug, shortID, time.Now())
	if err != nil {
		s.writeErr(w, "ERR_IO", err.Error())
		return
	}
	if copiedSHA == "" {
		copiedSHA = sha
	}
	if copiedSize > 0 {
		size = copiedSize
	}
	duration, _ := numField(obj, "durationSec")
	tags := []string{}
	if rawTags, ok := obj["tags"]; ok {
		tags = cleanStringList(rawTags, 12)
	}
	tb, _ := json.Marshal(tags)
	asset := store.PlaybookAssetRow{
		ID: newUUID(), ProductID: productID, Kind: kind, Title: title, RelPath: rel,
		SHA256: copiedSHA, MimeType: mimeForPath(src), SizeBytes: size, DurationSec: duration,
		TagsJSON: string(tb), SourceRefID: strings.TrimSpace(strField(obj, "sourceRefId")),
		Notes: strings.TrimSpace(strField(obj, "notes")), CreatedAt: now, UpdatedAt: now,
	}
	if asset.MimeType == "" {
		asset.MimeType = mimeForPath(rel)
	}
	if err := s.Store.InsertPlaybookAsset(asset); err != nil {
		_ = workspace.RemoveWorkspaceFile(s.Store.WorkspaceRoot, rel)
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	writeOK(w, map[string]any{"asset": assetRowToDTO(asset), "deduped": false})
}

func (s *Server) handleAssetUpdate(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	id := strings.TrimSpace(strField(obj, "id"))
	if id == "" {
		id = strings.TrimSpace(argString(args, 0))
	}
	row, err := s.Store.GetPlaybookAsset(id)
	if errors.Is(err, sql.ErrNoRows) || row.DeletedAt != nil {
		s.writeErr(w, "ERR_NOT_FOUND", "素材不存在。")
		return
	}
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	if _, ok := obj["title"]; ok {
		if v := strings.TrimSpace(strField(obj, "title")); v != "" {
			row.Title = v
		}
	}
	if _, ok := obj["kind"]; ok {
		kind := strings.TrimSpace(strField(obj, "kind"))
		if !validAssetKind(kind) {
			s.writeErr(w, "ERR_INVALID_ARGUMENT", "素材类型不合法。")
			return
		}
		row.Kind = kind
	}
	if _, ok := obj["notes"]; ok {
		row.Notes = strings.TrimSpace(strField(obj, "notes"))
	}
	if f, ok := numField(obj, "durationSec"); ok {
		row.DurationSec = f
	}
	if rawTags, ok := obj["tags"]; ok {
		tb, _ := json.Marshal(cleanStringList(rawTags, 12))
		row.TagsJSON = string(tb)
	}
	row.UpdatedAt = store.NowISO()
	if err := s.Store.UpdatePlaybookAsset(row); err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	writeOK(w, map[string]any{"asset": assetRowToDTO(row)})
}

func (s *Server) handleAssetDelete(w http.ResponseWriter, args []json.RawMessage) {
	id := strings.TrimSpace(argString(args, 0))
	if id == "" {
		id = strings.TrimSpace(strField(argObject(args, 0), "id"))
	}
	if err := s.Store.SoftDeletePlaybookAsset(id, store.NowISO()); errors.Is(err, sql.ErrNoRows) {
		s.writeErr(w, "ERR_NOT_FOUND", "素材不存在。")
		return
	} else if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	writeOK(w, map[string]any{"deletedId": id, "trashKind": "asset"})
}

// ---------- Corpus library ----------

func corpusRowToDTO(c store.PlaybookCorpusRow) map[string]any {
	var meta any = map[string]any{}
	_ = json.Unmarshal([]byte(c.MetaJSON), &meta)
	return map[string]any{
		"id": c.ID, "productId": c.ProductID, "category": c.Category, "categoryLabel": playbook.CorpusCategoryLabel(c.Category),
		"title": c.Title, "content": c.Content, "meta": meta, "tags": parseTagsJSON(c.TagsJSON),
		"sourceType": c.SourceType, "sourceId": c.SourceID, "usageCount": c.UsageCount, "winCount": c.WinCount,
		"createdAt": c.CreatedAt, "updatedAt": c.UpdatedAt,
	}
}

func (s *Server) handleCorpusList(w http.ResponseWriter, args []json.RawMessage) {
	filter := argObject(args, 0)
	rows, err := s.Store.ListPlaybookCorpus(strField(filter, "productId"), strField(filter, "category"), strField(filter, "query"))
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	items := make([]map[string]any, 0, len(rows))
	for _, c := range rows {
		items = append(items, corpusRowToDTO(c))
	}
	cats := []map[string]string{}
	for _, c := range playbook.CorpusCategories() {
		cats = append(cats, map[string]string{"id": c, "label": playbook.CorpusCategoryLabel(c)})
	}
	writeOK(w, map[string]any{"items": items, "categories": cats})
}

func (s *Server) handleCorpusSave(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	now := store.NowISO()
	id := strings.TrimSpace(strField(obj, "id"))
	existing := store.PlaybookCorpusRow{}
	if id != "" {
		row, err := s.Store.GetPlaybookCorpus(id)
		if errors.Is(err, sql.ErrNoRows) {
			s.writeErr(w, "ERR_NOT_FOUND", "语料条目不存在。")
			return
		}
		if err != nil {
			s.writeErr(w, "ERR_DB", err.Error())
			return
		}
		if row.DeletedAt != nil {
			s.writeErr(w, "ERR_NOT_FOUND", "语料条目已在回收站。")
			return
		}
		existing = row
	}
	category := strings.TrimSpace(strFieldDef(obj, "category", existing.Category))
	if !playbook.ValidateCorpusCategory(category) {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "语料分类只能是 hook / structure / proof / pain_quote / transition_cta / anti_pattern。")
		return
	}
	content := strings.TrimSpace(strFieldDef(obj, "content", existing.Content))
	if content == "" {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "语料内容不能为空。")
		return
	}
	title := strings.TrimSpace(strField(obj, "title"))
	if title == "" {
		title = existing.Title
	}
	if title == "" {
		title = playbook.CorpusCategoryLabel(category)
	}
	row := existing
	if id == "" {
		row.ID = newUUID()
		row.CreatedAt = now
		row.SourceType = "manual"
		row.MetaJSON = "{}"
		row.TagsJSON = "[]"
	}
	row.Category, row.Title, row.Content = category, title, content
	if pidStr := strings.TrimSpace(strField(obj, "productId")); pidStr != "" {
		if _, err := s.Store.GetPlaybookProduct(pidStr); errors.Is(err, sql.ErrNoRows) {
			s.writeErr(w, "ERR_NOT_FOUND", "商品档案不存在。")
			return
		} else if err != nil {
			s.writeErr(w, "ERR_DB", err.Error())
			return
		}
		p := pidStr
		row.ProductID = &p
	} else if _, ok := obj["productId"]; ok && pidStr == "" {
		row.ProductID = nil
	}
	if _, ok := obj["sourceType"]; ok {
		st := strings.TrimSpace(strField(obj, "sourceType"))
		if st != "" {
			row.SourceType = st
		}
	}
	if _, ok := obj["sourceId"]; ok {
		row.SourceID = strings.TrimSpace(strField(obj, "sourceId"))
	}
	row.MetaJSON = marshalField(obj, "meta", row.MetaJSON)
	if rawTags, ok := obj["tags"]; ok {
		tb, _ := json.Marshal(cleanStringList(rawTags, 12))
		row.TagsJSON = string(tb)
	}
	row.UpdatedAt = now
	var err error
	if id == "" {
		err = s.Store.InsertPlaybookCorpus(row)
	} else {
		err = s.Store.UpdatePlaybookCorpus(row)
	}
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	writeOK(w, map[string]any{"corpus": corpusRowToDTO(row)})
}

func (s *Server) handleCorpusImportFromBreakdown(w http.ResponseWriter, args []json.RawMessage) {
	refID := strings.TrimSpace(argString(args, 0))
	opts := argObject(args, 1)
	if refID == "" {
		obj := argObject(args, 0)
		refID = strings.TrimSpace(strField(obj, "refId"))
		if refID == "" {
			refID = strings.TrimSpace(strField(obj, "referenceId"))
		}
		if len(args) == 1 {
			opts = obj
		}
	}
	ref, err := s.Store.GetPlaybookReference(refID)
	if errors.Is(err, sql.ErrNoRows) || ref.DeletedAt != nil {
		s.writeErr(w, "ERR_NOT_FOUND", "参考片/拆片不存在。")
		return
	}
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	if strings.TrimSpace(ref.BreakdownJSON) == "" {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "该参考片还没有拆片内容，请先完成 5 层骨相拆片。")
		return
	}
	var bd playbook.ReferenceBreakdown
	if err := json.Unmarshal([]byte(ref.BreakdownJSON), &bd); err != nil {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "拆片 JSON 无法读取。")
		return
	}
	candidates := playbook.ExtractCorpusCandidates(bd)
	if len(candidates) == 0 {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "没有可提炼的语料卡片。")
		return
	}
	pidStr := strings.TrimSpace(strField(opts, "productId"))
	if pidStr == "" && ref.ProductID != nil {
		pidStr = *ref.ProductID
	}
	var productID *string
	if pidStr != "" {
		if _, err := s.Store.GetPlaybookProduct(pidStr); errors.Is(err, sql.ErrNoRows) {
			s.writeErr(w, "ERR_NOT_FOUND", "商品档案不存在。")
			return
		} else if err != nil {
			s.writeErr(w, "ERR_DB", err.Error())
			return
		}
		productID = &pidStr
	}
	existing, _ := s.Store.ListPlaybookCorpus(pidStr, "", "")
	seen := map[string]bool{}
	for _, c := range existing {
		seen[c.Category+"|"+c.Content+"|"+c.SourceID] = true
	}
	now := store.NowISO()
	created := []map[string]any{}
	skipped := 0
	for _, cand := range candidates {
		key := cand.Category + "|" + cand.Content + "|" + ref.ID
		if seen[key] {
			skipped++
			continue
		}
		metaJSON := "{}"
		if len(cand.Meta) > 0 {
			if b, err := json.Marshal(cand.Meta); err == nil {
				metaJSON = string(b)
			}
		}
		tagsJSON := "[]"
		if len(cand.Tags) > 0 {
			if b, err := json.Marshal(cand.Tags); err == nil {
				tagsJSON = string(b)
			}
		}
		row := store.PlaybookCorpusRow{
			ID: newUUID(), ProductID: productID, Category: cand.Category, Title: cand.Title,
			Content: cand.Content, MetaJSON: metaJSON, TagsJSON: tagsJSON,
			SourceType: "breakdown", SourceID: ref.ID, CreatedAt: now, UpdatedAt: now,
		}
		if err := s.Store.InsertPlaybookCorpus(row); err != nil {
			s.writeErr(w, "ERR_DB", err.Error())
			return
		}
		seen[key] = true
		created = append(created, corpusRowToDTO(row))
	}
	writeOK(w, map[string]any{"created": len(created), "skipped": skipped, "items": created})
}

func (s *Server) handleCorpusDelete(w http.ResponseWriter, args []json.RawMessage) {
	id := strings.TrimSpace(argString(args, 0))
	if id == "" {
		id = strings.TrimSpace(strField(argObject(args, 0), "id"))
	}
	if err := s.Store.SoftDeletePlaybookCorpus(id, store.NowISO()); errors.Is(err, sql.ErrNoRows) {
		s.writeErr(w, "ERR_NOT_FOUND", "语料条目不存在。")
		return
	} else if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	writeOK(w, map[string]any{"deletedId": id, "trashKind": "corpus"})
}
