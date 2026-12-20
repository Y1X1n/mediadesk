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

type playbookScriptDTO struct {
	ID             string                      `json:"id"`
	ProductID      string                      `json:"productId"`
	IdeaID         *string                     `json:"ideaId"`
	ReferenceID    *string                     `json:"referenceId"`
	ParentScriptID *string                     `json:"parentScriptId"`
	ProjectID      *string                     `json:"projectId"`
	Code           string                      `json:"code"`
	VariantType    string                      `json:"variantType"`
	Title          string                      `json:"title"`
	Language       string                      `json:"language"`
	TargetPace     float64                     `json:"targetPace"`
	Script         playbook.ShotScript         `json:"script"`
	Status         string                      `json:"status"`
	SaveState      string                      `json:"saveState"`
	Citations      []playbook.CitationSnapshot `json:"citations"`
	FactRevAtWrite int                         `json:"factRevAtWrite"`
	CurrentFactRev int                         `json:"currentFactRev"`
	FactsOutdated  bool                        `json:"factsOutdated"`
	Audit          playbook.ScriptAudit        `json:"audit"`
	CreatedAt      string                      `json:"createdAt"`
	UpdatedAt      string                      `json:"updatedAt"`
}

var validScriptStatuses = map[string]bool{
	"draft": true, "ready": true, "in_review": true, "approved": true, "published": true,
}

func (s *Server) buildScriptDTO(row store.PlaybookScriptRow) playbookScriptDTO {
	var script playbook.ShotScript
	_ = json.Unmarshal([]byte(row.ScriptJSON), &script)
	if script.Title == "" {
		script.Title = row.Title
	}
	if script.Language == "" {
		script.Language = row.Language
	}
	if script.TargetPace <= 0 {
		script.TargetPace = row.TargetPace
	}
	if script.VariantType == "" {
		script.VariantType = row.VariantType
	}
	currentRev := row.FactRevAtWrite
	factMap := map[string]playbook.Fact{}
	rules := playbook.DefaultProductRules()
	if prod, err := s.Store.GetPlaybookProduct(row.ProductID); err == nil {
		currentRev = prod.FactRevision
		rules = s.productRules(prod)
		if facts, err := s.Store.ListPlaybookFacts(row.ProductID); err == nil {
			for _, f := range facts {
				factMap[f.FieldKey] = playbook.Fact{Field: f.FieldKey, Value: f.ValueText, Status: f.Status, Source: f.SourceNote}
			}
		}
	}
	audit := playbook.AuditScript(script, factMap, rules)
	if row.VariantType == "hook_variant" && row.ParentScriptID != nil && *row.ParentScriptID != "" {
		if motherRow, err := s.Store.GetPlaybookScript(*row.ParentScriptID); err == nil {
			var mother playbook.ShotScript
			if json.Unmarshal([]byte(motherRow.ScriptJSON), &mother) == nil {
				audit = playbook.AuditScriptWithMother(script, &mother, factMap, rules)
			}
		}
	}
	saveState := row.SaveState
	if saveState == "" {
		saveState = "draft"
	}
	return playbookScriptDTO{
		ID: row.ID, ProductID: row.ProductID, IdeaID: row.IdeaID, ReferenceID: row.ReferenceID,
		ParentScriptID: row.ParentScriptID, ProjectID: row.ProjectID, Code: row.Code,
		VariantType: row.VariantType, Title: script.Title, Language: script.Language,
		TargetPace: script.TargetPace, Script: script, Status: row.Status, SaveState: saveState,
		Citations:      parseCitationsJSON(row.CitationsJSON),
		FactRevAtWrite: row.FactRevAtWrite, CurrentFactRev: currentRev,
		FactsOutdated: currentRev > row.FactRevAtWrite, Audit: audit,
		CreatedAt: row.CreatedAt, UpdatedAt: row.UpdatedAt,
	}
}

