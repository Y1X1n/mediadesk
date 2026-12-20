package api

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"time"

	"mediadesk-go/internal/ai"
	"mediadesk-go/internal/playbook"
	"mediadesk-go/internal/store"
	"mediadesk-go/internal/workspace"
)

func (s *Server) dispatchCrossMigrateAsync(refID, productID, dest string) bool {
	if strings.TrimSpace(refID) == "" || strings.TrimSpace(productID) == "" || strings.TrimSpace(dest) == "" {
		return false
	}
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 3*time.Minute)
		defer cancel()
		_, _ = s.runCrossMigrate(ctx, refID, productID, dest)
	}()
	return true
}

// runCrossMigrate chains one cross-category reference through multimodal
// 5-layer breakdown -> corpus extraction -> fact-grounded migration draft.
func (s *Server) runCrossMigrate(ctx context.Context, refID, productID, dest string) (map[string]any, error) {
	ref, err := s.Store.GetPlaybookReference(refID)
	if errors.Is(err, sql.ErrNoRows) || ref.DeletedAt != nil {
		return nil, errors.New("跨类目参考片不存在。")
	}
	if err != nil {
		return nil, err
	}
	if productID == "" && ref.ProductID != nil {
		productID = *ref.ProductID
	}
	if productID == "" {
		return nil, errors.New("跨类目迁移需要先选择商品档案。")
	}
	prod, err := s.Store.GetPlaybookProduct(productID)
	if err != nil {
		return nil, errors.New("商品档案不存在。")
	}
	rules := s.productRules(prod)
	prodCtx, factMap, _ := s.loadProductContextForAI(productID)
	tr := s.startAgentRun("cross_migrate", &productID, "跨类目 1 分钟迁移：5 层骨相拆片 → 语料提炼 → 迁移脚本草稿")

	var attachments []ai.MediaAttachment
	if strings.TrimSpace(ref.LocalMediaPath) != "" {
		if att, err := ai.LoadLocalAttachment(ref.LocalMediaPath); err == nil {
			attachments = append(attachments, att)
		}
	}
	if len(attachments) == 0 && strings.TrimSpace(ref.Transcript) == "" && strings.TrimSpace(ref.CommentsText) == "" {
		errText := "跨类目参考片缺少本地视频、逐字稿或热评，无法拆解。"
		tr.addStep("载入跨类目参考片", "failed", errText, 0)
		tr.finish("failed", "跨类目迁移失败", nil, errText)
		return nil, errors.New(errText)
	}
	ref.ProductID = &productID
	tr.addStep("载入跨类目参考片", "done", fmt.Sprintf("《%s》平台=%s，媒体附件 %d 个", ref.Title, ref.Platform, len(attachments)), 0)

	// 1) Five-layer bone structure breakdown.
	t0 := time.Now()
	bdPayload, _ := json.Marshal(map[string]any{
		"productContext": prodCtx,
		"reference": map[string]any{
			"tier": "cross_category", "platform": ref.Platform, "title": ref.Title, "author": ref.Author,
			"transcript": truncateText(ref.Transcript, 6000), "comments": truncateText(ref.CommentsText, 3000),
			"hasVideo": len(attachments) > 0,
		},
	})
	rawBD, err := s.AI.CompleteDeclaredUtilityMultimodal(ctx, dest, playbook.BreakdownInstructions,
		string(bdPayload)+"\n\n严格输出 JSON 对象，不要 Markdown 围栏。", attachments, 5000)
	if err != nil {
		tr.addStep("多模态 5 层骨相拆片", "failed", err.Error(), time.Since(t0))
		tr.finish("failed", "跨类目拆片失败", nil, err.Error())
		return nil, err
	}
	bd, err := playbook.ReadBreakdown(rawBD)
	if err != nil {
		tr.addStep("多模态 5 层骨相拆片", "failed", err.Error(), time.Since(t0))
		tr.finish("failed", "跨类目拆片 JSON 校验失败", nil, err.Error())
		return nil, err
	}
	bd.SuggestedCorpus = playbook.ExtractCorpusCandidates(bd)
	bdBytes, _ := json.Marshal(bd)
	ref.BreakdownJSON = string(bdBytes)
	ref.ShellStatus = bd.ShellStatus
	if bd.ShellReason != "" {
		ref.ShellReason = bd.ShellReason
	}
	if ref.MatchScore == 0 {
		ref.MatchScore = 88
	}
	ref.UpdatedAt = store.NowISO()
	if err := s.Store.UpdatePlaybookReference(ref); err != nil {
		tr.finish("failed", "保存拆片失败", nil, err.Error())
		return nil, err
	}
	_ = s.ensureLayout()
	exportPath := ""
	if rel, err := workspace.ExportBreakdown(s.Store.WorkspaceRoot, "videos",
		fmt.Sprintf("%s_%s_5层骨相拆片", time.Now().Format("20060102"), ref.Title),
		renderBreakdownMarkdown(ref.Title, bd)); err == nil {
		exportPath = rel
	}
	tr.addStep("多模态 5 层骨相拆片", "done",
		fmt.Sprintf("钩子=%s，结构=%s，可复刻性=%s", bd.HookAnatomy.HookCategory, bd.StructureBeats.StructureType, bd.ProofEngine.Reproducibility), time.Since(t0))

	// 2) Auto-extract atomic corpus cards into the product corpus library.
	t1 := time.Now()
	existing, _ := s.Store.ListPlaybookCorpus(productID, "", "")
	seen := map[string]bool{}
	for _, c := range existing {
		seen[c.Category+"|"+c.Content+"|"+c.SourceID] = true
	}
	now := store.NowISO()
	createdCorpus := []map[string]any{}
	citeInputs := []playbook.CitationSnapshot{{Kind: "breakdown", ID: ref.ID}}
	for _, cand := range bd.SuggestedCorpus {
		key := cand.Category + "|" + cand.Content + "|" + ref.ID
		if seen[key] {
			continue
		}
		seen[key] = true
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
		pid := productID
		crow := store.PlaybookCorpusRow{
			ID: newUUID(), ProductID: &pid, Category: cand.Category, Title: cand.Title, Content: cand.Content,
			MetaJSON: metaJSON, TagsJSON: tagsJSON, SourceType: "breakdown", SourceID: ref.ID,
			CreatedAt: now, UpdatedAt: now,
		}
		if err := s.Store.InsertPlaybookCorpus(crow); err == nil {
			createdCorpus = append(createdCorpus, corpusRowToDTO(crow))
			if len(citeInputs) < 5 {
				citeInputs = append(citeInputs, playbook.CitationSnapshot{Kind: "corpus", ID: crow.ID})
			}
		}
	}
	tr.addStep("自动提炼原子语料卡", "done", fmt.Sprintf("新收入 %d 条语料，已作为迁移参考", len(createdCorpus)), time.Since(t1))

	// 3) Generate a draft script already mapped onto our product facts.
	t2 := time.Now()
	citations := s.resolveCitations(productID, citeInputs)
	antiPatterns := s.antiPatternsForProduct(productID)
	promptOpts := playbook.ScriptPromptOptions{
		StructureType: bd.StructureBeats.StructureType, HookCategory: bd.HookAnatomy.HookCategory,
		AntiPatterns: antiPatterns, Citations: citations,
		ExtraNote: "这是跨类目迁移草稿：借用原片骨相与逐段迁移映射，把画面与口播替换为当前商品可拍事实；允许自然问候语，不限字数。",
	}
	scriptPayload, _ := json.Marshal(map[string]any{
		"productContext": prodCtx, "language": "zh", "targetPace": playbook.DefaultPace("zh"),
		"reference":     map[string]any{"title": ref.Title, "breakdown": bd, "transcript": truncateText(ref.Transcript, 3000)},
		"structureType": promptOpts.StructureType, "hookCategory": promptOpts.HookCategory,
		"antiPatterns": antiPatterns, "citations": citations, "extraNote": promptOpts.ExtraNote,
	})
	rawScript, err := s.AI.CompleteDeclaredUtilityLimited(ctx, dest, playbook.BuildScriptInstructions(rules, promptOpts),
		string(scriptPayload)+"\n\n严格输出 JSON 对象，不要 Markdown 围栏。", 6500)
	if err != nil {
		tr.addStep("套用商品事实生成迁移草稿", "failed", err.Error(), time.Since(t2))
		tr.finish("failed", "迁移脚本生成失败", nil, err.Error())
		return nil, err
	}
	script, err := playbook.ReadShotScript(rawScript)
	if err != nil {
		tr.addStep("套用商品事实生成迁移草稿", "failed", err.Error(), time.Since(t2))
		tr.finish("failed", "迁移脚本 JSON 校验失败", nil, err.Error())
		return nil, err
	}
	if script.Title == "" {
		script.Title = prod.Name + " · 跨类目迁移草稿"
	}
	audit := playbook.AuditScript(script, factMap, rules)
	repairRounds := 0
	for !audit.Passed && repairRounds < 2 {
		repairRounds++
		rStart := time.Now()
		repPayload, _ := json.Marshal(map[string]any{
			"productContext": prodCtx, "script": script, "issues": audit.Issues,
			"blockers": audit.Blockers, "budgetRows": audit.Rows, "info": audit.Info,
		})
		fixedRaw, err := s.AI.CompleteDeclaredUtilityLimited(ctx, dest, playbook.BuildRepairInstructions(rules),
			string(repPayload)+"\n\n严格输出修复后的 JSON 对象，不要 Markdown 围栏。", 6500)
		if err != nil {
			tr.addStep(fmt.Sprintf("迁移草稿自修第 %d 轮", repairRounds), "warn", err.Error(), time.Since(rStart))
			break
		}
		if repaired, err := playbook.ReadShotScript(fixedRaw); err == nil {
			script = repaired
			audit = playbook.AuditScript(script, factMap, rules)
			tr.addStep(fmt.Sprintf("迁移草稿自修第 %d 轮", repairRounds), statusOf(audit.Passed),
				fmt.Sprintf("剩余底线问题 %d 项", len(audit.Blockers)), time.Since(rStart))
		}
	}
	code, _ := s.Store.NextPlaybookScriptCode(productID, "")
	sb, _ := json.Marshal(script)
	citJSON, _ := json.Marshal(citations)
	refPtr := ref.ID
	status := "draft"
	if audit.Passed {
		status = "ready"
	}
	row := store.PlaybookScriptRow{
		ID: newUUID(), ProductID: productID, ReferenceID: &refPtr,
		Code: code, VariantType: "original", Title: script.Title,
		Language: script.Language, TargetPace: script.TargetPace, ScriptJSON: string(sb),
		Status: status, SaveState: "draft", CitationsJSON: string(citJSON),
		FactRevAtWrite: prod.FactRevision, CreatedAt: store.NowISO(), UpdatedAt: store.NowISO(),
	}
	if err := s.Store.InsertPlaybookScript(row); err != nil {
		tr.finish("failed", "保存迁移草稿失败", nil, err.Error())
		return nil, err
	}
	dto := s.buildScriptDTO(row)
	tr.addStep("套用商品事实生成迁移草稿", statusOf(audit.Passed),
		fmt.Sprintf("脚本 %s 已推入收件箱，自修 %d 轮", code, repairRounds), time.Since(t2))
	run := tr.finish("done", fmt.Sprintf("跨类目迁移完成：拆片 → %d 条语料 → 脚本 %s 草稿", len(createdCorpus), code), map[string]any{
		"referenceId": ref.ID, "scriptId": dto.ID, "corpusCreated": len(createdCorpus), "repairRounds": repairRounds,
	}, "")
	return map[string]any{
		"run": run, "reference": refRowToDTO(ref), "breakdown": bd,
		"corpusCreated": len(createdCorpus), "corpusItems": createdCorpus,
		"script": dto, "repairRounds": repairRounds, "exportPath": exportPath,
	}, nil
}

