package api

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strings"

	"mediadesk-go/internal/ai"
	"mediadesk-go/internal/corpus"
	"mediadesk-go/internal/playbook"
	"mediadesk-go/internal/store"
)

type playbookProductDTO struct {
	ID             string   `json:"id"`
	AccountID      *string  `json:"accountId"`
	Name           string   `json:"name"`
	Code           string   `json:"code"`
	Market         string   `json:"market"`
	Platform       string   `json:"platform"`
	AudienceNote   string   `json:"audienceNote"`
	AllowedFormats []string `json:"allowedFormats"`
	BlockedFormats []string `json:"blockedFormats"`
	FactRevision   int      `json:"factRevision"`
	FactCount      int      `json:"factCount"`
	IdeaCount      int      `json:"ideaCount"`
	StaleCount     int      `json:"staleCount"`
	CreatedAt      string   `json:"createdAt"`
	UpdatedAt      string   `json:"updatedAt"`
}

type playbookFactDTO struct {
	Field     string `json:"field"`
	Label     string `json:"label"`
	Level     int    `json:"level"`
	Value     string `json:"value"`
	Status    string `json:"status"`
	Source    string `json:"source"`
	UpdatedAt string `json:"updatedAt"`
}

type playbookChangeDTO struct {
	ID           string `json:"id"`
	Revision     int    `json:"revision"`
	Field        string `json:"field"`
	Label        string `json:"label"`
	OldValue     string `json:"oldValue"`
	NewValue     string `json:"newValue"`
	OldStatus    string `json:"oldStatus"`
	NewStatus    string `json:"newStatus"`
	Source       string `json:"source"`
	Impact       int    `json:"impact"`
	ImpactLabel  string `json:"impactLabel"`
	ImpactAction string `json:"impactAction"`
	CreatedAt    string `json:"createdAt"`
}

type playbookIdeaDTO struct {
	ID              string            `json:"id"`
	ProductID       string            `json:"productId"`
	Code            string            `json:"code"`
	Idea            playbook.Idea     `json:"idea"`
	Scores          playbook.Scores   `json:"scores"`
	FactConflict    bool              `json:"factConflict"`
	State           string            `json:"state"`
	ReviewedFactRev int               `json:"reviewedFactRev"`
	ProjectID       *string           `json:"projectId"`
	Verdict         playbook.Verdict  `json:"verdict"`
	HypeWords       []string          `json:"hypeWords"`
	AffectedBy      []playbook.Change `json:"affectedBy"`
	CreatedAt       string            `json:"createdAt"`
	UpdatedAt       string            `json:"updatedAt"`
}

type playbookDetailDTO struct {
	Product        playbookProductDTO     `json:"product"`
	StandardFields []playbook.FieldDef    `json:"standardFields"`
	Statuses       []string               `json:"statuses"`
	Facts          []playbookFactDTO      `json:"facts"`
	Changes        []playbookChangeDTO    `json:"changes"`
	Ideas          []playbookIdeaDTO      `json:"ideas"`
	AnalysisTarget *ai.UtilityDestination `json:"analysisTarget"`
	AnalysisHint   string                 `json:"analysisHint"`
}

var validIdeaStates = map[string]bool{
	"active": true, "paused": true, "retired": true, "promoted": true,
}

func normalizePlaybookPlatform(raw string) string {
	p := strings.TrimSpace(strings.ToLower(raw))
	if corpus.IsPlatform(p) {
		return p
	}
	return corpus.TikTok
}

func cleanStringList(raw any, max int) []string {
	arr, ok := raw.([]any)
	if !ok {
		return []string{}
	}
	seen, out := map[string]bool{}, []string{}
	for _, item := range arr {
		s, ok := item.(string)
		if !ok {
			continue
		}
		s = strings.TrimSpace(s)
		if s == "" || seen[s] {
			continue
		}
		seen[s] = true
		out = append(out, s)
		if len(out) >= max {
			break
		}
	}
	return out
}

