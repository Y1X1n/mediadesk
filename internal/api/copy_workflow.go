package api

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"time"

	"mediadesk-go/internal/ai"
	"mediadesk-go/internal/store"
)

// ---------- copy workflow facade (ShortVideoCopyPage contract) ----------

var copyStepWhitelist = map[string]bool{
	"input": true, "rewrite": true, "compliance": true, "score": true, "final": true,
}

type copyStateRecord struct {
	Compliance any `json:"compliance"`
	ViralScore any `json:"viralScore"`
}

func (s *Server) copyStateKey(projectID string) string { return "copy.state." + projectID }

func (s *Server) loadCopyState(projectID string) (projectRow, copyStateRecord, error) {
	project, err := s.getProject(projectID)
	if err != nil {
		return projectRow{}, copyStateRecord{}, fmt.Errorf("项目不存在。")
	}
	var record copyStateRecord
	_, _ = s.Store.GetSetting(s.copyStateKey(projectID), &record)
	return project, record, nil
}

func copyStepOf(project projectRow) string {
	if copyStepWhitelist[project.copyStep] {
		return project.copyStep
	}
	return "input"
}

func (s *Server) copyStateResponse(project projectRow, record copyStateRecord) map[string]any {
	return map[string]any{
		"projectId":  project.ID,
		"step":       copyStepOf(project),
		"compliance": record.Compliance,
		"viralScore": record.ViralScore,
	}
}

func (s *Server) saveCopyRecord(projectID string, record copyStateRecord) {
	_ = s.Store.SetSetting(s.copyStateKey(projectID), record)
}

func copyProjectIDArg(args []json.RawMessage) string {
	if v := argString(args, 0); v != "" {
		return v
	}
	obj := argObject(args, 0)
	if v := strField(obj, "projectId"); v != "" {
		return v
	}
	return strField(obj, "id")
}

func (s *Server) handleCopyState(w http.ResponseWriter, args []json.RawMessage) {
	projectID := copyProjectIDArg(args)
	project, record, err := s.loadCopyState(projectID)
	if err != nil {
		s.writeErr(w, "ERR_NOT_FOUND", err.Error())
		return
	}
	writeOK(w, s.copyStateResponse(project, record))
}

func (s *Server) handleCopySetStep(w http.ResponseWriter, args []json.RawMessage) {
	projectID := copyProjectIDArg(args)
	step := ""
	if len(args) > 1 {
		step = argString(args, 1)
	}
	if step == "" {
		step = strField(argObject(args, 0), "step")
	}
	project, record, err := s.loadCopyState(projectID)
	if err != nil {
		s.writeErr(w, "ERR_NOT_FOUND", err.Error())
		return
	}
	if !copyStepWhitelist[step] {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "未知步骤："+step)
		return
	}
	if _, err := s.Store.DB.Exec(
		`UPDATE projects SET copy_step = ?, updated_at = ? WHERE id = ?`,
		step, store.NowISO(), projectID); err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	project.copyStep = step
	writeOK(w, s.copyStateResponse(project, record))
}

func (s *Server) handleCopyScan(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	projectID := copyProjectIDArg(args)
	if _, err := s.getProject(projectID); err != nil {
		s.writeErr(w, "ERR_NOT_FOUND", "项目不存在。")
		return
	}
	text := strField(obj, "text")
	if text == "" {
		text = argString(args, 1)
	}
	useAI := obj["useAi"] == true
	hits := ai.ScanComplianceHits(text)
	aiUsed := false
	if useAI && s.AI != nil && len(hits) > 0 {
		keep, ok := s.filterComplianceHitsAI(text, hits)
		if ok {
			hits = keep
			aiUsed = true
		}
	}
	record, _ := func() (copyStateRecord, struct{}) {
		_, rec, _ := s.loadCopyState(projectID)
		return rec, struct{}{}
	}()
	record.Compliance = map[string]any{"hits": hits, "aiUsed": aiUsed}
	s.saveCopyRecord(projectID, record)
	writeOK(w, map[string]any{"hits": hits, "content": text, "aiUsed": aiUsed})
}