func renderBreakdownMarkdown(title string, bd playbook.ReferenceBreakdown) string {
	var b strings.Builder
	fmt.Fprintf(&b, "# 5 层骨相拆片：%s\n\n", title)
	if bd.Summary != "" {
		fmt.Fprintf(&b, "> %s\n\n", bd.Summary)
	}
	b.WriteString("## 1. 开头钩子解剖\n\n")
	fmt.Fprintf(&b, "- 钩子类别：%s\n- 第一帧画面：%s\n- 开场口播：%s\n- 屏幕花字：%s\n- 停滑原因：%s\n- 兑现时间：%.1fs\n\n",
		bd.HookAnatomy.HookCategory, bd.HookAnatomy.FirstFrameVisual, bd.HookAnatomy.OpeningCopy,
		bd.HookAnatomy.OverlayText, bd.HookAnatomy.StopScrollWhy, bd.HookAnatomy.PayoffTimeSec)
	b.WriteString("## 2. 结构节拍\n\n")
	fmt.Fprintf(&b, "- 结构类型：%s\n- 总时长：%.1fs\n- 平均镜长：%.1fs\n\n", bd.StructureBeats.StructureType, bd.StructureBeats.TotalSec, bd.StructureBeats.AvgShotSec)
	for i, beat := range bd.StructureBeats.Beats {
		fmt.Fprintf(&b, "%d. [%s] %s｜镜头数 %d｜画面：%s｜口播任务：%s\n", i+1, beat.Stage, beat.TimeHint, beat.ShotCount, beat.VisualMove, beat.CopyFunction)
	}
	b.WriteString("\n## 3. 画面证明引擎\n\n")
	fmt.Fprintf(&b, "- 证明类型：%s\n- 关键证明动作：%s\n- 可复刻性：%s\n\n", bd.ProofEngine.ProofType, bd.ProofEngine.KeyProofAction, bd.ProofEngine.Reproducibility)
	b.WriteString("## 4. 口播与留存\n\n")
	b.WriteString("- 人话特征：" + strings.Join(bd.CopyAndRetention.ToneFeatures, "；") + "\n")
	b.WriteString("- 中段转折：" + strings.Join(bd.CopyAndRetention.RetentionHooks, "；") + "\n")
	b.WriteString("- 评论痛点：" + strings.Join(bd.CopyAndRetention.CommentPainPoints, "；") + "\n\n")
	b.WriteString("## 5. 逐段迁移映射表\n\n")
	b.WriteString("| 原片动作 | 我方画面 | 事实键 | 我方口播意图 |\n|---|---|---|---|\n")
	for _, seg := range bd.Migration.SegmentMapping {
		fmt.Fprintf(&b, "| %s | %s | %s | %s |\n", seg.OrigMove, seg.OurVisual, strings.Join(seg.OurFactKeys, "、"), seg.OurCopyIntent)
	}
	return b.String()
}