func (s *Server) buildPlaybookDetail(productID string) (playbookDetailDTO, error) {
	prod, err := s.Store.GetPlaybookProduct(productID)
	if err != nil {
		return playbookDetailDTO{}, err
	}
	factRows, err := s.Store.ListPlaybookFacts(productID)
	if err != nil {
		return playbookDetailDTO{}, err
	}
	changeRows, err := s.Store.ListPlaybookFactChanges(productID, 60)
	if err != nil {
		return playbookDetailDTO{}, err
	}
	ideaRows, err := s.Store.ListPlaybookIdeas(productID)
	if err != nil {
		return playbookDetailDTO{}, err
	}

	factMap := make(map[string]playbook.Fact, len(factRows))
	factDTOs := make([]playbookFactDTO, 0, len(factRows))
	for _, r := range factRows {
		def, _ := playbook.FieldOf(r.FieldKey)
		factMap[r.FieldKey] = playbook.Fact{Field: r.FieldKey, Value: r.ValueText, Status: r.Status, Source: r.SourceNote}
		factDTOs = append(factDTOs, playbookFactDTO{
			Field: r.FieldKey, Label: def.Label, Level: def.Level,
			Value: r.ValueText, Status: r.Status, Source: r.SourceNote, UpdatedAt: r.UpdatedAt,
		})
	}

	changes := make([]playbook.Change, 0, len(changeRows))
	changeDTOs := make([]playbookChangeDTO, 0, len(changeRows))
	for _, c := range changeRows {
		def, _ := playbook.FieldOf(c.FieldKey)
		changes = append(changes, playbook.Change{Revision: c.Revision, Field: c.FieldKey, Impact: c.ImpactLevel})
		changeDTOs = append(changeDTOs, playbookChangeDTO{
			ID: c.ID, Revision: c.Revision, Field: c.FieldKey, Label: def.Label,
			OldValue: c.OldValue, NewValue: c.NewValue, OldStatus: c.OldStatus, NewStatus: c.NewStatus,
			Source: c.SourceNote, Impact: c.ImpactLevel,
			ImpactLabel: playbook.ImpactLabel(c.ImpactLevel), ImpactAction: playbook.ImpactAction(c.ImpactLevel),
			CreatedAt: c.CreatedAt,
		})
	}

	ideaDTOs := make([]playbookIdeaDTO, 0, len(ideaRows))
	staleCount := 0
	for _, r := range ideaRows {
		var idea playbook.Idea
		var scores playbook.Scores
		_ = json.Unmarshal([]byte(r.IdeaJSON), &idea)
		_ = json.Unmarshal([]byte(r.ScoresJSON), &scores)
		verdict := playbook.Evaluate(idea, scores, r.FactConflict, factMap)
		affected := playbook.AffectedBy(idea, r.ReviewedFactRev, changes)
		if len(affected) > 0 && (r.State == "active" || r.State == "promoted") {
			staleCount++
		}
		ideaDTOs = append(ideaDTOs, playbookIdeaDTO{
			ID: r.ID, ProductID: r.ProductID, Code: r.Code,
			Idea: idea, Scores: scores, FactConflict: r.FactConflict, State: r.State,
			ReviewedFactRev: r.ReviewedFactRev, ProjectID: r.ProjectID,
			Verdict: verdict, HypeWords: playbook.HypeWords(idea), AffectedBy: affected,
			CreatedAt: r.CreatedAt, UpdatedAt: r.UpdatedAt,
		})
	}

	var setup ai.UtilitySetup
	if s.AI != nil {
		setup = s.AI.UtilitySetup()
	}
	return playbookDetailDTO{
		Product: playbookProductDTO{
			ID: prod.ID, AccountID: prod.AccountID, Name: prod.Name, Code: prod.Code,
			Market: prod.Market, Platform: prod.Platform, AudienceNote: prod.AudienceNote,
			AllowedFormats: prod.AllowedFormats, BlockedFormats: prod.BlockedFormats,
			FactRevision: prod.FactRevision, FactCount: len(factRows), IdeaCount: len(ideaRows),
			StaleCount: staleCount, CreatedAt: prod.CreatedAt, UpdatedAt: prod.UpdatedAt,
		},
		StandardFields: playbook.StandardFields(),
		Statuses:       playbook.Statuses(),
		Facts:          factDTOs,
		Changes:        changeDTOs,
		Ideas:          ideaDTOs,
		AnalysisTarget: setup.Target,
		AnalysisHint:   setup.Hint,
	}, nil
}

