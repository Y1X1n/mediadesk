package api

import (
	"database/sql"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"time"

	"mediadesk-go/internal/playbook"
	"mediadesk-go/internal/store"
	"mediadesk-go/internal/workspace"
)

func parseCitationsJSON(raw string) []playbook.CitationSnapshot {
	out := []playbook.CitationSnapshot{}
	if strings.TrimSpace(raw) == "" {
		return out
	}
	_ = json.Unmarshal([]byte(raw), &out)
	if out == nil {
		return []playbook.CitationSnapshot{}
	}
	return out
}

func (s *Server) citationsFromArgs(obj map[string]any) []playbook.CitationSnapshot {
	raw, ok := obj["citations"]
	if !ok || raw == nil {
		return nil
	}
	b, _ := json.Marshal(raw)
	var items []playbook.CitationSnapshot
	if json.Unmarshal(b, &items) != nil {
		return nil
	}
	return items
}

// resolveCitations turns selected @ references into authoritative snapshots and
// increments usage counters for referenced corpus cards and assets.
func (s *Server) resolveCitations(productID string, input []playbook.CitationSnapshot) []playbook.CitationSnapshot {
	out := []playbook.CitationSnapshot{}
	seen := map[string]bool{}
	now := store.NowISO()
	facts, _ := s.Store.ListPlaybookFacts(productID)
	factByKey := map[string]store.PlaybookFactRow{}
	for _, f := range facts {
		factByKey[f.FieldKey] = f
	}
	for _, c := range input {
		kind := strings.TrimSpace(c.Kind)
		id := strings.TrimSpace(c.ID)
		if !playbook.ValidCitationKind(kind) || id == "" {
			continue
		}
		key := kind + ":" + id
		if seen[key] {
			continue
		}
		snap := playbook.CitationSnapshot{Kind: kind, ID: id, CapturedAt: now, Meta: map[string]any{}}
		resolved := false
		switch kind {
		case "fact":
			if f, ok := factByKey[id]; ok {
				def, _ := playbook.FieldOf(id)
				snap.Title = def.Label
				snap.Content = strings.TrimSpace(f.ValueText)
				if snap.Content == "" {
					snap.Content = "（待确认）"
				}
				snap.Meta = map[string]any{"field": id, "status": f.Status, "source": f.SourceNote}
				resolved = true
			}
		case "corpus":
			if row, err := s.Store.GetPlaybookCorpus(id); err == nil && row.DeletedAt == nil {
				snap.Title, snap.Content = row.Title, row.Content
				snap.Meta = map[string]any{"category": row.Category, "categoryLabel": playbook.CorpusCategoryLabel(row.Category), "sourceType": row.SourceType}
				resolved = true
				_ = s.Store.IncrementCorpusUsage(id, 1)
			}
		case "asset":
			if row, err := s.Store.GetPlaybookAsset(id); err == nil && row.DeletedAt == nil {
				snap.Title = row.Title
				snap.Content = strings.TrimSpace("素材 " + row.Kind + " · " + row.RelPath)
				snap.Meta = map[string]any{"kind": row.Kind, "relPath": row.RelPath, "mimeType": row.MimeType, "previewUrl": "/playbook-assets/" + row.ID}
				resolved = true
				_ = s.Store.IncrementAssetUsage(id, 1)
			}
		case "breakdown", "mother":
			if row, err := s.Store.GetPlaybookReference(id); err == nil && row.DeletedAt == nil {
				snap.Title = row.Title
				if kind == "mother" || row.Tier == "own_mother" {
					if kind == "mother" {
						snap.Content = truncateText(row.Transcript, 4000)
						if snap.Content == "" {
							snap.Content = row.Title + "（自营母片）"
						}
						snap.Meta = map[string]any{"tier": row.Tier, "referenceId": row.ID, "url": row.URL}
						resolved = true
					}
				} else if strings.TrimSpace(row.BreakdownJSON) != "" {
					var bd playbook.ReferenceBreakdown
					if json.Unmarshal([]byte(row.BreakdownJSON), &bd) == nil {
						parts := []string{}
						if bd.Summary != "" {
							parts = append(parts, bd.Summary)
						}
						if bd.HookAnatomy.OpeningCopy != "" {
							parts = append(parts, "钩子："+bd.HookAnatomy.OpeningCopy)
						}
						if bd.StructureBeats.StructureType != "" {
							parts = append(parts, "结构："+bd.StructureBeats.StructureType)
						}
						if bd.ProofEngine.KeyProofAction != "" {
							parts = append(parts, "证明："+bd.ProofEngine.KeyProofAction)
						}
						snap.Content = strings.Join(parts, "；")
						if snap.Content == "" {
							snap.Content = truncateText(row.Transcript, 1500)
						}
						snap.Meta = map[string]any{"tier": row.Tier, "referenceId": row.ID}
						resolved = true
					}
				}
			}
		}
		if !resolved {
			if strings.TrimSpace(c.Content) == "" {
				continue
			}
			if snap.Title == "" {
				snap.Title = c.Title
			}
			snap.Content = c.Content
			if len(c.Meta) > 0 {
				snap.Meta = c.Meta
			}
			if c.CapturedAt != "" {
				snap.CapturedAt = c.CapturedAt
			}
		}
		if snap.Title == "" {
			snap.Title = snap.ID
		}
		seen[key] = true
		out = append(out, snap)
	}
	return out
}

