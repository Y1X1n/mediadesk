package api

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"

	"mediadesk-go/internal/store"
)

// ---------- breakdown facade (frontend VideoBreakdownPage contract) ----------
// The stored AI deep-breakdown JSON uses the compact Go shape
// {summary, structure[], insights, risks, reusePlan}; these handlers adapt
// it to the DeepBreakdownReportDto shape the page renders.

func breakdownSentences(text string) []string {
	parts := []string{}
	current := strings.Builder{}
	for _, r := range text {
		current.WriteRune(r)
		if r == '。' || r == '！' || r == '？' || r == '!' || r == '?' || r == '\n' {
			s := strings.TrimSpace(current.String())
			if s != "" {
				parts = append(parts, s)
			}
			current.Reset()
		}
	}
	if s := strings.TrimSpace(current.String()); s != "" {
		parts = append(parts, s)
	}
	return parts
}

func splitTranscriptChunks(text string, count int) []string {
	if count <= 0 {
		return nil
	}
	sentences := breakdownSentences(text)
	chunks := make([]string, count)
	if len(sentences) == 0 {
		trimmed := strings.TrimSpace(text)
		if trimmed == "" {
			return chunks
		}
		runes := []rune(trimmed)
		per := (len(runes) + count - 1) / count
		for i := 0; i < count; i++ {
			start := i * per
			if start >= len(runes) {
				break
			}
			end := start + per
			if end > len(runes) {
				end = len(runes)
			}
			chunks[i] = string(runes[start:end])
		}
		return chunks
	}
	per := (len(sentences) + count - 1) / count
	for i := 0; i < count; i++ {
		start := i * per
		if start >= len(sentences) {
			break
		}
		end := start + per
		if end > len(sentences) {
			end = len(sentences)
		}
		chunks[i] = strings.Join(sentences[start:end], "")
	}
	return chunks
}

func mmss(totalSeconds int) string {
	if totalSeconds < 0 {
		totalSeconds = 0
	}
	return fmt.Sprintf("%d:%02d", totalSeconds/60, totalSeconds%60)
}