func (s *Server) handlePlaybookSummary(w http.ResponseWriter) {
	products, ideas, stale := s.Store.CountPlaybookSummary()
	refs, scripts := s.Store.CountDailyWorkbench()
	pendingReviews, pubs := s.Store.CountReviewAndPubs()
	writeOK(w, map[string]any{
		"products":       products,
		"ideas":          ideas,
		"staleIdeas":     stale,
		"references":     refs,
		"scripts":        scripts,
		"pendingReviews": pendingReviews,
		"publications":   pubs,
	})
}

func (s *Server) handlePlaybookList(w http.ResponseWriter, args []json.RawMessage) {
	filter := argObject(args, 0)
	rows, err := s.Store.ListPlaybookProductsWithStats(strField(filter, "accountId"))
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	out := make([]playbookProductDTO, 0, len(rows))
	for _, r := range rows {
		out = append(out, playbookProductDTO{
			ID: r.ID, AccountID: r.AccountID, Name: r.Name, Code: r.Code,
			Market: r.Market, Platform: r.Platform, AudienceNote: r.AudienceNote,
			AllowedFormats: r.AllowedFormats, BlockedFormats: r.BlockedFormats,
			FactRevision: r.FactRevision, FactCount: r.FactCount, IdeaCount: r.IdeaCount,
			StaleCount: r.StaleCount, CreatedAt: r.CreatedAt, UpdatedAt: r.UpdatedAt,
		})
	}
	writeOK(w, out)
}

func (s *Server) handlePlaybookGet(w http.ResponseWriter, args []json.RawMessage) {
	id := strings.TrimSpace(argString(args, 0))
	if id == "" {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "缺少商品档案 ID。")
		return
	}
	detail, err := s.buildPlaybookDetail(id)
	if errors.Is(err, sql.ErrNoRows) {
		s.writeErr(w, "ERR_NOT_FOUND", "商品档案不存在。")
		return
	}
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	writeOK(w, detail)
}

func (s *Server) handlePlaybookCreateProduct(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	name := strings.TrimSpace(strField(obj, "name"))
	if name == "" {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "商品或主题名称不能为空。")
		return
	}
	now := store.NowISO()
	p := store.PlaybookProductRow{
		ID:             newUUID(),
		AccountID:      optStringPtr(obj, "accountId"),
		Name:           name,
		Code:           strings.TrimSpace(strField(obj, "code")),
		Market:         strings.TrimSpace(strField(obj, "market")),
		Platform:       normalizePlaybookPlatform(strField(obj, "platform")),
		AudienceNote:   strings.TrimSpace(strField(obj, "audienceNote")),
		AllowedFormats: cleanStringList(obj["allowedFormats"], 20),
		BlockedFormats: cleanStringList(obj["blockedFormats"], 20),
		FactRevision:   1,
		CreatedAt:      now,
		UpdatedAt:      now,
	}
	if err := s.Store.InsertPlaybookProduct(p); err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	detail, err := s.buildPlaybookDetail(p.ID)
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	writeOK(w, detail)
}

func (s *Server) handlePlaybookUpdateProduct(w http.ResponseWriter, args []json.RawMessage) {
	id := strings.TrimSpace(argString(args, 0))
	obj := argObject(args, 1)
	existing, err := s.Store.GetPlaybookProduct(id)
	if errors.Is(err, sql.ErrNoRows) {
		s.writeErr(w, "ERR_NOT_FOUND", "商品档案不存在。")
		return
	}
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	if v := strings.TrimSpace(strField(obj, "name")); v != "" {
		existing.Name = v
	}
	if _, ok := obj["code"]; ok {
		existing.Code = strings.TrimSpace(strField(obj, "code"))
	}
	if _, ok := obj["market"]; ok {
		existing.Market = strings.TrimSpace(strField(obj, "market"))
	}
	if _, ok := obj["platform"]; ok {
		existing.Platform = normalizePlaybookPlatform(strField(obj, "platform"))
	}
	if _, ok := obj["audienceNote"]; ok {
		existing.AudienceNote = strings.TrimSpace(strField(obj, "audienceNote"))
	}
	if _, ok := obj["allowedFormats"]; ok {
		existing.AllowedFormats = cleanStringList(obj["allowedFormats"], 20)
	}
	if _, ok := obj["blockedFormats"]; ok {
		existing.BlockedFormats = cleanStringList(obj["blockedFormats"], 20)
	}
	if _, ok := obj["accountId"]; ok {
		existing.AccountID = optStringPtr(obj, "accountId")
	}
	existing.UpdatedAt = store.NowISO()
	if err := s.Store.UpdatePlaybookProduct(existing); err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	detail, err := s.buildPlaybookDetail(id)
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	writeOK(w, detail)
}

