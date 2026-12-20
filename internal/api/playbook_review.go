package api

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"net/http"
	"strings"

	"mediadesk-go/internal/ai"
	"mediadesk-go/internal/playbook"
	"mediadesk-go/internal/store"
	"mediadesk-go/internal/workspace"
)

type playbookReviewDTO struct {
	ID           string                      `json:"id"`
	ScriptID     string                      `json:"scriptId"`
	ScriptCode   string                      `json:"scriptCode"`
	ScriptTitle  string                      `json:"scriptTitle"`
	ProductID    string                      `json:"productId"`
	CutVersion   string                      `json:"cutVersion"`
	VideoPath    string                      `json:"videoPath"`
	CutNotes     string                      `json:"cutNotes"`
	Verdict      string                      `json:"verdict"`
	Report       *playbook.VideoReviewReport `json:"report"`
	HandbackText string                      `json:"handbackText"`
	ManualNotes  string                      `json:"manualNotes"`
	CreatedAt    string                      `json:"createdAt"`
	UpdatedAt    string                      `json:"updatedAt"`
}

func (s *Server) reviewRowToDTO(r store.PlaybookReviewRow) playbookReviewDTO {
	code, title := "", ""
	if sc, err := s.Store.GetPlaybookScript(r.ScriptID); err == nil {
		code, title = sc.Code, sc.Title
	}
	var report *playbook.VideoReviewReport
	handback := ""
	if strings.TrimSpace(r.ReportJSON) != "" {
		var parsed playbook.VideoReviewReport
		if json.Unmarshal([]byte(r.ReportJSON), &parsed) == nil {
			report = &parsed
			handback = playbook.RenderReviewHandback(code, title, r.CutVersion, parsed)
		}
	}
	return playbookReviewDTO{
		ID: r.ID, ScriptID: r.ScriptID, ScriptCode: code, ScriptTitle: title,
		ProductID: r.ProductID, CutVersion: r.CutVersion, VideoPath: r.VideoPath,
		CutNotes: r.CutNotes, Verdict: r.Verdict, Report: report,
		HandbackText: handback, ManualNotes: r.ManualNotes,
		CreatedAt: r.CreatedAt, UpdatedAt: r.UpdatedAt,
	}
}

func (s *Server) handlePlaybookListReviews(w http.ResponseWriter, args []json.RawMessage) {
	filter := argObject(args, 0)
	rows, err := s.Store.ListPlaybookReviews(strField(filter, "productId"), strField(filter, "scriptId"))
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	items := make([]playbookReviewDTO, 0, len(rows))
	for _, r := range rows {
		items = append(items, s.reviewRowToDTO(r))
	}
	var setup ai.UtilitySetup
	if s.AI != nil {
		setup = s.AI.UtilitySetup()
	}
	writeOK(w, map[string]any{
		"items":          items,
		"analysisTarget": setup.Target,
		"analysisHint":   setup.Hint,
	})
}

func (s *Server) handlePlaybookCreateReview(w http.ResponseWriter, args []json.RawMessage) {
	scriptID := strings.TrimSpace(argString(args, 0))
	obj := argObject(args, 1)
	sc, err := s.Store.GetPlaybookScript(scriptID)
	if errors.Is(err, sql.ErrNoRows) {
		s.writeErr(w, "ERR_NOT_FOUND", "分镜脚本不存在。")
		return
	}
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	videoPath := strings.TrimSpace(strField(obj, "videoPath"))
	cutNotes := strings.TrimSpace(strField(obj, "cutNotes"))
	if videoPath == "" && cutNotes == "" {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "请填写初剪视频路径或剪辑说明。")
		return
	}
	ver := strings.TrimSpace(strField(obj, "cutVersion"))
	if ver == "" {
		ver = s.Store.NextCutVersion(scriptID)
	}
	now := store.NowISO()
	row := store.PlaybookReviewRow{
		ID: newUUID(), ScriptID: scriptID, ProductID: sc.ProductID,
		CutVersion: ver, VideoPath: videoPath, CutNotes: cutNotes,
		Verdict: "pending", CreatedAt: now, UpdatedAt: now,
	}
	if err := s.Store.InsertPlaybookReview(row); err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	if sc.Status == "draft" || sc.Status == "ready" {
		sc.Status = "in_review"
		sc.UpdatedAt = now
		_ = s.Store.UpdatePlaybookScript(sc)
	}
	writeOK(w, s.reviewRowToDTO(row))
}

type reviewOpError struct {
	code string
	msg  string
}

func (e *reviewOpError) Error() string { return e.msg }