func adaptDeepReport(ref Reference, raw map[string]any) map[string]any {
	structure, _ := raw["structure"].([]any)
	summary := textOf(raw["summary"])
	insights := stringSliceAny(raw["insights"])
	risks := stringSliceAny(raw["risks"])
	reusePlan := stringSliceAny(raw["reusePlan"])
	content := ref.ContentText
	chunks := splitTranscriptChunks(content, len(structure))
	sentences := breakdownSentences(content)

	totalChars := utf8.RuneCountInString(content)
	durationSec := totalChars / 5
	if durationSec < 5 {
		durationSec = 5
	}
	sentenceCount := len(sentences)
	if sentenceCount == 0 && totalChars > 0 {
		sentenceCount = 1
	}
	avgChars := 0.0
	if sentenceCount > 0 {
		avgChars = float64(totalChars) / float64(sentenceCount)
	}
	speechRate := float64(totalChars) / float64(durationSec)
	durationLabel := mmss(durationSec)
	if durationSec >= 60 {
		durationLabel = fmt.Sprintf("约%d分%d秒", durationSec/60, durationSec%60)
	} else {
		durationLabel = fmt.Sprintf("约%d秒", durationSec)
	}

	equal := make([]int, len(structure))
	for i := range equal {
		equal[i] = 100 / maxInt(len(structure), 1)
	}
	// normalizePct expects values summing near 100; equal weights are fine.
	pcts := normalizePct(equal)
	stageColors := []string{"#e8590c", "#1971c2", "#2f9e44", "#7048e8", "#1098ad", "#f08c00", "#e64980", "#495057"}
	stages := []any{}
	segments := []any{}
	cumulative := 0
	labels := []string{}
	for i, itemRaw := range structure {
		item, _ := itemRaw.(map[string]any)
		label := textOf(item["label"])
		if label == "" {
			label = fmt.Sprintf("段落 %d", i+1)
		}
		labels = append(labels, label)
		purpose := textOf(item["summary"])
		technique := textOf(item["technique"])
		roleTag := "body"
		if i == 0 {
			roleTag = "hook"
		} else if i == len(structure)-1 {
			roleTag = "cta"
		}
		pct := 0
		if i < len(pcts) {
			pct = pcts[i]
		}
		spanSec := int(float64(durationSec) * float64(pct) / 100.0)
		secRange := fmt.Sprintf("%s-%s", mmss(cumulative), mmss(cumulative+spanSec))
		cumulative += spanSec
		transcript := ""
		if i < len(chunks) {
			transcript = chunks[i]
		}
		stages = append(stages, map[string]any{
			"id": fmt.Sprintf("stage-%d", i+1), "rangeLabel": secRange, "pct": pct,
			"name": label, "kind": roleTag, "roleTag": roleTag,
			"color": stageColors[i%len(stageColors)], "purpose": purpose,
			"transcriptSegment":    transcript,
			"timeMarks":            []any{map[string]any{"time": mmss(cumulative - spanSec), "note": purpose}},
			"reusableStructureTip": technique,
		})
		segments = append(segments, map[string]any{
			"no": fmt.Sprintf("%02d", i+1), "name": label, "timeRange": secRange,
			"charCount": utf8.RuneCountInString(transcript), "directorCue": technique,
			"spokenText": transcript,
		})
	}

	firstSentence := ""
	if len(sentences) > 0 {
		firstSentence = sentences[0]
	}
	hookType, hookAnalysis := "", ""
	if len(structure) > 0 {
		first, _ := structure[0].(map[string]any)
		hookType = textOf(first["technique"])
		hookAnalysis = textOf(first["summary"])
	}
	transitionItems := []any{}
	for i := 1; i < len(structure); i++ {
		item, _ := structure[i].(map[string]any)
		prevLabel := labels[i-1]
		sentence := textOf(item["technique"])
		if sentence == "" && i < len(chunks) {
			sentence = firstSentenceOf(chunks[i])
		}
		transitionItems = append(transitionItems, map[string]any{
			"fromTo":     prevLabel + " → " + labels[i],
			"sentence":   sentence,
			"whyItWorks": textOf(item["summary"]),
		})
	}
	goldenQuotes := []string{}
	for _, c := range chunks {
		if len(goldenQuotes) >= 3 {
			break
		}
		if s := firstSentenceOf(c); s != "" {
			goldenQuotes = append(goldenQuotes, truncateRunes(s, 60))
		}
	}
	numbers := []string{}
	seenNum := map[string]bool{}
	for _, m := range regexp.MustCompile(`[\d.,]+\s*(?:万|亿|%|元)?`).FindAllString(content, -1) {
		cleaned := strings.TrimSpace(m)
		if cleaned != "" && !seenNum[cleaned] {
			seenNum[cleaned] = true
			numbers = append(numbers, cleaned)
			if len(numbers) >= 8 {
				break
			}
		}
	}
	mainMetaphor := ""
	if len(insights) > 0 {
		mainMetaphor = insights[0]
	}
	templateSteps := []any{}
	cumulative = 0
	for i, itemRaw := range structure {
		item, _ := itemRaw.(map[string]any)
		pct := 0
		if i < len(pcts) {
			pct = pcts[i]
		}
		spanSec := int(float64(durationSec) * float64(pct) / 100.0)
		secRange := fmt.Sprintf("%s-%s", mmss(cumulative), mmss(cumulative+spanSec))
		cumulative += spanSec
		pattern := textOf(item["technique"])
		if pattern == "" {
			pattern = textOf(item["summary"])
		}
		templateSteps = append(templateSteps, map[string]any{
			"stepName": labels[i], "secRange": secRange,
			"patternWithSlots": pattern, "functionNote": textOf(item["summary"]),
		})
	}
	sourceLabel := "口播逐字稿"
	switch ref.Source {
	case "manual":
		sourceLabel = "手动粘贴的逐字稿"
	case "douyin":
		sourceLabel = "抖音作品文案与字幕"
	case "xiaohongshu":
		sourceLabel = "小红书笔记正文"
	case "youtube":
		sourceLabel = "YouTube 字幕/简介"
	case "url_fetch":
		sourceLabel = "网页抓取正文"
	}
	risksCapped := risks
	if len(risksCapped) > 6 {
		risksCapped = risksCapped[:6]
	}
	return map[string]any{
		"coreConclusion": map[string]any{
			"viralMechanism":        summary,
			"bestActionsToCopy":     strings.Join(insights, "；"),
			"forbiddenBoundaries":   strings.Join(risks, "；"),
			"transcriptSourceLabel": sourceLabel,
		},
		"quantitative": map[string]any{
			"totalChars": totalChars, "durationSec": durationSec, "durationLabel": durationLabel,
			"speechRateCharsPerSec": round1(speechRate), "sentenceCount": sentenceCount,
			"avgCharsPerSentence": round1(avgChars), "isDurationEstimated": true,
			"basisNote": "按中文口播约 5 字/秒估算（无真实时长数据）。",
		},
		"copyArchitecture": map[string]any{
			"archetypeTag":  defaultStr(ref.Category, "通用结构"),
			"flowChainText": strings.Join(labels, " → "),
			"overview":      summary,
			"openingHook": map[string]any{
				"hookType": hookType, "quote": firstSentence, "analysis": hookAnalysis, "catalogExpectation": "",
			},
			"transitions": map[string]any{"techniqueTag": "", "items": transitionItems},
			"metaphorsAndCases": map[string]any{
				"styleTag": "", "mainMetaphor": mainMetaphor, "runningExample": firstSentence,
				"teasingBoundary": "", "goldenQuotes": goldenQuotes,
			},
			"toneAndCompliance": map[string]any{
				"toneFingerprint": "", "concreteNumbers": numbers, "complianceRisks": risksCapped,
			},
		},
		"stages": stages,
		"visualAndShots": map[string]any{
			"formatSummary": summary, "pacingAdvice": strings.Join(reusePlan, "；"),
			"subtitleAndAudioRule": "", "shots": []any{},
		},
		"fillBlankTemplate": map[string]any{
			"templateName":    "拆解沉淀模板",
			"steps":           templateSteps,
			"hardConstraints": risksCapped,
		},
		"differentiation": map[string]any{
			"boundAccountName": nil, "upgradeActions": reusePlan,
			"structureNodes": labels, "shootingPlaybooks": []any{},
		},
		"readyToShoot": map[string]any{
			"recommendedTitle":       ref.Title,
			"customProductPrompt":    nil,
			"totalChars":             totalChars,
			"estimatedDurationLabel": durationLabel,
			"segments":               segments,
		},
	}
}