func (s *Server) citationsJSONFor(args map[string]any, productID string, existing string) string {
	if _, ok := args["citations"]; !ok {
		return existing
	}
	resolved := s.resolveCitations(productID, s.citationsFromArgs(args))
	b, _ := json.Marshal(resolved)
	return string(b)
}

// handleCitationSearch searches @事实 / @语料 / @拆片 / @素材 / @母片 in one call.
func (s *Server) handleCitationSearch(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	productID := strings.TrimSpace(strField(obj, "productId"))
	q := strings.ToLower(strings.TrimSpace(strField(obj, "query")))
	match := func(parts ...string) bool {
		if q == "" {
			return true
		}
		for _, p := range parts {
			if strings.Contains(strings.ToLower(p), q) {
				return true
			}
		}
		return false
	}
	groups := map[string][]map[string]any{"fact": {}, "corpus": {}, "breakdown": {}, "asset": {}, "mother": {}}
	items := []map[string]any{}
	add := func(kind string, item map[string]any) {
		if len(groups[kind]) >= 20 {
			return
		}
		item["kind"] = kind
		groups[kind] = append(groups[kind], item)
		items = append(items, item)
	}
	facts, _ := s.Store.ListPlaybookFacts(productID)
	for _, f := range facts {
		def, _ := playbook.FieldOf(f.FieldKey)
		if match(def.Label, f.FieldKey, f.ValueText, f.SourceNote) {
			add("fact", map[string]any{
				"id": f.FieldKey, "title": def.Label, "content": f.ValueText,
				"meta": map[string]any{"field": f.FieldKey, "status": f.Status, "source": f.SourceNote},
			})
		}
	}
	if rows, err := s.Store.ListPlaybookCorpus(productID, "", q); err == nil {
		for i, c := range rows {
			if i >= 20 {
				break
			}
			add("corpus", map[string]any{
				"id": c.ID, "title": c.Title, "content": c.Content,
				"meta": map[string]any{"category": c.Category, "usageCount": c.UsageCount, "winCount": c.WinCount, "tags": parseTagsJSON(c.TagsJSON)},
			})
		}
	}
	if rows, err := s.Store.ListPlaybookAssets(productID, "", q); err == nil {
		for i, a := range rows {
			if i >= 20 {
				break
			}
			add("asset", map[string]any{
				"id": a.ID, "title": a.Title, "content": a.Kind + " · " + a.RelPath,
				"meta": map[string]any{"kind": a.Kind, "usageCount": a.UsageCount, "previewUrl": "/playbook-assets/" + a.ID, "mimeType": a.MimeType},
			})
		}
	}
	refs, _ := s.Store.ListPlaybookReferences(productID, "", "")
	for _, r := range refs {
		if r.Tier == "own_mother" {
			content := truncateText(r.Transcript, 1200)
			if content == "" {
				content = r.ShellReason
			}
			if match(r.Title, content) {
				add("mother", map[string]any{
					"id": r.ID, "title": r.Title, "content": content,
					"meta": map[string]any{"tier": r.Tier, "url": r.URL, "matchScore": r.MatchScore},
				})
			}
			continue
		}
		if strings.TrimSpace(r.BreakdownJSON) == "" {
			continue
		}
		var bd playbook.ReferenceBreakdown
		_ = json.Unmarshal([]byte(r.BreakdownJSON), &bd)
		content := strings.TrimSpace(strings.Join([]string{bd.Summary, bd.HookAnatomy.OpeningCopy, bd.ProofEngine.KeyProofAction}, " · "))
		if content == "" {
			content = truncateText(r.Transcript, 800)
		}
		if match(r.Title, r.Author, content) {
			add("breakdown", map[string]any{
				"id": r.ID, "title": r.Title, "content": content,
				"meta": map[string]any{"tier": r.Tier, "structureType": bd.StructureBeats.StructureType, "shellStatus": r.ShellStatus},
			})
		}
	}
	writeOK(w, map[string]any{
		"items": items, "groups": groups,
		"totals": map[string]int{
			"fact": len(groups["fact"]), "corpus": len(groups["corpus"]), "breakdown": len(groups["breakdown"]),
			"asset": len(groups["asset"]), "mother": len(groups["mother"]),
		},
	})
}