// runAIReview executes multimodal review for a cut and is shared by the RPC
// handler and the dropzone watcher's automatic review trigger.
func (s *Server) runAIReview(ctx context.Context, reviewID, dest string) (playbookReviewDTO, error) {
	row, err := s.Store.GetPlaybookReview(reviewID)
	if errors.Is(err, sql.ErrNoRows) {
		return playbookReviewDTO{}, &reviewOpError{code: "ERR_NOT_FOUND", msg: "审片记录不存在。"}
	}
	if err != nil {
		return playbookReviewDTO{}, &reviewOpError{code: "ERR_DB", msg: err.Error()}
	}
	scRow, err := s.Store.GetPlaybookScript(row.ScriptID)
	if err != nil {
		return playbookReviewDTO{}, &reviewOpError{code: "ERR_NOT_FOUND", msg: "关联脚本不存在。"}
	}
	dto := s.buildScriptDTO(scRow)
	prodCtx, _, _ := s.loadProductContextForAI(row.ProductID)

	var attachments []ai.MediaAttachment
	if strings.TrimSpace(row.VideoPath) != "" {
		att, err := ai.LoadLocalAttachment(row.VideoPath)
		if err != nil {
			return playbookReviewDTO{}, &reviewOpError{code: "ERR_INVALID_ARGUMENT", msg: err.Error()}
		}
		attachments = append(attachments, att)
	}
	payload, _ := json.Marshal(map[string]any{
		"productContext": prodCtx,
		"script":         dto.Script,
		"durationAudit":  dto.Audit,
		"cutVersion":     row.CutVersion,
		"cutNotes":       row.CutNotes,
		"hasVideo":       len(attachments) > 0,
	})
	raw, err := s.AI.CompleteDeclaredUtilityMultimodal(ctx, dest,
		playbook.VideoReviewInstructions,
		string(payload)+"\n\n严格输出 JSON 对象，不要 Markdown 围栏。", attachments, 4000)
	if err != nil {
		return playbookReviewDTO{}, &reviewOpError{code: "ERR_AI", msg: err.Error()}
	}
	rep, err := playbook.ReadVideoReview(raw)
	if err != nil {
		return playbookReviewDTO{}, &reviewOpError{code: "ERR_AI", msg: err.Error()}
	}
	rb, _ := json.Marshal(rep)
	now := store.NowISO()
	row.ReportJSON = string(rb)
	row.Verdict = rep.Verdict
	row.UpdatedAt = now
	if err := s.Store.UpdatePlaybookReview(row); err != nil {
		return playbookReviewDTO{}, &reviewOpError{code: "ERR_DB", msg: err.Error()}
	}
	if rep.Verdict == "approved" {
		scRow.Status = "approved"
		scRow.UpdatedAt = now
		_ = s.Store.UpdatePlaybookScript(scRow)
	}
	handback := playbook.RenderReviewHandback(scRow.Code, scRow.Title, row.CutVersion, rep)
	_, _ = workspace.ExportReview(s.Store.WorkspaceRoot, scRow.Code, row.CutVersion, "# 审片验收单\n\n"+handback+"\n")
	return s.reviewRowToDTO(row), nil
}

func (s *Server) handlePlaybookAIRunReview(ctx context.Context, w http.ResponseWriter, args []json.RawMessage) {
	reviewID := strings.TrimSpace(argString(args, 0))
	opts := argObject(args, 1)
	if !s.directorRecipientAllowed(w, strField(opts, "destination")) {
		return
	}
	dto, err := s.runAIReview(ctx, reviewID, strField(opts, "destination"))
	if err != nil {
		if op, ok := err.(*reviewOpError); ok {
			s.writeErr(w, op.code, op.msg)
			return
		}
		s.writeErr(w, "ERR_AI", err.Error())
		return
	}
	writeOK(w, dto)
}

func (s *Server) handlePlaybookDecideReview(w http.ResponseWriter, args []json.RawMessage) {
	reviewID := strings.TrimSpace(argString(args, 0))
	obj := argObject(args, 1)
	row, err := s.Store.GetPlaybookReview(reviewID)
	if errors.Is(err, sql.ErrNoRows) {
		s.writeErr(w, "ERR_NOT_FOUND", "审片记录不存在。")
		return
	}
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	verdict := strFieldDef(obj, "verdict", row.Verdict)
	if verdict != "approved" && verdict != "changes_requested" && verdict != "pending" {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "审片结论不合法。")
		return
	}
	now := store.NowISO()
	row.Verdict = verdict
	if _, ok := obj["manualNotes"]; ok {
		row.ManualNotes = strings.TrimSpace(strField(obj, "manualNotes"))
	}
	row.UpdatedAt = now
	if err := s.Store.UpdatePlaybookReview(row); err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	if scRow, err := s.Store.GetPlaybookScript(row.ScriptID); err == nil {
		if verdict == "approved" {
			scRow.Status = "approved"
		} else if verdict == "changes_requested" {
			scRow.Status = "in_review"
		}
		scRow.UpdatedAt = now
		_ = s.Store.UpdatePlaybookScript(scRow)
		if strings.TrimSpace(row.ReportJSON) != "" {
			var rep playbook.VideoReviewReport
			if json.Unmarshal([]byte(row.ReportJSON), &rep) == nil {
				handback := playbook.RenderReviewHandback(scRow.Code, scRow.Title, row.CutVersion, rep)
				_, _ = workspace.ExportReview(s.Store.WorkspaceRoot, scRow.Code, row.CutVersion, "# 审片验收单\n\n"+handback+"\n")
			}
		}
	}
	writeOK(w, s.reviewRowToDTO(row))
}