func firstSentenceOf(text string) string {
	sentences := breakdownSentences(text)
	if len(sentences) == 0 {
		return strings.TrimSpace(text)
	}
	return sentences[0]
}

func stringSliceAny(v any) []string {
	out := []string{}
	for _, item := range anySlice(v) {
		if s, ok := item.(string); ok && strings.TrimSpace(s) != "" {
			out = append(out, s)
		}
	}
	return out
}

func maxInt(a, b int) int {
	if a > b {
		return a
	}
	return b
}

func defaultStr(v, fallback string) string {
	if strings.TrimSpace(v) == "" {
		return fallback
	}
	return v
}

func (s *Server) storedDeepReport(ref Reference) (map[string]any, bool) {
	if ref.DeepBreakdown == nil {
		return nil, false
	}
	data, err := json.Marshal(ref.DeepBreakdown)
	if err != nil {
		return nil, false
	}
	var raw map[string]any
	if json.Unmarshal(data, &raw) != nil || raw == nil {
		return nil, false
	}
	if _, ok := raw["structure"]; !ok {
		return nil, false
	}
	return raw, true
}

func (s *Server) handleBreakdownList(w http.ResponseWriter, args []json.RawMessage) {
	rows, err := s.Store.DB.Query(
		`SELECT ` + referenceSelect + ` FROM references_items
		 WHERE deep_breakdown_json IS NOT NULL ORDER BY updated_at DESC LIMIT 200`)
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	defer rows.Close()
	out := []map[string]any{}
	for rows.Next() {
		ref, err := scanReference(rows)
		if err != nil {
			continue
		}
		var url any
		if ref.URL != nil {
			url = *ref.URL
		}
		out = append(out, map[string]any{
			"referenceId": ref.ID, "title": ref.Title, "platform": ref.Platform,
			"sourceUrl": url, "updatedAt": ref.UpdatedAt,
		})
	}
	writeOK(w, out)
}

func (s *Server) handleBreakdownGet(w http.ResponseWriter, args []json.RawMessage) {
	referenceID := argString(args, 0)
	if referenceID == "" {
		referenceID = strField(argObject(args, 0), "referenceId")
	}
	ref, err := s.getReference(referenceID)
	if err != nil {
		s.writeErr(w, "ERR_NOT_FOUND", "素材不存在。")
		return
	}
	raw, ok := s.storedDeepReport(ref)
	if !ok {
		s.writeErr(w, "ERR_NOT_FOUND", "该素材还没有拆解报告，请先运行深度拆解。")
		return
	}
	writeOK(w, map[string]any{"reference": ref, "report": adaptDeepReport(ref, raw)})
}

