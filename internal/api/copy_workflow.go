package api

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"time"

	"mediadesk-go/internal/ai"
	"mediadesk-go/internal/store"
)

// ---------- Writing review and improvement tools ----------

var copyStepWhitelist = map[string]bool{
	"input": true, "rewrite": true, "compliance": true, "score": true, "final": true,
}

var errCopyChanged = errors.New("主稿已在别处更新，请重新读取后再操作。")

func copyDigest(text string) string { return fmt.Sprintf("%x", sha256.Sum256([]byte(text))) }

type copyStateRecord struct {
	SourceHash string `json:"sourceHash"`
	Step       string `json:"step"`
	Compliance any    `json:"compliance"`
	ViralScore any    `json:"viralScore"`
}

func (s *Server) copyStateKey(projectID string) string { return "copy.state." + projectID }

func (s *Server) loadCopyState(projectID string) (projectRow, copyStateRecord, error) {
	project, err := s.getProject(projectID)
	if err != nil {
		return projectRow{}, copyStateRecord{}, fmt.Errorf("项目不存在。")
	}
	var record copyStateRecord
	_, _ = s.Store.GetSetting(s.copyStateKey(projectID), &record)
	text, _, err := s.readScriptContent(project.FolderRelPath)
	if err != nil {
		return projectRow{}, copyStateRecord{}, err
	}
	if hash := copyDigest(text); record.SourceHash != hash {
		record = copyStateRecord{SourceHash: hash}
	}
	// A prior version's final step is not approval of a changed manuscript.
	if record.Step != project.copyStep {
		project.copyStep = "input"
	}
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

// Merge only the completed field under a short lock. Model calls and prompt
// construction never hold it; late responses cannot replace newer analysis.
func (s *Server) updateCopyRecord(projectID, source string, update func(*copyStateRecord), revision ...string) error {
	s.scriptMu.Lock()
	defer s.scriptMu.Unlock()
	project, rec, err := s.loadCopyState(projectID)
	if err != nil {
		return err
	}
	if rec.SourceHash != copyDigest(source) {
		return errCopyChanged
	}
	if len(revision) > 0 && revision[0] != "" {
		current, loadErr := s.masterScriptLocked(projectID, project.FolderRelPath)
		if loadErr != nil || current.Revision != revision[0] {
			return errCopyChanged
		}
	}
	update(&rec)
	return s.Store.SetSetting(s.copyStateKey(projectID), rec)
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
	s.scriptMu.Lock()
	defer s.scriptMu.Unlock()
	project, record, err := s.loadCopyState(projectID)
	if err != nil {
		s.writeErr(w, "ERR_NOT_FOUND", err.Error())
		return
	}
	if len(args) > 2 && copyDigest(argString(args, 2)) != record.SourceHash {
		s.writeErr(w, "ERR_CONFLICT", errCopyChanged.Error())
		return
	}
	if rev := argString(args, 3); rev != "" {
		current, loadErr := s.masterScriptLocked(projectID, project.FolderRelPath)
		if loadErr != nil || current.Revision != rev {
			s.writeErr(w, "ERR_CONFLICT", errCopyChanged.Error())
			return
		}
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
	record.Step = step
	if err := s.Store.SetSetting(s.copyStateKey(projectID), record); err != nil {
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
	if useAI && s.AI != nil && len(hits) > 0 && len([]rune(text)) <= 6000 {
		keep, ok := s.filterComplianceHitsAI(text, hits)
		if ok {
			hits = keep
			aiUsed = true
		}
	}
	// Draft scans are useful previews but cannot certify a different disk file.
	if err := s.updateCopyRecord(projectID, text, func(rec *copyStateRecord) {
		rec.Compliance = map[string]any{"hits": hits, "aiUsed": aiUsed}
	}, strField(obj, "expectedRevision")); err != nil && !errors.Is(err, errCopyChanged) {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	writeOK(w, map[string]any{"hits": hits, "content": text, "aiUsed": aiUsed})
}

func (s *Server) filterComplianceHitsAI(text string, hits []ai.ComplianceHit) ([]ai.ComplianceHit, bool) {
	type hitBrief struct {
		ID     string `json:"id"`
		Text   string `json:"matchedText"`
		Reason string `json:"reason"`
	}
	briefs := []hitBrief{}
	known := map[string]bool{}
	for _, h := range hits {
		known[h.ID] = true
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
	ids, ok := generated["keepIds"].([]any)
	if !ok {
		return hits, false
	}
	keepSet := map[string]bool{}
	for _, raw := range ids {
		id, ok := raw.(string)
		if !ok || !known[id] {
			return hits, false
		}
		keepSet[id] = true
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
	_, err := s.getProject(projectID)
	if err != nil {
		s.writeErr(w, "ERR_NOT_FOUND", "项目不存在。")
		return
	}
	content := strField(obj, "content")
	fixIDSet := map[string]bool{}
	ids, ok := obj["fixIds"].([]any)
	if !ok && obj["fixIds"] != nil {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "请选择有效的修复项。")
		return
	}
	for _, raw := range ids {
		id, ok := raw.(string)
		if !ok || id == "" {
			s.writeErr(w, "ERR_INVALID_ARGUMENT", "请选择有效的修复项。")
			return
		}
		fixIDSet[id] = true
	}
	hits := ai.ScanComplianceHits(content)
	targets := []ai.ComplianceHit{}
	for _, h := range hits {
		if !h.ManualOnly && (len(fixIDSet) == 0 || fixIDSet[h.ID]) {
			targets = append(targets, h)
		}
	}
	runes := []rune(content)
	// Apply from the end so earlier indices stay valid.
	for i := len(targets) - 1; i >= 0; i-- {
		h := targets[i]
		// A removed call-to-action can leave doubled punctuation ("，。").
		// Only touch an adjoining separator, never unrelated manuscript text.
		if h.SafeReplacement == "" && (h.End == len(runes) || strings.ContainsRune("，,。；;！？?!", runes[h.End])) {
			if h.Start > 0 && strings.ContainsRune("，,、；;：:", runes[h.Start-1]) {
				h.Start--
			} else if h.End < len(runes) && (h.Start == 0 || strings.ContainsRune("。！？?!\n", runes[h.Start-1])) {
				h.End++
			}
		}
		repl := []rune(h.SafeReplacement)
		next := make([]rune, 0, len(runes)+len(repl))
		next = append(next, runes[:h.Start]...)
		next = append(next, repl...)
		next = append(next, runes[h.End:]...)
		runes = next
	}
	fixed := string(runes)
	if len(targets) == 0 || len(targets) < len(fixIDSet) || fixed == content || strings.TrimSpace(fixed) == "" {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "没有可直接应用的修改，或修复后为空，请手动调整文案。")
		return
	}
	result, err := s.saveScriptInternal(projectID, fixed, "human", "合规修复", true, nil,
		copyWriteGuard{source: content, backup: true, revision: strField(obj, "expectedRevision")})
	if errors.Is(err, errCopyChanged) {
		s.writeErr(w, "ERR_CONFLICT", err.Error())
		return
	}
	if err != nil {
		s.writeErr(w, "ERR_IO", err.Error())
		return
	}
	writeOK(w, map[string]any{
		"content": fixed, "applied": len(targets), "saved": true, "backupRelPath": result["backupRelPath"], "revision": result["revision"],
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
		v, ok := dim["score"].(float64)
		if !ok || v < 0 || v > 20 || v != float64(int(v)) {
			return nil, fmt.Errorf("模型未返回完整的五维评分，请重试。")
		}
		score := int(v)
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
	master, err := s.readMasterScript(projectID, project.FolderRelPath)
	text := master.Text
	if expected := argString(args, 2); err != nil || (expected != "" && expected != master.Revision) || record.SourceHash != copyDigest(text) || (len(args) > 1 && argString(args, 1) != text) {
		s.writeErr(w, "ERR_CONFLICT", errCopyChanged.Error())
		return
	}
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
	if err := s.updateCopyRecord(projectID, text, func(rec *copyStateRecord) { rec.ViralScore = score }, master.Revision); err != nil {
		s.writeErr(w, "ERR_CONFLICT", err.Error())
		return
	}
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
	master, err := s.readMasterScript(projectID, project.FolderRelPath)
	text := master.Text
	revision := argString(args, 2)
	if err != nil || (revision != "" && revision != master.Revision) || record.SourceHash != copyDigest(text) || (len(args) > 1 && argString(args, 1) != text) {
		s.writeErr(w, "ERR_CONFLICT", errCopyChanged.Error())
		return
	}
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
	// Do not keep the original manuscript's grade if re-scoring fails.
	var scoreAny any
	if scored, serr := s.scoreCopyText(ctx, optimized); serr == nil {
		scoreAny = scored
	}
	result, err := s.saveScriptInternal(projectID, optimized, "ai", "爆款优化", true, nil, copyWriteGuard{source: text, revision: master.Revision, backup: true, backupLabel: "优化前的主稿"})
	if errors.Is(err, errCopyChanged) {
		s.writeErr(w, "ERR_CONFLICT", err.Error())
		return
	}
	if err != nil {
		s.writeErr(w, "ERR_IO", err.Error())
		return
	}
	if err := s.updateCopyRecord(projectID, optimized, func(rec *copyStateRecord) { rec.ViralScore = scoreAny }, strField(result, "revision")); err != nil {
		s.writeErr(w, "ERR_CONFLICT", err.Error())
		return
	}
	writeOK(w, map[string]any{
		"text": optimized, "score": scoreAny,
		"version": result["version"], "revision": result["revision"],
	})
}
