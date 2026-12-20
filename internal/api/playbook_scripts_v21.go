package api

import (
	"database/sql"
	"encoding/json"
	"errors"
	"net/http"
	"strings"

	"mediadesk-go/internal/playbook"
	"mediadesk-go/internal/store"
	"mediadesk-go/internal/workspace"
)

func (s *Server) antiPatternsForProduct(productID string) []string {
	rows, err := s.Store.ListPlaybookCorpus(productID, playbook.CorpusAntiPattern, "")
	if err != nil {
		return []string{}
	}
	out := make([]string, 0, len(rows))
	for _, r := range rows {
		if text := strings.TrimSpace(r.Content); text != "" {
			out = append(out, text)
			if len(out) >= 12 {
				break
			}
		}
	}
	return out
}

func scriptIDAndOpts(args []json.RawMessage) (string, map[string]any) {
	if len(args) >= 2 {
		id := strings.TrimSpace(argString(args, 0))
		if id == "" {
			id = strings.TrimSpace(strField(argObject(args, 0), "scriptId"))
		}
		return id, argObject(args, 1)
	}
	obj := argObject(args, 0)
	id := strings.TrimSpace(argString(args, 0))
	if id == "" {
		id = strings.TrimSpace(strField(obj, "scriptId"))
	}
	if id == "" {
		id = strings.TrimSpace(strField(obj, "id"))
	}
	return id, obj
}

// handlePlaybookSaveFinalScript promotes draft → saved only when the five hard
// guardrails pass, and exports a clean shooting markdown file to outputs.
func (s *Server) handlePlaybookSaveFinalScript(w http.ResponseWriter, args []json.RawMessage) {
	scriptID, opts := scriptIDAndOpts(args)
	if scriptID == "" {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "缺少脚本 ID。")
		return
	}
	row, err := s.Store.GetPlaybookScript(scriptID)
	if errors.Is(err, sql.ErrNoRows) || row.DeletedAt != nil {
		s.writeErr(w, "ERR_NOT_FOUND", "分镜脚本不存在。")
		return
	}
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	if _, ok := opts["citations"]; ok {
		cj, _ := json.Marshal(s.resolveCitations(row.ProductID, s.citationsFromArgs(opts)))
		row.CitationsJSON = string(cj)
	}
	dto := s.buildScriptDTO(row)
	if !dto.Audit.Passed {
		msg := "底线门禁未通过：" + strings.Join(dto.Audit.Issues, "；")
		s.writeErr(w, "ERR_INVALID_ARGUMENT", msg)
		return
	}
	now := store.NowISO()
	row.SaveState = "saved"
	if row.Status == "draft" || row.Status == "" {
		row.Status = "ready"
	}
	row.UpdatedAt = now
	if err := s.Store.UpdatePlaybookScript(row); err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	if err := s.ensureLayout(); err != nil {
		s.writeErr(w, "ERR_IO", err.Error())
		return
	}
	dto = s.buildScriptDTO(row)
	md := playbook.RenderScriptMarkdown(dto.Script, dto.Audit)
	rel, err := workspace.ExportScriptFinal(s.Store.WorkspaceRoot, row.Code, dto.Title, md)
	if err != nil {
		s.writeErr(w, "ERR_IO", err.Error())
		return
	}
	writeOK(w, map[string]any{"script": dto, "exportPath": rel})
}

func (s *Server) handlePlaybookClearDraftScripts(w http.ResponseWriter, args []json.RawMessage) {
	productID := productIDArg(args)
	cleared, err := s.Store.ClearUnsavedDraftScripts(productID, store.NowISO())
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	writeOK(w, map[string]any{"cleared": cleared, "trashKind": "script"})
}

// handlePlaybookArchiveFailedScript hides a losing published script and writes
// one concise anti_pattern lesson into the product corpus for future prompts.
func (s *Server) handlePlaybookArchiveFailedScript(w http.ResponseWriter, args []json.RawMessage) {
	scriptID, opts := scriptIDAndOpts(args)
	if scriptID == "" {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "缺少脚本 ID。")
		return
	}
	row, err := s.Store.GetPlaybookScript(scriptID)
	if errors.Is(err, sql.ErrNoRows) || row.DeletedAt != nil {
		s.writeErr(w, "ERR_NOT_FOUND", "分镜脚本不存在。")
		return
	}
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	lesson := strings.TrimSpace(strField(opts, "lesson"))
	if lesson == "" {
		lesson = strings.TrimSpace(strField(opts, "reason"))
	}
	if lesson == "" {
		lesson = "脚本《" + row.Title + "》已发跑输：下次写稿避开相同开头承诺与弱证明段，先给可验证画面再讲卖点。"
	}
	now := store.NowISO()
	row.SaveState = "archived_fail"
	row.UpdatedAt = now
	if err := s.Store.UpdatePlaybookScript(row); err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	existingRows, _ := s.Store.ListPlaybookCorpus(row.ProductID, playbook.CorpusAntiPattern, "")
	var existing *store.PlaybookCorpusRow
	for i := range existingRows {
		if existingRows[i].SourceType == "script" && existingRows[i].SourceID == scriptID {
			existing = &existingRows[i]
			break
		}
	}
	created := false
	var corpusRow store.PlaybookCorpusRow
	if existing != nil {
		existing.Content = lesson
		existing.UpdatedAt = now
		if err := s.Store.UpdatePlaybookCorpus(*existing); err != nil {
			s.writeErr(w, "ERR_DB", err.Error())
			return
		}
		corpusRow = *existing
	} else {
		pid := row.ProductID
		tags, _ := json.Marshal([]string{"反例", "跑输文案", row.Code})
		meta, _ := json.Marshal(map[string]any{"scriptId": row.ID, "scriptCode": row.Code, "title": row.Title})
		corpusRow = store.PlaybookCorpusRow{
			ID: newUUID(), ProductID: &pid, Category: playbook.CorpusAntiPattern,
			Title: "反例：" + row.Title, Content: lesson, MetaJSON: string(meta),
			TagsJSON: string(tags), SourceType: "script", SourceID: scriptID,
			CreatedAt: now, UpdatedAt: now,
		}
		if err := s.Store.InsertPlaybookCorpus(corpusRow); err != nil {
			s.writeErr(w, "ERR_DB", err.Error())
			return
		}
		created = true
	}
	writeOK(w, map[string]any{
		"script": s.buildScriptDTO(row), "antiPattern": corpusRowToDTO(corpusRow), "corpusCreated": created,
	})
}