func (s *Server) runBreakdownForReference(ctx context.Context, ref Reference) (map[string]any, error) {
	if s.AI == nil {
		return nil, fmt.Errorf("AI 服务未初始化。")
	}
	raw, err := s.AI.DeepBreakdown(ctx, ref.ID)
	if err != nil {
		return nil, err
	}
	// Auto-deposit angles so a fresh breakdown is immediately usable from
	// the radar/topcis angle lists. Best-effort: never fail the breakdown.
	anglesCtx, cancelAngles := context.WithTimeout(context.Background(), 90*time.Second)
	_, _ = s.AI.ExtractAngles(anglesCtx, ref.ID)
	cancelAngles()
	updated, err := s.getReference(ref.ID)
	if err != nil {
		return nil, err
	}
	return adaptDeepReport(updated, raw), nil
}

func (s *Server) handleBreakdownRunFromText(w http.ResponseWriter, args []json.RawMessage) {
	if !s.aiOrErr(w) {
		return
	}
	obj := argObject(args, 0)
	text := strings.TrimSpace(strField(obj, "text"))
	if len([]rune(text)) < 30 {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "请至少粘贴 30 字口播逐字稿。")
		return
	}
	title := strings.TrimSpace(strField(obj, "title"))
	if title == "" {
		title = truncateRunes(firstSentenceOf(text), 30)
	}
	ref, _, err := s.upsertParsedRef(parsedRef{
		Source: "manual", Title: title, ContentText: text, Platform: "web",
	})
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 180*time.Second)
	defer cancel()
	report, err := s.runBreakdownForReference(ctx, ref)
	if err != nil {
		s.writeErr(w, "ERR_PROVIDER_REQUEST", s.sanitizeSecrets(err.Error()))
		return
	}
	writeOK(w, map[string]any{"referenceId": ref.ID, "report": report})
}

func (s *Server) handleBreakdownRunFromInput(w http.ResponseWriter, args []json.RawMessage) {
	if !s.aiOrErr(w) {
		return
	}
	rawInput := firstArgString(args, argObject(args, 0), "rawInput")
	if strings.TrimSpace(rawInput) == "" {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "请粘贴分享链接或口令。")
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 240*time.Second)
	defer cancel()
	resolved, err := s.AI.ResolveShare(ctx, rawInput, true)
	if err != nil {
		s.writeErr(w, "ERR_PROVIDER_REQUEST", s.sanitizeSecrets(err.Error()))
		return
	}
	title := textOf(resolved["title"])
	if strings.TrimSpace(title) == "" {
		s.writeErr(w, "ERR_PROVIDER_REQUEST", "未能从该输入读到作品内容，请换链接或直接粘贴逐字稿。")
		return
	}
	content := textOf(resolved["transcript"])
	if content == "" {
		content = textOf(resolved["description"])
	}
	metrics := recordOf(resolved["metrics"])
	num := func(key string) *int64 {
		if v, ok := metrics[key].(float64); ok {
			iv := int64(v)
			return &iv
		}
		return nil
	}
	var urlPtr, idPtr *string
	if u := textOf(resolved["canonicalUrl"]); u != "" {
		urlPtr = &u
	}
	if v := textOf(resolved["itemId"]); v != "" {
		idPtr = &v
	}
	platform := textOf(resolved["platform"])
	if platform == "" {
		platform = "web"
	}
	ref, _, err := s.upsertParsedRef(parsedRef{
		Source: "url_fetch", SourceItemID: idPtr, URL: urlPtr,
		Title: title, Author: textOf(resolved["author"]),
		Views: num("views"), Likes: num("likes"), Comments: num("comments"),
		Shares: num("shares"), Fans: num("fans"), Collects: num("collects"),
		ContentText: content, Platform: platform,
	})
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	report, err := s.runBreakdownForReference(ctx, ref)
	if err != nil {
		s.writeErr(w, "ERR_PROVIDER_REQUEST", s.sanitizeSecrets(err.Error()))
		return
	}
	writeOK(w, map[string]any{"referenceId": ref.ID, "report": report})
}