func (s *Server) handlePlaybookListScripts(w http.ResponseWriter, args []json.RawMessage) {
	filter := argObject(args, 0)
	rows, err := s.Store.ListPlaybookScripts(strField(filter, "productId"))
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	items := make([]playbookScriptDTO, 0, len(rows))
	for _, r := range rows {
		items = append(items, s.buildScriptDTO(r))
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

func (s *Server) handlePlaybookGetScript(w http.ResponseWriter, args []json.RawMessage) {
	id := strings.TrimSpace(argString(args, 0))
	row, err := s.Store.GetPlaybookScript(id)
	if errors.Is(err, sql.ErrNoRows) {
		s.writeErr(w, "ERR_NOT_FOUND", "分镜脚本不存在。")
		return
	}
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	writeOK(w, s.buildScriptDTO(row))
}

func (s *Server) handlePlaybookSaveScript(w http.ResponseWriter, args []json.RawMessage) {
	productID := strings.TrimSpace(argString(args, 0))
	obj := argObject(args, 1)
	prod, err := s.Store.GetPlaybookProduct(productID)
	if errors.Is(err, sql.ErrNoRows) {
		s.writeErr(w, "ERR_NOT_FOUND", "商品档案不存在。")
		return
	}
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	var script playbook.ShotScript
	if raw, ok := obj["script"]; ok {
		b, _ := json.Marshal(raw)
		_ = json.Unmarshal(b, &script)
	}
	norm, problem := playbook.NormalizeScript(script)
	if problem != "" {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", problem)
		return
	}
	if norm.Title == "" {
		norm.Title = prod.Name + " 分镜脚本"
	}
	status := strFieldDef(obj, "status", "draft")
	if !validScriptStatuses[status] {
		status = "draft"
	}
	sb, _ := json.Marshal(norm)
	now := store.NowISO()
	scriptID := strings.TrimSpace(strField(obj, "id"))
	if scriptID == "" {
		parentID := optStringPtr(obj, "parentScriptId")
		parentCode := ""
		if parentID != nil {
			if pRow, err := s.Store.GetPlaybookScript(*parentID); err == nil {
				parentCode = pRow.Code
			}
		}
		code, _ := s.Store.NextPlaybookScriptCode(productID, parentCode)
		citJSON := "[]"
		if _, ok := obj["citations"]; ok {
			b, _ := json.Marshal(s.resolveCitations(productID, s.citationsFromArgs(obj)))
			citJSON = string(b)
		}
		row := store.PlaybookScriptRow{
			ID: newUUID(), ProductID: productID, IdeaID: optStringPtr(obj, "ideaId"),
			ReferenceID: optStringPtr(obj, "referenceId"), ParentScriptID: parentID,
			Code: code, VariantType: norm.VariantType, Title: norm.Title,
			Language: norm.Language, TargetPace: norm.TargetPace, ScriptJSON: string(sb),
			Status: status, SaveState: "draft", CitationsJSON: citJSON,
			FactRevAtWrite: prod.FactRevision, CreatedAt: now, UpdatedAt: now,
		}
		if err := s.Store.InsertPlaybookScript(row); err != nil {
			s.writeErr(w, "ERR_DB", err.Error())
			return
		}
		writeOK(w, s.buildScriptDTO(row))
		return
	}

	existing, err := s.Store.GetPlaybookScript(scriptID)
	if errors.Is(err, sql.ErrNoRows) || existing.ProductID != productID {
		s.writeErr(w, "ERR_NOT_FOUND", "分镜脚本不存在。")
		return
	}
	existing.Title = norm.Title
	existing.Language = norm.Language
	existing.TargetPace = norm.TargetPace
	existing.VariantType = norm.VariantType
	existing.ScriptJSON = string(sb)
	existing.Status = status
	if existing.SaveState == "" {
		existing.SaveState = "draft"
	}
	if _, ok := obj["citations"]; ok {
		b, _ := json.Marshal(s.resolveCitations(productID, s.citationsFromArgs(obj)))
		existing.CitationsJSON = string(b)
	}
	if boolFieldDefault(obj, "refreshFactRev", true) {
		existing.FactRevAtWrite = prod.FactRevision
	}
	existing.UpdatedAt = now
	if err := s.Store.UpdatePlaybookScript(existing); err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	dto := s.buildScriptDTO(existing)
	if existing.SaveState == "saved" && dto.Audit.Passed {
		md := playbook.RenderScriptMarkdown(dto.Script, dto.Audit)
		_, _ = workspace.ExportScriptFinal(s.Store.WorkspaceRoot, existing.Code, dto.Title, md)
	}
	writeOK(w, dto)
}

func (s *Server) handlePlaybookDeleteScript(w http.ResponseWriter, args []json.RawMessage) {
	id := strings.TrimSpace(argString(args, 0))
	if id == "" {
		id = strings.TrimSpace(strField(argObject(args, 0), "id"))
	}
	row, err := s.Store.GetPlaybookScript(id)
	if errors.Is(err, sql.ErrNoRows) || row.DeletedAt != nil {
		s.writeErr(w, "ERR_NOT_FOUND", "分镜脚本不存在。")
		return
	}
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	if row.SaveState == "saved" {
		_, _ = workspace.ArchiveToTrash(s.Store.WorkspaceRoot, workspace.ScriptFinalRel(row.Code, row.Title))
	}
	if err := s.Store.SoftDeletePlaybookScript(id, store.NowISO()); errors.Is(err, sql.ErrNoRows) {
		s.writeErr(w, "ERR_NOT_FOUND", "分镜脚本不存在。")
		return
	} else if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	writeOK(w, map[string]any{"deletedId": id, "softDeleted": true, "trashKind": "script"})
}

func (s *Server) handlePlaybookAIGenerateScript(ctx context.Context, w http.ResponseWriter, args []json.RawMessage) {
	productID := strings.TrimSpace(argString(args, 0))
	opts := argObject(args, 1)
	if productID == "" {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "缺少商品档案 ID。")
		return
	}
	if !s.directorRecipientAllowed(w, strField(opts, "destination")) {
		return
	}
	prod, err := s.Store.GetPlaybookProduct(productID)
	if errors.Is(err, sql.ErrNoRows) {
		s.writeErr(w, "ERR_NOT_FOUND", "商品档案不存在。")
		return
	}
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	prodCtx, _, err := s.loadProductContextForAI(productID)
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	var chosenIdea any
	ideaID := optStringPtr(opts, "ideaId")
	if ideaID != nil {
		if iRow, err := s.Store.GetPlaybookIdea(*ideaID); err == nil {
			chosenIdea = json.RawMessage(iRow.IdeaJSON)
		}
	}
	var chosenRef any
	refID := optStringPtr(opts, "referenceId")
	if refID != nil {
		if rRow, err := s.Store.GetPlaybookReference(*refID); err == nil {
			chosenRef = map[string]any{
				"title": rRow.Title, "breakdown": rRow.BreakdownJSON,
				"transcript": truncateText(rRow.Transcript, 2500),
			}
		}
	}
	lang := strFieldDef(opts, "language", "zh")
	pace := playbook.DefaultPace(lang)
	rules := s.productRules(prod)
	antiPatterns := s.antiPatternsForProduct(productID)
	citations := s.resolveCitations(productID, s.citationsFromArgs(opts))
	promptOpts := playbook.ScriptPromptOptions{
		StructureType: strField(opts, "structureType"), HookCategory: strField(opts, "hookCategory"),
		AntiPatterns: antiPatterns, Citations: citations, ExtraNote: strings.TrimSpace(strField(opts, "note")),
	}
	payload, _ := json.Marshal(map[string]any{
		"productContext": prodCtx,
		"language":       lang,
		"targetPace":     pace,
		"idea":           chosenIdea,
		"reference":      chosenRef,
		"structureType":  promptOpts.StructureType,
		"hookCategory":   promptOpts.HookCategory,
		"antiPatterns":   antiPatterns,
		"citations":      citations,
		"extraNote":      promptOpts.ExtraNote,
	})
	raw, err := s.AI.CompleteDeclaredUtilityLimited(ctx, strField(opts, "destination"),
		playbook.BuildScriptInstructions(rules, promptOpts),
		string(payload)+"\n\n严格输出 JSON 对象，不要 Markdown 围栏。", 5500)
	if err != nil {
		s.writeErr(w, "ERR_AI", err.Error())
		return
	}
	script, err := playbook.ReadShotScript(raw)
	if err != nil {
		s.writeErr(w, "ERR_AI", err.Error())
		return
	}
	if script.Title == "" {
		script.Title = prod.Name + " 分镜脚本"
	}
	code, _ := s.Store.NextPlaybookScriptCode(productID, "")
	sb, _ := json.Marshal(script)
	citJSON, _ := json.Marshal(citations)
	now := store.NowISO()
	row := store.PlaybookScriptRow{
		ID: newUUID(), ProductID: productID, IdeaID: ideaID, ReferenceID: refID,
		Code: code, VariantType: "original", Title: script.Title,
		Language: script.Language, TargetPace: script.TargetPace, ScriptJSON: string(sb),
		Status: "draft", SaveState: "draft", CitationsJSON: string(citJSON),
		FactRevAtWrite: prod.FactRevision, CreatedAt: now, UpdatedAt: now,
	}
	if err := s.Store.InsertPlaybookScript(row); err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	writeOK(w, s.buildScriptDTO(row))
}

// handlePlaybookAIForkHookVariants locks shots >= 2 of a proven mother script
// and generates 3–5 controlled-variable opening hook variants via AI.
func (s *Server) handlePlaybookAIForkHookVariants(ctx context.Context, w http.ResponseWriter, args []json.RawMessage) {
	scriptID := strings.TrimSpace(argString(args, 0))
	opts := argObject(args, 1)
	if !s.directorRecipientAllowed(w, strField(opts, "destination")) {
		return
	}
	motherRow, err := s.Store.GetPlaybookScript(scriptID)
	if errors.Is(err, sql.ErrNoRows) {
		s.writeErr(w, "ERR_NOT_FOUND", "母片脚本不存在。")
		return
	}
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	var mother playbook.ShotScript
	_ = json.Unmarshal([]byte(motherRow.ScriptJSON), &mother)
	if len(mother.Shots) < 2 {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "母片至少需要 2 个镜头（首镜钩子 + 主体实证）才能做控制变量裂变。")
		return
	}
	prodCtx, _, _ := s.loadProductContextForAI(motherRow.ProductID)
	rules := playbook.DefaultProductRules()
	if pRow, err := s.Store.GetPlaybookProduct(motherRow.ProductID); err == nil {
		rules = s.productRules(pRow)
	}
	count, ok := intField(opts, "count")
	if !ok || count < 2 {
		count = 5
	}
	if count > 5 {
		count = 5
	}
	variantPrompt := playbook.BuildHookVariantInstructions(rules, playbook.ScriptPromptOptions{
		HookCategory: strField(opts, "hookCategory"), AntiPatterns: s.antiPatternsForProduct(motherRow.ProductID),
	})
	payload, _ := json.Marshal(map[string]any{
		"productContext": prodCtx,
		"motherScript":   mother,
		"count":          count,
		"controlDims":    []string{"V1 换视觉第一帧", "V2 换痛点场景", "V3 换情绪切口", "V4 倒叙高潮前置", "V5 评论区高频追问开场"},
	})
	raw, err := s.AI.CompleteDeclaredUtilityLimited(ctx, strField(opts, "destination"),
		variantPrompt,
		string(payload)+"\n\n严格输出 JSON 对象，不要 Markdown 围栏。", 4500)
	if err != nil {
		s.writeErr(w, "ERR_AI", err.Error())
		return
	}
	cands, err := playbook.ReadHookVariants(raw, count)
	if err != nil {
		s.writeErr(w, "ERR_AI", err.Error())
		return
	}

	parentID := motherRow.ID
	if motherRow.ParentScriptID != nil {
		parentID = *motherRow.ParentScriptID
	}
	parentCode := motherRow.Code
	if idx := strings.Index(parentCode, "-V"); idx > 0 {
		parentCode = parentCode[:idx]
	}
	prod, _ := s.Store.GetPlaybookProduct(motherRow.ProductID)
	now := store.NowISO()
	created := []playbookScriptDTO{}
	for _, cand := range cands {
		variant := mother
		variant.VariantType = "hook_variant"
		if cand.TitleSuffix != "" {
			variant.Title = mother.Title + " · " + cand.TitleSuffix
		}
		if cand.TestVariable != "" {
			variant.TestVariable = cand.TestVariable
		}
		// Control variable: keep shots[1:] identical, replace ONLY opening hook shot!
		shots := make([]playbook.Shot, 0, len(mother.Shots))
		shots = append(shots, cand.HookShot)
		shots = append(shots, mother.Shots[1:]...)
		variant.Shots = shots
		norm, _ := playbook.NormalizeScript(variant)
		code, _ := s.Store.NextPlaybookScriptCode(motherRow.ProductID, parentCode)
		sb, _ := json.Marshal(norm)
		pID := parentID
		row := store.PlaybookScriptRow{
			ID: newUUID(), ProductID: motherRow.ProductID, IdeaID: motherRow.IdeaID,
			ReferenceID: motherRow.ReferenceID, ParentScriptID: &pID,
			Code: code, VariantType: "hook_variant", Title: norm.Title,
			Language: norm.Language, TargetPace: norm.TargetPace, ScriptJSON: string(sb),
			Status: "draft", SaveState: "draft", CitationsJSON: motherRow.CitationsJSON,
			FactRevAtWrite: prod.FactRevision, CreatedAt: now, UpdatedAt: now,
		}
		if err := s.Store.InsertPlaybookScript(row); err == nil {
			created = append(created, s.buildScriptDTO(row))
		}
	}
	writeOK(w, map[string]any{"created": created})
}