func (s *Server) handleAgentRunCrossMigrate(ctx context.Context, w http.ResponseWriter, args []json.RawMessage) {
	refID := strings.TrimSpace(argString(args, 0))
	opts := argObject(args, 1)
	if refID == "" {
		obj := argObject(args, 0)
		refID = strings.TrimSpace(strField(obj, "referenceId"))
		if refID == "" {
			refID = strings.TrimSpace(strField(obj, "refId"))
		}
		if len(args) == 1 {
			opts = obj
		}
	}
	if refID == "" {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "缺少跨类目参考片 ID。")
		return
	}
	if !s.directorRecipientAllowed(w, strField(opts, "destination")) {
		return
	}
	ref, err := s.Store.GetPlaybookReference(refID)
	if errors.Is(err, sql.ErrNoRows) || ref.DeletedAt != nil {
		s.writeErr(w, "ERR_NOT_FOUND", "跨类目参考片不存在。")
		return
	}
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	productID := strings.TrimSpace(strField(opts, "productId"))
	if productID == "" && ref.ProductID != nil {
		productID = *ref.ProductID
	}
	if productID == "" {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "跨类目迁移需要指定商品档案。")
		return
	}
	res, err := s.runCrossMigrate(ctx, refID, productID, strField(opts, "destination"))
	if err != nil {
		s.writeErr(w, "ERR_AI", err.Error())
		return
	}
	writeOK(w, res)
}
