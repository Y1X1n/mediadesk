package api

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"sync"
	"time"

	"mediadesk-go/internal/ai"
	"mediadesk-go/internal/playbook"
	"mediadesk-go/internal/store"
)

type agentStepLog struct {
	Name       string `json:"name"`
	Status     string `json:"status"` // running | done | warn | failed
	Detail     string `json:"detail"`
	DurationMs int64  `json:"durationMs"`
}

type agentRunDTO struct {
	ID         string         `json:"id"`
	Kind       string         `json:"kind"`
	ProductID  *string        `json:"productId"`
	Status     string         `json:"status"`
	Summary    string         `json:"summary"`
	Steps      []agentStepLog `json:"steps"`
	Result     map[string]any `json:"result"`
	ErrorText  string         `json:"errorText"`
	DurationMs int64          `json:"durationMs"`
	CreatedAt  string         `json:"createdAt"`
	UpdatedAt  string         `json:"updatedAt"`
}

func agentRunRowToDTO(r store.AgentRunRow) agentRunDTO {
	var steps []agentStepLog
	_ = json.Unmarshal([]byte(r.StepsJSON), &steps)
	if steps == nil {
		steps = []agentStepLog{}
	}
	var res map[string]any
	_ = json.Unmarshal([]byte(r.ResultJSON), &res)
	if res == nil {
		res = map[string]any{}
	}
	return agentRunDTO{
		ID: r.ID, Kind: r.Kind, ProductID: r.ProductID, Status: r.Status,
		Summary: r.Summary, Steps: steps, Result: res, ErrorText: r.ErrorText,
		DurationMs: r.DurationMs, CreatedAt: r.CreatedAt, UpdatedAt: r.UpdatedAt,
	}
}

type agentTracker struct {
	srv   *Server
	row   store.AgentRunRow
	steps []agentStepLog
	start time.Time
	mu    sync.Mutex
}

func (s *Server) startAgentRun(kind string, productID *string, summary string) *agentTracker {
	now := store.NowISO()
	row := store.AgentRunRow{
		ID: newUUID(), Kind: kind, ProductID: productID, Status: "running",
		Summary: summary, StepsJSON: "[]", ResultJSON: "{}", CreatedAt: now, UpdatedAt: now,
	}
	_ = s.Store.InsertAgentRun(row)
	tr := &agentTracker{srv: s, row: row, steps: []agentStepLog{}, start: time.Now()}
	s.Broadcast("agent-run", agentRunRowToDTO(row))
	return tr
}

func (tr *agentTracker) addStep(name, status, detail string, d time.Duration) {
	tr.mu.Lock()
	tr.steps = append(tr.steps, agentStepLog{Name: name, Status: status, Detail: detail, DurationMs: d.Milliseconds()})
	sb, _ := json.Marshal(tr.steps)
	tr.row.StepsJSON = string(sb)
	tr.row.DurationMs = time.Since(tr.start).Milliseconds()
	tr.row.UpdatedAt = store.NowISO()
	snap := tr.row
	tr.mu.Unlock()
	_ = tr.srv.Store.UpdateAgentRun(snap)
	tr.srv.Broadcast("agent-run", agentRunRowToDTO(snap))
}

func (tr *agentTracker) finish(status, summary string, result map[string]any, errText string) agentRunDTO {
	tr.mu.Lock()
	sb, _ := json.Marshal(tr.steps)
	rb, _ := json.Marshal(result)
	tr.row.Status = status
	tr.row.Summary = summary
	tr.row.StepsJSON = string(sb)
	tr.row.ResultJSON = string(rb)
	tr.row.ErrorText = errText
	tr.row.DurationMs = time.Since(tr.start).Milliseconds()
	tr.row.UpdatedAt = store.NowISO()
	snap := tr.row
	tr.mu.Unlock()
	_ = tr.srv.Store.UpdateAgentRun(snap)
	dto := agentRunRowToDTO(snap)
	tr.srv.Broadcast("agent-run", dto)
	return dto
}