// ---------- Unified 30-day trash ----------

func (s *Server) purgeTrashItem(kind, id string) error {
	switch kind {
	case "asset":
		if row, err := s.Store.GetPlaybookAsset(id); err == nil {
			_ = workspace.RemoveWorkspaceFile(s.Store.WorkspaceRoot, row.RelPath)
			_ = workspace.PurgeFromWorkspaceTrash(s.Store.WorkspaceRoot, row.RelPath)
		}
	case "script":
		if row, err := s.Store.GetPlaybookScript(id); err == nil {
			rel := workspace.ScriptFinalRel(row.Code, row.Title)
			_ = workspace.PurgeFromWorkspaceTrash(s.Store.WorkspaceRoot, rel)
		}
	}
	return s.Store.PurgeTrash(kind, id)
}

func (s *Server) purgeExpiredTrash() {
	items, err := s.Store.ListTrash("")
	if err != nil {
		return
	}
	cutoff := time.Now().UTC().AddDate(0, 0, -30).Format("2006-01-02T15:04:05.000Z")
	for _, it := range items {
		if it.DeletedAt != "" && it.DeletedAt < cutoff {
			_ = s.purgeTrashItem(it.Kind, it.ID)
		}
	}
}

func (s *Server) handleTrashList(w http.ResponseWriter, args []json.RawMessage) {
	s.purgeExpiredTrash()
	obj := argObject(args, 0)
	items, err := s.Store.ListTrash(strings.TrimSpace(strField(obj, "productId")))
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	writeOK(w, map[string]any{"items": items, "retentionDays": 30})
}

func trashKindAndID(args []json.RawMessage) (string, string) {
	if len(args) >= 2 {
		return strings.TrimSpace(argString(args, 0)), strings.TrimSpace(argString(args, 1))
	}
	obj := argObject(args, 0)
	return strings.TrimSpace(strField(obj, "kind")), strings.TrimSpace(strField(obj, "id"))
}

func (s *Server) handleTrashRestore(w http.ResponseWriter, args []json.RawMessage) {
	kind, id := trashKindAndID(args)
	if !store.ValidTrashKind(kind) || id == "" {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "请指定合法的回收站条目类型与 ID。")
		return
	}
	var assetRow store.PlaybookAssetRow
	if kind == "asset" {
		if row, err := s.Store.GetPlaybookAsset(id); err == nil {
			assetRow = row
		}
	}
	if err := s.Store.RestoreTrash(kind, id); errors.Is(err, sql.ErrNoRows) {
		s.writeErr(w, "ERR_NOT_FOUND", "回收站条目不存在。")
		return
	} else if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	resp := map[string]any{"kind": kind, "id": id, "restored": true}
	switch kind {
	case "asset":
		if assetRow.ID != "" {
			_ = workspace.RestoreFromWorkspaceTrash(s.Store.WorkspaceRoot, assetRow.RelPath)
			if row, err := s.Store.GetPlaybookAsset(id); err == nil {
				resp["asset"] = assetRowToDTO(row)
			}
		}
	case "script":
		if row, err := s.Store.GetPlaybookScript(id); err == nil {
			dto := s.buildScriptDTO(row)
			resp["script"] = dto
			if dto.SaveState == "saved" {
				md := playbook.RenderScriptMarkdown(dto.Script, dto.Audit)
				if rel, err := workspace.ExportScriptFinal(s.Store.WorkspaceRoot, row.Code, dto.Title, md); err == nil {
					resp["exportPath"] = rel
				}
			}
		}
	case "corpus":
		if row, err := s.Store.GetPlaybookCorpus(id); err == nil {
			resp["corpus"] = corpusRowToDTO(row)
		}
	}
	writeOK(w, resp)
}

func (s *Server) handleTrashPurge(w http.ResponseWriter, args []json.RawMessage) {
	kind, id := trashKindAndID(args)
	if !store.ValidTrashKind(kind) || id == "" {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "请指定合法的回收站条目类型与 ID。")
		return
	}
	if err := s.purgeTrashItem(kind, id); errors.Is(err, sql.ErrNoRows) {
		s.writeErr(w, "ERR_NOT_FOUND", "回收站条目不存在。")
		return
	} else if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	writeOK(w, map[string]any{"kind": kind, "id": id, "purged": true})
}

func (s *Server) handleTrashEmpty(w http.ResponseWriter, args []json.RawMessage) {
	s.purgeExpiredTrash()
	obj := argObject(args, 0)
	items, err := s.Store.ListTrash(strings.TrimSpace(strField(obj, "productId")))
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	purged := 0
	for _, it := range items {
		if err := s.purgeTrashItem(it.Kind, it.ID); err == nil {
			purged++
		}
	}
	writeOK(w, map[string]any{"purged": purged})
}