// handlePlaybookSyncScriptToProject writes the structured shot script and its
// spoken-duration budget table into a real Director Project for shooting/export.
func (s *Server) handlePlaybookSyncScriptToProject(w http.ResponseWriter, args []json.RawMessage) {
	scriptID := strings.TrimSpace(argString(args, 0))
	row, err := s.Store.GetPlaybookScript(scriptID)
	if errors.Is(err, sql.ErrNoRows) {
		s.writeErr(w, "ERR_NOT_FOUND", "分镜脚本不存在。")
		return
	}
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	dto := s.buildScriptDTO(row)
	md := playbook.RenderScriptMarkdown(dto.Script, dto.Audit)

	var project Project
	if row.ProjectID != nil && *row.ProjectID != "" {
		if existing, err := s.getProject(*row.ProjectID); err == nil {
			project = s.withCharCount(existing)
		}
	}
	if project.ID == "" {
		prod, _ := s.Store.GetPlaybookProduct(row.ProductID)
		input := map[string]any{
			"title":      row.Code + " · " + dto.Title,
			"goal":       dto.Script.SellingPoint,
			"platform":   prod.Platform,
			"originMode": "playbook_script",
			"tags":       []any{row.Code, row.VariantType},
		}
		if prod.AccountID != nil {
			input["accountId"] = *prod.AccountID
		}
		project, err = s.createProjectInternal(input)
		if err != nil {
			s.writeErr(w, "ERR_DB", err.Error())
			return
		}
		pid := project.ID
		row.ProjectID = &pid
		row.UpdatedAt = store.NowISO()
		_ = s.Store.UpdatePlaybookScript(row)
	}
	if _, err := s.saveScriptInternal(project.ID, md, "playbook", "分镜脚本同步", true, nil); err != nil {
		s.writeErr(w, "ERR_IO", err.Error())
		return
	}
	writeOK(w, map[string]any{"project": project, "script": s.buildScriptDTO(row)})
}