func (s *Server) filterComplianceHitsAI(text string, hits []ai.ComplianceHit) ([]ai.ComplianceHit, bool) {
	type hitBrief struct {
		ID     string `json:"id"`
		Text   string `json:"matchedText"`
		Reason string `json:"reason"`
	}
	briefs := []hitBrief{}
	for _, h := range hits {
		briefs = append(briefs, hitBrief{ID: h.ID, Text: h.MatchedText, Reason: h.Reason})
	}
	briefsJSON, _ := json.Marshal(briefs)
	prompt := "下面是一篇短视频稿件与本地词库 命中的风险词列表（id + 命中文本）。请逐条判断该命中在当前语境里是否构成绝对化/虚假承诺风险（如明确宣称疗效、收益保证、唯一第一等才算违规；描述事实、引用他人观点、否定式表达不算）。只输出 JSON：{\"keepIds\":[\"c0\"]}，keepIds 只放仍构成风险的命中 id。\n\n稿件：\n" + truncateRunes(text, 6000) + "\n\n命中列表：\n" + string(briefsJSON)
	ctx, cancel := context.WithTimeout(context.Background(), 90*time.Second)
	defer cancel()
	generated, _, err := s.AI.CompleteJSON(ctx, "chat", "你是短视频合规复核员。严格按要求输出 JSON。", prompt, 2000)
	if err != nil {
		return hits, false
	}
	keepSet := map[string]bool{}
	for _, raw := range anySlice(generated["keepIds"]) {
		if id, ok := raw.(string); ok {
			keepSet[id] = true
		}
	}
	filtered := []ai.ComplianceHit{}
	for _, h := range hits {
		if keepSet[h.ID] {
			filtered = append(filtered, h)
		}
	}
	return filtered, true
}

func (s *Server) handleCopyApplyFixes(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	projectID := copyProjectIDArg(args)
	project, err := s.getProject(projectID)
	if err != nil {
		s.writeErr(w, "ERR_NOT_FOUND", "项目不存在。")
		return
	}
	content := strField(obj, "content")
	fixIDSet := map[string]bool{}
	for _, raw := range anySlice(obj["fixIds"]) {
		if id, ok := raw.(string); ok {
			fixIDSet[id] = true
		}
	}
	hits := ai.ScanComplianceHits(content)
	targets := []ai.ComplianceHit{}
	for _, h := range hits {
		if len(fixIDSet) == 0 || fixIDSet[h.ID] {
			targets = append(targets, h)
		}
	}
	runes := []rune(content)
	// Apply from the end so earlier indices stay valid.
	for i := len(targets) - 1; i >= 0; i-- {
		h := targets[i]
		if h.SafeReplacement == "" {
			continue
		}
		repl := []rune(h.SafeReplacement)
		next := make([]rune, 0, len(runes)+len(repl))
		next = append(next, runes[:h.Start]...)
		next = append(next, repl...)
		next = append(next, runes[h.End:]...)
		runes = next
	}
	fixed := string(runes)
	current, _, _ := s.readScriptContent(project.FolderRelPath)
	backupRelPath := ""
	if version, verr := s.writeVersionFile(project.FolderRelPath, "human", "合规修复前备份", current); verr == nil {
		if rel, ok := version["relPath"].(string); ok {
			backupRelPath = rel
		}
	}
	if _, err := s.saveScriptInternal(projectID, fixed, "human", "合规修复", true, nil); err != nil {
		s.writeErr(w, "ERR_IO", err.Error())
		return
	}
	writeOK(w, map[string]any{
		"content": fixed, "applied": len(targets), "backupRelPath": backupRelPath,
	})
}

func viralGradeLabel(score int) string {
	switch {
	case score >= 80:
		return "高爆款潜质"
	case score >= 65:
		return "潜力爆款"
	case score >= 45:
		return "可发布"
	default:
		return "待打磨"
	}
}

// scoreCopyText runs the viral scoring prompt and normalizes the result
// into the ViralScoreDto shape with all five dimensions present.
func (s *Server) scoreCopyText(ctx context.Context, text string) (map[string]any, error) {
	prompt := "请为下面的短视频口播稿做爆款潜力评分。只输出 JSON，结构：{\"dimensions\":{\"hookPower\":{\"score\":0,\"comment\":\"\"},\"infoDensity\":{\"score\":0,\"comment\":\"\"},\"emotionArc\":{\"score\":0,\"comment\":\"\"},\"oralFluency\":{\"score\":0,\"comment\":\"\"},\"conversionCta\":{\"score\":0,\"comment\":\"\"}},\"actionableFixes\":[{\"dimension\":\"\",\"issue\":\"\",\"suggestion\":\"\"}]}。五项维度各 0-20 分：开头钩子、信息密度、情绪弧线、口语流畅度、结尾转化。totalScore = 五项之和（满分 100）。actionableFixes 给 3-5 条最具体的修改建议。\n\n稿件：\n" + truncateRunes(text, 8000)
	generated, _, err := s.AI.CompleteJSON(ctx, "chat", "你是短视频爆款评审。严格按要求输出 JSON，分数必须是整数。", prompt, 3000)
	if err != nil {
		return nil, err
	}
	dimsRaw := recordOf(generated["dimensions"])
	dims := map[string]any{}
	total := 0
	for _, key := range []string{"hookPower", "infoDensity", "emotionArc", "oralFluency", "conversionCta"} {
		dim := recordOf(dimsRaw[key])
		score := 0
		if v, ok := dim["score"].(float64); ok {
			score = int(v)
		}
		if score < 0 {
			score = 0
		}
		if score > 20 {
			score = 20
		}
		total += score
		dims[key] = map[string]any{"score": score, "comment": textOf(dim["comment"])}
	}
	fixes := []any{}
	for _, raw := range anySlice(generated["actionableFixes"]) {
		item := recordOf(raw)
		fixes = append(fixes, map[string]any{
			"dimension": textOf(item["dimension"]), "issue": textOf(item["issue"]), "suggestion": textOf(item["suggestion"]),
		})
	}
	chars := len([]rune(text))
	estimatedSec := chars / 5
	if estimatedSec < 1 {
		estimatedSec = 1
	}
	return map[string]any{
		"totalScore": total, "gradeLabel": viralGradeLabel(total), "estimatedSec": estimatedSec,
		"dimensions": dims, "actionableFixes": fixes,
	}, nil
}