// handleAgentInbox aggregates the 4 daily decision queues so the director
// spends 10 minutes approving AI-completed work instead of filling forms.
func (s *Server) handleAgentInbox(w http.ResponseWriter, args []json.RawMessage) {
	filter := argObject(args, 0)
	pid := strField(filter, "productId")

	refRows, _ := s.Store.ListPlaybookReferences(pid, "", "")
	scriptRows, _ := s.Store.ListPlaybookScripts(pid)
	reviewRows, _ := s.Store.ListPlaybookReviews(pid, "")
	pubRows, _ := s.Store.ListPlaybookPublications(pid)
	runRows, _ := s.Store.ListAgentRuns(15)
	ideaRows := []store.PlaybookIdeaRow{}
	if pid != "" {
		ideaRows, _ = s.Store.ListPlaybookIdeas(pid)
	}

	usedRef := map[string]bool{}
	scriptByRef := map[string]bool{}
	draftScripts := []playbookScriptDTO{}
	toFinalizeScripts := []playbookScriptDTO{}
	for _, sc := range scriptRows {
		if sc.ReferenceID != nil {
			usedRef[*sc.ReferenceID] = true
			scriptByRef[*sc.ReferenceID] = true
		}
		dto := s.buildScriptDTO(sc)
		if dto.SaveState == "draft" && dto.Status != "published" {
			draftScripts = append(draftScripts, dto)
		}
		if sc.Status == "draft" || sc.Status == "ready" {
			toFinalizeScripts = append(toFinalizeScripts, dto)
		}
	}
	topCandidates := []playbookRefDTO{}
	crossMigrations := []playbookRefDTO{}
	toApproveRefs := []playbookRefDTO{}
	for _, r := range refRows {
		if r.ShellStatus == "blocked" || usedRef[r.ID] {
			continue
		}
		dto := refRowToDTO(r)
		if dto.Tier == "cross_category" && !scriptByRef[r.ID] {
			crossMigrations = append(crossMigrations, dto)
		}
		if len(topCandidates) < 15 && (r.ShellStatus == "shootable" || r.ShellStatus == "adapt_hook" || dto.Breakdown != nil) {
			topCandidates = append(topCandidates, dto)
		}
		if dto.Breakdown != nil || dto.Tier == "own_mother" {
			toApproveRefs = append(toApproveRefs, dto)
		}
	}
	pendingIdeas := []map[string]any{}
	for _, ir := range ideaRows {
		var idea playbook.Idea
		var scores playbook.Scores
		_ = json.Unmarshal([]byte(ir.IdeaJSON), &idea)
		_ = json.Unmarshal([]byte(ir.ScoresJSON), &scores)
		if ir.State == "active" && ir.ProjectID == nil {
			pendingIdeas = append(pendingIdeas, map[string]any{
				"id": ir.ID, "code": ir.Code, "idea": idea, "scores": scores, "createdAt": ir.CreatedAt,
			})
		}
	}
	if len(pendingIdeas) > 8 {
		pendingIdeas = pendingIdeas[:8]
	}
	toSignOffReviews := []playbookReviewDTO{}
	for _, rv := range reviewRows {
		if rv.Verdict != "approved" {
			toSignOffReviews = append(toSignOffReviews, s.reviewRowToDTO(rv))
		}
	}
	toScaleMothers := []playbookPubDTO{}
	for _, p := range pubRows {
		dto := s.pubRowToDTO(p)
		if dto.Diagnosis.Stage == "mother_ready" && dto.Status != "promoted_mother" {
			toScaleMothers = append(toScaleMothers, dto)
		}
	}
	runs := make([]agentRunDTO, 0, len(runRows))
	for _, r := range runRows {
		runs = append(runs, agentRunRowToDTO(r))
	}
	var setup ai.UtilitySetup
	if s.AI != nil {
		setup = s.AI.UtilitySetup()
	}
	writeOK(w, map[string]any{
		"toApproveRefs":     toApproveRefs,
		"topCandidates":     topCandidates,
		"crossMigrations":   crossMigrations,
		"pendingIdeas":      pendingIdeas,
		"draftScripts":      draftScripts,
		"toFinalizeScripts": toFinalizeScripts,
		"toSignOffReviews":  toSignOffReviews,
		"toScaleMothers":    toScaleMothers,
		"pendingRefCount":   countPendingRefs(refRows),
		"runs":              runs,
		"hotDirs":           s.hotDirStatus(),
		"analysisTarget":    setup.Target,
		"analysisHint":      setup.Hint,
	})
}

func countPendingRefs(rows []store.PlaybookRefRow) int {
	n := 0
	for _, r := range rows {
		if r.ShellStatus == "pending" || (r.ShellStatus != "blocked" && strings.TrimSpace(r.BreakdownJSON) == "" && r.Tier != "own_mother") {
			n++
		}
	}
	return n
}