func (s *Server) handleBreakdownRewriteForProduct(w http.ResponseWriter, args []json.RawMessage) {
	if !s.aiOrErr(w) {
		return
	}
	obj := argObject(args, 0)
	referenceID := strField(obj, "referenceId")
	productContext := strings.TrimSpace(strField(obj, "productContext"))
	if productContext == "" {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "请填写产品/行业/门店信息。")
		return
	}
	ref, err := s.getReference(referenceID)
	if err != nil {
		s.writeErr(w, "ERR_NOT_FOUND", "素材不存在。")
		return
	}
	raw, ok := s.storedDeepReport(ref)
	if !ok {
		s.writeErr(w, "ERR_NOT_FOUND", "该素材还没有拆解报告，无法改写。")
		return
	}
	report := adaptDeepReport(ref, raw)
	segments, _ := recordOf(report["readyToShoot"])["segments"].([]any)
	lines := []string{}
	for _, segRaw := range segments {
		seg, _ := segRaw.(map[string]any)
		lines = append(lines, fmt.Sprintf("[%s] %s", textOf(seg["name"]), textOf(seg["spokenText"])))
	}
	prompt := "下面是一篇短视频逐字稿（按段落标注）。请按每段的段落功能，把文案改写成适合以下产品/行业的版本：" + productContext + "。只替换产品、场景与卖点表达，保留段落顺序与结构功能；不得编造产品参数与功效数据，不确定的用中性表达。每段输出一版改写后的完整口播文本。只输出 JSON：{\"segments\":[{\"spokenText\":\"...\"}]}，segments 数量必须与输入一致。\n\n" + strings.Join(lines, "\n")
	ctx, cancel := context.WithTimeout(context.Background(), 180*time.Second)
	defer cancel()
	generated, _, err := s.AI.CompleteJSON(ctx, "chat",
		"你是资深短视频编导。严格按用户要求输出 JSON，不要任何额外解释。", prompt, 6000)
	if err != nil {
		s.writeErr(w, "ERR_PROVIDER_REQUEST", s.sanitizeSecrets(err.Error()))
		return
	}
	newSegments := anySlice(generated["segments"])
	if len(newSegments) == 0 {
		s.writeErr(w, "ERR_PROVIDER_REQUEST", "AI 返回的改写段落为空。")
		return
	}
	ready := recordOf(report["readyToShoot"])
	ready["customProductPrompt"] = productContext
	rebuilt := []any{}
	total := 0
	for i, segRaw := range segments {
		seg := recordOf(segRaw)
		spoken := textOf(seg["spokenText"])
		if i < len(newSegments) {
			if replacement := textOf(recordOf(newSegments[i])["spokenText"]); strings.TrimSpace(replacement) != "" {
				spoken = replacement
			}
		}
		total += utf8.RuneCountInString(spoken)
		rebuilt = append(rebuilt, map[string]any{
			"no": seg["no"], "name": seg["name"], "timeRange": seg["timeRange"],
			"charCount": utf8.RuneCountInString(spoken), "directorCue": seg["directorCue"],
			"spokenText": spoken,
		})
	}
	ready["segments"] = rebuilt
	ready["totalChars"] = total
	writeOK(w, report)
}

func (s *Server) handleBreakdownSendToCopy(w http.ResponseWriter, args []json.RawMessage) {
	referenceID := argString(args, 0)
	if referenceID == "" {
		referenceID = strField(argObject(args, 0), "referenceId")
	}
	ref, err := s.getReference(referenceID)
	if err != nil {
		s.writeErr(w, "ERR_NOT_FOUND", "素材不存在。")
		return
	}
	platform := ref.Platform
	switch platform {
	case "douyin", "xiaohongshu", "bilibili", "channels", "wechat", "youtube", "x":
	default:
		platform = "douyin"
	}
	project, err := s.createProjectInternal(map[string]any{
		"title":       truncateRunes(ref.Title, 60),
		"goal":        "基于拆解报告快速创作短视频口播",
		"platform":    platform,
		"originMode":  "breakdown",
		"sourceRefId": ref.ID,
	})
	if err != nil {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", err.Error())
		return
	}
	content := ref.ContentText
	if raw, ok := s.storedDeepReport(ref); ok {
		report := adaptDeepReport(ref, raw)
		segments, _ := recordOf(report["readyToShoot"])["segments"].([]any)
		lines := []string{}
		for _, segRaw := range segments {
			seg, _ := segRaw.(map[string]any)
			if spoken := textOf(seg["spokenText"]); spoken != "" {
				lines = append(lines, spoken)
			}
		}
		if len(lines) > 0 {
			content = strings.Join(lines, "\n")
		}
	}
	if _, err := s.saveScriptInternal(project.ID, content, "import", "拆解导入", true, nil); err != nil {
		s.writeErr(w, "ERR_IO", err.Error())
		return
	}
	writeOK(w, map[string]any{"projectId": project.ID})
}