func (s *Server) handleCopyScore(w http.ResponseWriter, args []json.RawMessage) {
	if !s.aiOrErr(w) {
		return
	}
	projectID := copyProjectIDArg(args)
	project, record, err := s.loadCopyState(projectID)
	if err != nil {
		s.writeErr(w, "ERR_NOT_FOUND", err.Error())
		return
	}
	text, _, _ := s.readScriptContent(project.FolderRelPath)
	if strings.TrimSpace(text) == "" {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "当前主稿为空，无法评分。")
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 180*time.Second)
	defer cancel()
	score, err := s.scoreCopyText(ctx, text)
	if err != nil {
		s.writeErr(w, "ERR_PROVIDER_REQUEST", s.sanitizeSecrets(err.Error()))
		return
	}
	record.ViralScore = score
	s.saveCopyRecord(projectID, record)
	writeOK(w, score)
}

func (s *Server) handleCopyOptimize(w http.ResponseWriter, args []json.RawMessage) {
	if !s.aiOrErr(w) {
		return
	}
	projectID := copyProjectIDArg(args)
	project, record, err := s.loadCopyState(projectID)
	if err != nil {
		s.writeErr(w, "ERR_NOT_FOUND", err.Error())
		return
	}
	text, _, _ := s.readScriptContent(project.FolderRelPath)
	if strings.TrimSpace(text) == "" {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "当前主稿为空，无法优化。")
		return
	}
	fixesNote := ""
	if record.ViralScore != nil {
		if scoreMap, ok := record.ViralScore.(map[string]any); ok {
			if fixes, ok := scoreMap["actionableFixes"].([]any); ok && len(fixes) > 0 {
				parts := []string{}
				for _, raw := range fixes {
					item := recordOf(raw)
					parts = append(parts, fmt.Sprintf("- %s：%s → %s", textOf(item["dimension"]), textOf(item["issue"]), textOf(item["suggestion"])))
				}
				fixesNote = "\n上次评分的修改建议（务必落实）：\n" + strings.Join(parts, "\n")
			}
		}
	}
	prompt := "请把下面的短视频口播稿优化成爆款潜质版本：强化前三秒钩子、提高信息密度、优化口语节奏、结尾给出明确行动指令。保留事实与产品信息，不得新增稿件里没有的数据与功效承诺，不得使用绝对化用语。只输出优化后的完整口播文本，不要标题、不要解释、不要 Markdown。" + fixesNote + "\n\n原稿：\n" + truncateRunes(text, 8000)
	ctx, cancel := context.WithTimeout(context.Background(), 240*time.Second)
	defer cancel()
	optimized, _, err := s.AI.CompleteText(ctx, "chat", "你是资深短视频编导。只输出优化后的口播全文。", prompt, 6000)
	if err != nil {
		s.writeErr(w, "ERR_PROVIDER_REQUEST", s.sanitizeSecrets(err.Error()))
		return
	}
	optimized = strings.TrimSpace(strings.TrimPrefix(strings.TrimSpace(optimized), "```"))
	if optimized == "" {
		s.writeErr(w, "ERR_PROVIDER_REQUEST", "AI 返回的优化稿为空。")
		return
	}
	result, err := s.saveScriptInternal(projectID, optimized, "ai", "爆款优化", true, nil)
	if err != nil {
		s.writeErr(w, "ERR_IO", err.Error())
		return
	}
	versionLabel := "爆款优化"
	if version, ok := result["version"].(map[string]any); ok {
		if label, ok := version["label"].(string); ok && label != "" {
			versionLabel = label
		}
	}
	var scoreAny any = record.ViralScore
	if scored, serr := s.scoreCopyText(ctx, optimized); serr == nil {
		scoreAny = scored
		record.ViralScore = scored
		s.saveCopyRecord(projectID, record)
	}
	writeOK(w, map[string]any{
		"text": optimized, "score": scoreAny,
		"version": map[string]any{"label": versionLabel},
	})
}