func (s *Server) handleAgentRuns(w http.ResponseWriter, args []json.RawMessage) {
	rows, err := s.Store.ListAgentRuns(25)
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	out := make([]agentRunDTO, 0, len(rows))
	for _, r := range rows {
		out = append(out, agentRunRowToDTO(r))
	}
	writeOK(w, out)
}

// handleAgentExtractFacts parses raw product text or image into a structured
// Fact Register (eliminating 17 manual form inputs).
func (s *Server) handleAgentExtractFacts(ctx context.Context, w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	if !s.directorRecipientAllowed(w, strField(obj, "destination")) {
		return
	}
	rawText := strings.TrimSpace(strField(obj, "rawText"))
	imagePath := strings.TrimSpace(strField(obj, "imagePath"))
	var attachments []ai.MediaAttachment
	if imagePath != "" {
		att, err := ai.LoadLocalAttachment(imagePath)
		if err != nil {
			s.writeErr(w, "ERR_INVALID_ARGUMENT", err.Error())
			return
		}
		attachments = append(attachments, att)
	}
	if rawText == "" && len(attachments) == 0 {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "请粘贴商品详情文案/参数表，或附商品图片。")
		return
	}

	prodID := strings.TrimSpace(strField(obj, "productId"))
	var pidPtr *string
	if prodID != "" {
		pidPtr = &prodID
	}
	tr := s.startAgentRun("extract_facts", pidPtr, "AI 正在解析原始商品资料并构建事实档案")

	t0 := time.Now()
	raw, err := s.AI.CompleteDeclaredUtilityMultimodal(ctx, strField(obj, "destination"),
		playbook.ExtractFactsInstructions,
		rawText+"\n\n严格输出 JSON 对象，不要 Markdown 围栏。", attachments, 3500)
	if err != nil {
		tr.addStep("解析商品资料", "failed", err.Error(), time.Since(t0))
		tr.finish("failed", "AI 解析商品资料失败", nil, err.Error())
		s.writeErr(w, "ERR_AI", err.Error())
		return
	}
	parsed, err := playbook.ReadExtractedFacts(raw)
	if err != nil {
		tr.addStep("校验提取字段", "failed", err.Error(), time.Since(t0))
		tr.finish("failed", "提取结果未通过字段校验", nil, err.Error())
		s.writeErr(w, "ERR_AI", err.Error())
		return
	}
	tr.addStep("AI 提取商品事实", "done", fmt.Sprintf("提取 %d 项事实，%d 项待核缺口", len(parsed.Facts), len(parsed.UnknownGaps)), time.Since(t0))

	now := store.NowISO()
	if prodID == "" {
		name := strings.TrimSpace(strField(obj, "name"))
		if name == "" {
			name = parsed.ProductName
		}
		if name == "" {
			name = "未命名商品档案"
		}
		market := strings.TrimSpace(strField(obj, "market"))
		if market == "" {
			market = parsed.Market
		}
		p := store.PlaybookProductRow{
			ID: newUUID(), AccountID: optStringPtr(obj, "accountId"), Name: name,
			Market: market, Platform: normalizePlaybookPlatform(strField(obj, "platform")),
			AudienceNote:   parsed.AudienceNote,
			AllowedFormats: []string{"产品实测", "对比实验", "真人口播"},
			BlockedFormats: []string{"明星背书", "街头访谈"},
			FactRevision:   1, CreatedAt: now, UpdatedAt: now,
		}
		if err := s.Store.InsertPlaybookProduct(p); err != nil {
			tr.finish("failed", "创建商品档案失败", nil, err.Error())
			s.writeErr(w, "ERR_DB", err.Error())
			return
		}
		prodID = p.ID
		tr.row.ProductID = &prodID
	} else if existing, err := s.Store.GetPlaybookProduct(prodID); err == nil && existing.AudienceNote == "" && parsed.AudienceNote != "" {
		existing.AudienceNote = parsed.AudienceNote
		existing.UpdatedAt = now
		_ = s.Store.UpdatePlaybookProduct(existing)
	}

	saved := 0
	for _, f := range parsed.Facts {
		_, _, err := s.Store.UpsertPlaybookFact(prodID, 0, store.PlaybookFactRow{
			ProductID: prodID, FieldKey: f.Field, ValueText: f.Value,
			Status: f.Status, SourceNote: f.Source, UpdatedAt: now,
		}, newUUID(), playbook.ImpactNone)
		if err == nil {
			saved++
		}
	}
	detail, err := s.buildPlaybookDetail(prodID)
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	run := tr.finish("done", fmt.Sprintf("已自动建档并写入 %d 项商品事实", saved), map[string]any{
		"productId": prodID, "savedFacts": saved, "unknownGaps": parsed.UnknownGaps,
	}, "")
	writeOK(w, map[string]any{"detail": detail, "unknownGaps": parsed.UnknownGaps, "run": run})
}