func (s *Server) handlePlaybookSaveFact(w http.ResponseWriter, args []json.RawMessage) {
	productID := strings.TrimSpace(argString(args, 0))
	obj := argObject(args, 1)
	if productID == "" {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "缺少商品档案 ID。")
		return
	}
	fact, problem := playbook.NormalizeFact(playbook.Fact{
		Field:  strField(obj, "field"),
		Value:  strField(obj, "value"),
		Status: strField(obj, "status"),
		Source: strField(obj, "source"),
	})
	if problem != "" {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", problem)
		return
	}
	existingRows, err := s.Store.ListPlaybookFacts(productID)
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	before := playbook.Fact{Field: fact.Field, Status: playbook.StatusUnknown}
	for _, r := range existingRows {
		if r.FieldKey == fact.Field {
			before = playbook.Fact{Field: r.FieldKey, Value: r.ValueText, Status: r.Status, Source: r.SourceNote}
			break
		}
	}
	impact := playbook.ClassifyChange(before, fact)
	expectedRev, _ := intField(obj, "expectedRevision")
	_, chg, err := s.Store.UpsertPlaybookFact(productID, expectedRev, store.PlaybookFactRow{
		ProductID: productID, FieldKey: fact.Field, ValueText: fact.Value,
		Status: fact.Status, SourceNote: fact.Source, UpdatedAt: store.NowISO(),
	}, newUUID(), impact)
	if errors.Is(err, sql.ErrNoRows) {
		s.writeErr(w, "ERR_NOT_FOUND", "商品档案不存在。")
		return
	}
	if errors.Is(err, store.ErrConflict) {
		s.writeErr(w, "ERR_CONFLICT", "商品事实档案已被更新，请刷新后再保存。")
		return
	}
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	detail, err := s.buildPlaybookDetail(productID)
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	var lastChange *playbookChangeDTO
	if chg != nil {
		def, _ := playbook.FieldOf(chg.FieldKey)
		lastChange = &playbookChangeDTO{
			ID: chg.ID, Revision: chg.Revision, Field: chg.FieldKey, Label: def.Label,
			OldValue: chg.OldValue, NewValue: chg.NewValue, OldStatus: chg.OldStatus, NewStatus: chg.NewStatus,
			Source: chg.SourceNote, Impact: chg.ImpactLevel,
			ImpactLabel: playbook.ImpactLabel(chg.ImpactLevel), ImpactAction: playbook.ImpactAction(chg.ImpactLevel),
			CreatedAt: chg.CreatedAt,
		}
	}
	writeOK(w, map[string]any{"detail": detail, "change": lastChange})
}

func decodeIdeaAndScores(obj map[string]any) (playbook.Idea, playbook.Scores, string) {
	var idea playbook.Idea
	var scores playbook.Scores
	if raw, ok := obj["idea"]; ok {
		b, _ := json.Marshal(raw)
		_ = json.Unmarshal(b, &idea)
	}
	if raw, ok := obj["scores"]; ok {
		b, _ := json.Marshal(raw)
		_ = json.Unmarshal(b, &scores)
	}
	norm, problem := playbook.NormalizeIdea(idea)
	if problem != "" {
		return norm, scores, problem
	}
	if !playbook.ValidScores(scores) {
		return norm, scores, "五维评分每项必须为 0 到 2 的整数。"
	}
	return norm, scores, ""
}