func (s *Server) handleBreakdownAnalyzeComments(w http.ResponseWriter, args []json.RawMessage) {
	if !s.aiOrErr(w) {
		return
	}
	obj := argObject(args, 0)
	referenceID := strField(obj, "referenceId")
	text := strings.TrimSpace(strField(obj, "text"))
	if text == "" {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "请粘贴评论区文案。")
		return
	}
	ref, err := s.getReference(referenceID)
	if err != nil {
		s.writeErr(w, "ERR_NOT_FOUND", "素材不存在。")
		return
	}
	sampleCount := 0
	for _, line := range strings.Split(text, "\n") {
		if strings.TrimSpace(line) != "" {
			sampleCount++
		}
	}
	ctx, cancel := context.WithTimeout(context.Background(), 180*time.Second)
	defer cancel()
	generated, _, err := s.AI.CompleteJSON(ctx, "chat",
		"你是短视频评论区分析师。只根据给定的评论样本做归纳，不得编造样本外的评论。输出严格 JSON：{\"painPoints\":[{\"keyword\":\"\",\"frequencyHint\":\"\",\"representativeQuote\":\"\",\"angleOpportunity\":\"\"}],\"unansweredQuestions\":[{\"question\":\"\",\"audienceIntent\":\"\",\"suggestedVideoTitle\":\"\"}],\"controversies\":[\"\"],\"recommendedTopics\":[{\"title\":\"\",\"hook\":\"\",\"whyItSquares\":\"\"}]}",
		"原视频标题："+ref.Title+"\n评论样本（"+fmt.Sprint(sampleCount)+" 条）：\n"+truncateRunes(text, 8000)+"\n\n请归纳痛点词、未回答的问题、争议点与可拍选题角度。recommendedTopics 每项字段为 title/hook/whyItWorks。", 4000)
	if err != nil {
		s.writeErr(w, "ERR_PROVIDER_REQUEST", s.sanitizeSecrets(err.Error()))
		return
	}
	analysis := map[string]any{
		"sampleCount":         sampleCount,
		"painPoints":          anySlice(generated["painPoints"]),
		"unansweredQuestions": anySlice(generated["unansweredQuestions"]),
		"controversies":       anySlice(generated["controversies"]),
		"recommendedTopics":   normalizeTopics(anySlice(generated["recommendedTopics"])),
	}
	analysisJSON, _ := json.Marshal(analysis)
	_, _ = s.Store.DB.Exec(
		`UPDATE references_items SET comment_analysis_json = ?, updated_at = ? WHERE id = ?`,
		string(analysisJSON), store.NowISO(), ref.ID)
	writeOK(w, map[string]any{"analysis": analysis})
}

func normalizeTopics(items []any) []any {
	out := []any{}
	for _, raw := range items {
		item := recordOf(raw)
		why := textOf(item["whyItWorks"])
		if why == "" {
			why = textOf(item["whyItSquares"])
		}
		out = append(out, map[string]any{
			"title": textOf(item["title"]), "hook": textOf(item["hook"]), "whyItWorks": why,
		})
	}
	return out
}

// handleBreakdownRunBatch runs deep breakdowns sequentially for a small
// batch (max 10), returning per-item results. Angle auto-deposit happens
// inside runBreakdownForReference.
func (s *Server) handleBreakdownRunBatch(w http.ResponseWriter, args []json.RawMessage) {
	if !s.aiOrErr(w) {
		return
	}
	obj := argObject(args, 0)
	ids := []string{}
	for _, raw := range anySlice(obj["referenceIds"]) {
		if id, ok := raw.(string); ok && id != "" {
			ids = append(ids, id)
		}
	}
	if len(ids) == 0 {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "请选择至少一条素材进行批量拆解。")
		return
	}
	if len(ids) > 10 {
		ids = ids[:10]
	}
	results := []map[string]any{}
	succeeded := 0
	for _, id := range ids {
		ref, err := s.getReference(id)
		if err != nil {
			results = append(results, map[string]any{"referenceId": id, "ok": false, "error": "素材不存在"})
			continue
		}
		ctx, cancel := context.WithTimeout(context.Background(), 240*time.Second)
		_, err = s.runBreakdownForReference(ctx, ref)
		cancel()
		if err != nil {
			results = append(results, map[string]any{"referenceId": id, "ok": false, "error": s.sanitizeSecrets(err.Error())})
			continue
		}
		succeeded++
		results = append(results, map[string]any{"referenceId": id, "ok": true})
	}
	writeOK(w, map[string]any{
		"results": results, "succeeded": succeeded, "failed": len(results) - succeeded,
	})
}