// handleAgentRunSourcing executes the autonomous morning pipeline:
// 1) AI screens pending references against blocked formats & product facts;
// 2) Concurrent goroutine fan-out (up to 4 parallel workers) runs AI Breakdown on Top K candidates.
func (s *Server) handleAgentRunSourcing(ctx context.Context, w http.ResponseWriter, args []json.RawMessage) {
	productID := strings.TrimSpace(argString(args, 0))
	opts := argObject(args, 1)
	if productID == "" {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "请先选择商品档案。")
		return
	}
	if !s.directorRecipientAllowed(w, strField(opts, "destination")) {
		return
	}
	prodCtx, _, err := s.loadProductContextForAI(productID)
	if errors.Is(err, sql.ErrNoRows) {
		s.writeErr(w, "ERR_NOT_FOUND", "商品档案不存在。")
		return
	}
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	dest := strField(opts, "destination")
	tr := s.startAgentRun("morning_sourcing", &productID, "早班流水线：自动筛外壳 + 并发 AI 拆片")

	rows, _ := s.Store.ListPlaybookReferences(productID, "", "")
	pending := []store.PlaybookRefRow{}
	for _, r := range rows {
		if r.Tier != "own_mother" && r.ShellStatus == "pending" && len(pending) < 20 {
			pending = append(pending, r)
		}
	}

	screened := 0
	if len(pending) > 0 {
		t0 := time.Now()
		batch := make([]map[string]any, 0, len(pending))
		byID := map[string]store.PlaybookRefRow{}
		for _, r := range pending {
			byID[r.ID] = r
			batch = append(batch, map[string]any{
				"id": r.ID, "tier": r.Tier, "title": r.Title, "author": r.Author,
				"transcript": truncateText(r.Transcript, 400), "metrics": json.RawMessage(r.MetricsJSON),
			})
		}
		payload, _ := json.Marshal(map[string]any{"productContext": prodCtx, "references": batch})
		raw, err := s.AI.CompleteDeclaredUtilityLimited(ctx, dest, playbook.ScreenInstructions,
			string(payload)+"\n\n严格输出 JSON 对象，不要 Markdown 围栏。", 3500)
		if err != nil {
			tr.addStep("AI 外壳过滤与打分", "failed", err.Error(), time.Since(t0))
			tr.finish("failed", "AI 筛选阶段失败", nil, err.Error())
			s.writeErr(w, "ERR_AI", err.Error())
			return
		}
		if results, err := playbook.ReadScreenResults(raw); err == nil {
			now := store.NowISO()
			for _, res := range results {
				if row, ok := byID[res.ID]; ok {
					row.ShellStatus = res.ShellStatus
					row.ShellReason = res.Reason
					row.MatchScore = res.MatchScore
					row.UpdatedAt = now
					if s.Store.UpdatePlaybookReference(row) == nil {
						screened++
					}
				}
			}
		}
		tr.addStep("AI 外壳过滤与打分", "done", fmt.Sprintf("完成 %d 条参考片外壳评估", screened), time.Since(t0))
	}

	// Step 2: Concurrent fan-out AI Breakdown on Top K shootable/adapt_hook references
	maxK, ok := intField(opts, "maxBreakdown")
	if !ok || maxK <= 0 {
		maxK = 4
	}
	if maxK > 8 {
		maxK = 8
	}
	refreshed, _ := s.Store.ListPlaybookReferences(productID, "", "")
	targets := []store.PlaybookRefRow{}
	for _, r := range refreshed {
		if r.ShellStatus == "blocked" || strings.TrimSpace(r.BreakdownJSON) != "" {
			continue
		}
		if strings.TrimSpace(r.LocalMediaPath) == "" && strings.TrimSpace(r.Transcript) == "" && strings.TrimSpace(r.CommentsText) == "" {
			continue
		}
		targets = append(targets, r)
		if len(targets) >= maxK {
			break
		}
	}

	brokenDown := 0
	if len(targets) > 0 {
		t1 := time.Now()
		sem := make(chan struct{}, 4)
		var wg sync.WaitGroup
		var mu sync.Mutex
		for _, target := range targets {
			wg.Add(1)
			go func(r store.PlaybookRefRow) {
				defer wg.Done()
				sem <- struct{}{}
				defer func() { <-sem }()
				var atts []ai.MediaAttachment
				if strings.TrimSpace(r.LocalMediaPath) != "" {
					if att, err := ai.LoadLocalAttachment(r.LocalMediaPath); err == nil {
						atts = append(atts, att)
					}
				}
				payload, _ := json.Marshal(map[string]any{
					"productContext": prodCtx,
					"reference": map[string]any{
						"tier": r.Tier, "platform": r.Platform, "title": r.Title,
						"author": r.Author, "transcript": truncateText(r.Transcript, 6000),
						"comments": truncateText(r.CommentsText, 3000), "hasVideo": len(atts) > 0,
					},
				})
				raw, err := s.AI.CompleteDeclaredUtilityMultimodal(ctx, dest, playbook.BreakdownInstructions,
					string(payload)+"\n\n严格输出 JSON 对象，不要 Markdown 围栏。", atts, 4000)
				if err != nil {
					return
				}
				bd, err := playbook.ReadBreakdown(raw)
				if err != nil {
					return
				}
				bd.SuggestedCorpus = playbook.ExtractCorpusCandidates(bd)
				b, _ := json.Marshal(bd)
				r.BreakdownJSON = string(b)
				r.ShellStatus = bd.ShellStatus
				if bd.ShellReason != "" {
					r.ShellReason = bd.ShellReason
				}
				r.UpdatedAt = store.NowISO()
				if s.Store.UpdatePlaybookReference(r) == nil {
					mu.Lock()
					brokenDown++
					mu.Unlock()
				}
			}(target)
		}
		wg.Wait()
		tr.addStep("并发 AI 拆片", "done", fmt.Sprintf("并行拆解完成 %d / %d 条 Top 候选片", brokenDown, len(targets)), time.Since(t1))
	}

	run := tr.finish("done", fmt.Sprintf("筛选 %d 条 · 并行拆片 %d 条，已投递决策收件箱", screened, brokenDown), map[string]any{
		"screened": screened, "brokenDown": brokenDown,
	}, "")
	writeOK(w, map[string]any{"run": run, "screened": screened, "brokenDown": brokenDown})
}