func (s *Server) handlePlaybookSaveIdea(w http.ResponseWriter, args []json.RawMessage) {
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
	idea, scores, problem := decodeIdeaAndScores(obj)
	if problem != "" {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", problem)
		return
	}
	state := strFieldDef(obj, "state", "active")
	if !validIdeaStates[state] {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "创意状态不合法。")
		return
	}
	conflict := boolFieldDefault(obj, "factConflict", false)
	ideaJSON, _ := json.Marshal(idea)
	scoresJSON, _ := json.Marshal(scores)
	now := store.NowISO()
	ideaID := strings.TrimSpace(strField(obj, "id"))
	if ideaID == "" {
		code, err := s.Store.NextPlaybookIdeaCode(productID)
		if err != nil {
			s.writeErr(w, "ERR_DB", err.Error())
			return
		}
		row := store.PlaybookIdeaRow{
			ID: newUUID(), ProductID: productID, Code: code,
			IdeaJSON: string(ideaJSON), ScoresJSON: string(scoresJSON),
			FactConflict: conflict, State: state, ReviewedFactRev: prod.FactRevision,
			CreatedAt: now, UpdatedAt: now,
		}
		if err := s.Store.InsertPlaybookIdea(row); err != nil {
			s.writeErr(w, "ERR_DB", err.Error())
			return
		}
	} else {
		existing, err := s.Store.GetPlaybookIdea(ideaID)
		if errors.Is(err, sql.ErrNoRows) || existing.ProductID != productID {
			s.writeErr(w, "ERR_NOT_FOUND", "创意条目不存在。")
			return
		}
		if err != nil {
			s.writeErr(w, "ERR_DB", err.Error())
			return
		}
		existing.IdeaJSON = string(ideaJSON)
		existing.ScoresJSON = string(scoresJSON)
		existing.FactConflict = conflict
		existing.State = state
		if boolFieldDefault(obj, "markReviewed", true) {
			existing.ReviewedFactRev = prod.FactRevision
		}
		existing.UpdatedAt = now
		if err := s.Store.UpdatePlaybookIdea(existing); err != nil {
			s.writeErr(w, "ERR_DB", err.Error())
			return
		}
	}
	detail, err := s.buildPlaybookDetail(productID)
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	writeOK(w, detail)
}

func (s *Server) handlePlaybookDeleteIdea(w http.ResponseWriter, args []json.RawMessage) {
	productID := strings.TrimSpace(argString(args, 0))
	ideaID := strings.TrimSpace(argString(args, 1))
	existing, err := s.Store.GetPlaybookIdea(ideaID)
	if errors.Is(err, sql.ErrNoRows) || existing.ProductID != productID {
		s.writeErr(w, "ERR_NOT_FOUND", "创意条目不存在。")
		return
	}
	if err := s.Store.SoftDeletePlaybookIdea(ideaID, store.NowISO()); err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	detail, err := s.buildPlaybookDetail(productID)
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	writeOK(w, detail)
}

// handlePlaybookPromoteIdea turns a matrix idea into a real director project
// with its audience, hook and verified facts carried over.
func (s *Server) handlePlaybookPromoteIdea(w http.ResponseWriter, args []json.RawMessage) {
	productID := strings.TrimSpace(argString(args, 0))
	ideaID := strings.TrimSpace(argString(args, 1))
	prod, err := s.Store.GetPlaybookProduct(productID)
	if errors.Is(err, sql.ErrNoRows) {
		s.writeErr(w, "ERR_NOT_FOUND", "商品档案不存在。")
		return
	}
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	row, err := s.Store.GetPlaybookIdea(ideaID)
	if errors.Is(err, sql.ErrNoRows) || row.ProductID != productID {
		s.writeErr(w, "ERR_NOT_FOUND", "创意条目不存在。")
		return
	}
	if row.FactConflict {
		s.writeErr(w, "ERR_CONFLICT", "该创意存在商品事实或合规冲突，先修订解除冲突后再立项。")
		return
	}
	var idea playbook.Idea
	_ = json.Unmarshal([]byte(row.IdeaJSON), &idea)
	title := fmt.Sprintf("%s · %s %s", prod.Name, row.Code, idea.Angle)
	goal := strings.TrimSpace(fmt.Sprintf("人群：%s｜场景：%s｜动机：%s｜卖点：%s｜首帧：%s｜证明：%s",
		idea.Audience, idea.Scene, idea.Motive, idea.SellingPoint, idea.FirstFrame, idea.Proof))
	input := map[string]any{
		"title":      title,
		"goal":       goal,
		"platform":   prod.Platform,
		"originMode": "playbook",
		"tags":       []any{row.Code, idea.Format, idea.HookType},
	}
	if prod.AccountID != nil {
		input["accountId"] = *prod.AccountID
	}
	project, err := s.createProjectInternal(input)
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	pid := project.ID
	row.ProjectID = &pid
	row.State = "promoted"
	row.ReviewedFactRev = prod.FactRevision
	row.UpdatedAt = store.NowISO()
	if err := s.Store.UpdatePlaybookIdea(row); err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	detail, err := s.buildPlaybookDetail(productID)
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	writeOK(w, map[string]any{"project": project, "detail": detail})
}