// handleAgentRunAutoScript generates a shot script and self-repairs only the
// five hard guardrails (never word count, spoken reference seconds or greetings).
func (s *Server) handleAgentRunAutoScript(ctx context.Context, w http.ResponseWriter, args []json.RawMessage) {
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
	prodCtx, factMap, _ := s.loadProductContextForAI(productID)
	rules := s.productRules(prod)
	dest := strField(opts, "destination")
	tr := s.startAgentRun("auto_script", &productID, "AI 写分镜脚本并执行五道底线自修（不限字数/允许问候）")

	ideaID := optStringPtr(opts, "ideaId")
	refID := optStringPtr(opts, "referenceId")
	var chosenIdea, chosenRef any
	if ideaID != nil {
		if iRow, err := s.Store.GetPlaybookIdea(*ideaID); err == nil {
			chosenIdea = json.RawMessage(iRow.IdeaJSON)
		}
	}
	if refID != nil {
		if rRow, err := s.Store.GetPlaybookReference(*refID); err == nil {
			chosenRef = map[string]any{
				"title": rRow.Title, "breakdown": rRow.BreakdownJSON,
				"transcript": truncateText(rRow.Transcript, 2500),
			}
		}
	}
	antiPatterns := s.antiPatternsForProduct(productID)
	citations := s.resolveCitations(productID, s.citationsFromArgs(opts))
	promptOpts := playbook.ScriptPromptOptions{
		StructureType: strings.TrimSpace(strField(opts, "structureType")),
		HookCategory:  strings.TrimSpace(strField(opts, "hookCategory")),
		AntiPatterns:  antiPatterns, Citations: citations,
		ExtraNote: strings.TrimSpace(strField(opts, "note")),
	}
	lang := strFieldDef(opts, "language", "zh")
	t0 := time.Now()
	payload, _ := json.Marshal(map[string]any{
		"productContext": prodCtx, "language": lang, "targetPace": playbook.DefaultPace(lang),
		"idea": chosenIdea, "reference": chosenRef,
		"structureType": promptOpts.StructureType, "hookCategory": promptOpts.HookCategory,
		"antiPatterns": antiPatterns, "citations": citations, "extraNote": promptOpts.ExtraNote,
	})
	raw, err := s.AI.CompleteDeclaredUtilityLimited(ctx, dest, playbook.BuildScriptInstructions(rules, promptOpts),
		string(payload)+"\n\n严格输出 JSON 对象，不要 Markdown 围栏。", 6500)
	if err != nil {
		tr.addStep("AI 生成初稿脚本", "failed", err.Error(), time.Since(t0))
		tr.finish("failed", "脚本生成失败", nil, err.Error())
		s.writeErr(w, "ERR_AI", err.Error())
		return
	}
	script, err := playbook.ReadShotScript(raw)
	if err != nil {
		tr.finish("failed", "脚本 JSON 校验失败", nil, err.Error())
		s.writeErr(w, "ERR_AI", err.Error())
		return
	}
	if script.Title == "" {
		script.Title = prod.Name + " 分镜脚本"
	}
	audit := playbook.AuditScript(script, factMap, rules)
	tr.addStep("AI 初稿 + 五道底线门禁", statusOf(audit.Passed),
		fmt.Sprintf("总时长 %.1fs，参考朗读约 %.1fs（仅提示），底线阻断 %d 项", audit.TotalDurationSec, audit.TotalSpokenSec, len(audit.Blockers)), time.Since(t0))

	repairRounds := 0
	for !audit.Passed && repairRounds < 2 {
		repairRounds++
		trStart := time.Now()
		repPayload, _ := json.Marshal(map[string]any{
			"productContext": prodCtx, "script": script, "issues": audit.Issues,
			"blockers": audit.Blockers, "budgetRows": audit.Rows, "info": audit.Info,
		})
		fixedRaw, err := s.AI.CompleteDeclaredUtilityLimited(ctx, dest, playbook.BuildRepairInstructions(rules),
			string(repPayload)+"\n\n严格输出修复后的 JSON 对象，不要 Markdown 围栏。", 6500)
		if err != nil {
			tr.addStep(fmt.Sprintf("自动自修第 %d 轮", repairRounds), "warn", err.Error(), time.Since(trStart))
			break
		}
		if repaired, err := playbook.ReadShotScript(fixedRaw); err == nil {
			script = repaired
			audit = playbook.AuditScript(script, factMap, rules)
			tr.addStep(fmt.Sprintf("自动自修第 %d 轮", repairRounds), statusOf(audit.Passed),
				fmt.Sprintf("剩余底线阻断 %d 项", len(audit.Blockers)), time.Since(trStart))
		}
	}

	code, _ := s.Store.NextPlaybookScriptCode(productID, "")
	sb, _ := json.Marshal(script)
	citJSON, _ := json.Marshal(citations)
	now := store.NowISO()
	status := "draft"
	if audit.Passed {
		status = "ready"
	}
	row := store.PlaybookScriptRow{
		ID: newUUID(), ProductID: productID, IdeaID: ideaID, ReferenceID: refID,
		Code: code, VariantType: "original", Title: script.Title,
		Language: script.Language, TargetPace: script.TargetPace, ScriptJSON: string(sb),
		Status: status, SaveState: "draft", CitationsJSON: string(citJSON),
		FactRevAtWrite: prod.FactRevision, CreatedAt: now, UpdatedAt: now,
	}
	if err := s.Store.InsertPlaybookScript(row); err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	dto := s.buildScriptDTO(row)
	run := tr.finish("done", fmt.Sprintf("脚本 %s 已落库（自修 %d 轮，底线门禁：%v）", code, repairRounds, audit.Passed), map[string]any{
		"scriptId": dto.ID, "code": dto.Code, "repairRounds": repairRounds, "passed": audit.Passed,
		"blockers": audit.Blockers, "citedCount": len(citations),
	}, "")
	writeOK(w, map[string]any{"script": dto, "repairRounds": repairRounds, "run": run, "citations": citations})
}

func statusOf(ok bool) string {
	if ok {
		return "done"
	}
	return "warn"
}
