package api

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"time"
)

// ---------- playbook diagnosis (distilled from short-video-ads-master) ----------

type playbookVerdict struct {
	ID       string `json:"id"`
	Title    string `json:"title"`
	Verdict  string `json:"verdict"` // pass | warn | fail | unknown
	Evidence string `json:"evidence"`
	Advice   string `json:"advice"`
}

func (s *Server) handleRadarPlaybookDiagnose(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	referenceID := strField(obj, "referenceId")
	if referenceID == "" {
		referenceID = argString(args, 0)
	}
	ref, err := s.getReference(referenceID)
	if err != nil {
		s.writeErr(w, "ERR_NOT_FOUND", "素材不存在。")
		return
	}
	verdicts := diagnosePlaybook(s, ref)
	counts := map[string]int{}
	for _, v := range verdicts {
		counts[v.Verdict]++
	}
	writeOK(w, map[string]any{"verdicts": verdicts, "counts": counts})
}

func diagnosePlaybook(s *Server, ref Reference) []playbookVerdict {
	verdicts := []playbookVerdict{}
	// Source structures when available.
	var adapted map[string]any
	hasDeep := false
	if raw, ok := s.storedDeepReport(ref); ok {
		adapted = adaptDeepReport(ref, raw)
		hasDeep = true
	}
	deconstruct, _ := ref.Deconstruct.(map[string]any)

	// 1. Golden-3-seconds hook.
	switch {
	case hasDeep:
		hook := recordOf(recordOf(adapted["copyArchitecture"])["openingHook"])
		quote := textOf(hook["quote"])
		if strings.TrimSpace(quote) != "" {
			verdicts = append(verdicts, playbookVerdict{
				ID: "hook-3s", Title: "黄金 3 秒钩子", Verdict: "pass",
				Evidence: "开头钩子句：「" + truncateRunes(quote, 40) + "」",
				Advice:   "复刻时保留同类钩子形式，前 3 秒直接抛痛点或结果，不要铺垫。",
			})
		} else {
			verdicts = append(verdicts, playbookVerdict{
				ID: "hook-3s", Title: "黄金 3 秒钩子", Verdict: "warn",
				Evidence: "已深度拆解但未提取到开头钩子句。", Advice: "重跑拆解或手动对照原文前 3 秒改钩子。",
			})
		}
	case deconstruct != nil:
		hook := textOf(deconstruct["hook"])
		if len([]rune(hook)) >= 6 {
			verdicts = append(verdicts, playbookVerdict{
				ID: "hook-3s", Title: "黄金 3 秒钩子", Verdict: "pass",
				Evidence: "拆解钩子：「" + truncateRunes(hook, 40) + "」",
				Advice:   "复刻时保留同类钩子形式，前 3 秒直接抛痛点或结果。",
			})
		} else {
			verdicts = append(verdicts, playbookVerdict{
				ID: "hook-3s", Title: "黄金 3 秒钩子", Verdict: "warn",
				Evidence: "拆解结果钩子不完整。", Advice: "重跑拆解，重点看前 3 秒说了什么。",
			})
		}
	default:
		verdicts = append(verdicts, playbookVerdict{
			ID: "hook-3s", Title: "黄金 3 秒钩子", Verdict: "unknown",
			Evidence: "尚未拆解，无从判断前 3 秒。", Advice: "先在上方运行 AI 爆款拆解或深度拆解，再看本项。",
		})
	}

	// 2. Conversion point.
	conversion := ""
	if hasDeep {
		stages, _ := adapted["stages"].([]any)
		for _, rawStage := range stages {
			stage := recordOf(rawStage)
			if stage["roleTag"] == "cta" && strings.TrimSpace(textOf(stage["transcriptSegment"])) != "" {
				conversion = textOf(stage["transcriptSegment"])
				break
			}
		}
	} else if deconstruct != nil {
		conversion = textOf(deconstruct["conversionDesign"])
	}
	switch {
	case strings.TrimSpace(conversion) != "":
		verdicts = append(verdicts, playbookVerdict{
			ID: "conversion", Title: "转化点", Verdict: "pass",
			Evidence: "结尾转化段：「" + truncateRunes(conversion, 40) + "」",
			Advice:   "复刻时把转化动作换成自己的产品入口，保留同类收口节奏。",
		})
	case hasDeep || deconstruct != nil:
		verdicts = append(verdicts, playbookVerdict{
			ID: "conversion", Title: "转化点", Verdict: "warn",
			Evidence: "拆解中没有明确的结尾转化段。", Advice: "补一个明确行动指令（领取/咨询/进店），不要软收尾。",
		})
	default:
		verdicts = append(verdicts, playbookVerdict{
			ID: "conversion", Title: "转化点", Verdict: "unknown",
			Evidence: "尚未拆解。", Advice: "拆解后看结尾段是否有具体转化动作。",
		})
	}

	// 3. Low-fan explosion.
	switch {
	case ref.LowFanScore != nil && *ref.LowFanScore >= 20:
		verdicts = append(verdicts, playbookVerdict{
			ID: "lowfan", Title: "低粉爆款验证", Verdict: "pass",
			Evidence: fmt.Sprintf("播放/粉丝 = %.0f，属低粉爆款结构", *ref.LowFanScore),
			Advice:   "爆款来自内容本身而非粉丝基数，值得优先复刻其钩子与结构。",
		})
	case ref.LowFanScore != nil && *ref.LowFanScore >= 5:
		verdicts = append(verdicts, playbookVerdict{
			ID: "lowfan", Title: "低粉爆款验证", Verdict: "warn",
			Evidence: fmt.Sprintf("播放/粉丝 = %.1f，中等放大", *ref.LowFanScore),
			Advice:   "有一定放大但需看基线作品对比，谨慎当成爆款公式。",
		})
	case ref.LowFanScore != nil:
		verdicts = append(verdicts, playbookVerdict{
			ID: "lowfan", Title: "低粉爆款验证", Verdict: "fail",
			Evidence: fmt.Sprintf("播放/粉丝 = %.1f，未跑赢粉丝基数", *ref.LowFanScore),
			Advice:   "播放主要来自粉丝存量，复刻优先级低。",
		})
	default:
		verdicts = append(verdicts, playbookVerdict{
			ID: "lowfan", Title: "低粉爆款验证", Verdict: "unknown",
			Evidence: "缺少播放或粉丝指标。", Advice: "补采作品指标后再判（列表页的 — 就是缺口）。",
		})
	}

	// 4. Engagement health.
	switch {
	case ref.EngageRate != nil && *ref.EngageRate >= 0.05:
		verdicts = append(verdicts, playbookVerdict{
			ID: "engage", Title: "互动率健康", Verdict: "pass",
			Evidence: fmt.Sprintf("互动率 %.1f%%", *ref.EngageRate*100),
			Advice:   "互动结构健康，复刻时保留提问式结尾。",
		})
	case ref.EngageRate != nil && *ref.EngageRate >= 0.02:
		verdicts = append(verdicts, playbookVerdict{
			ID: "engage", Title: "互动率健康", Verdict: "warn",
			Evidence: fmt.Sprintf("互动率 %.1f%%，低于 5%% 健康线", *ref.EngageRate*100),
			Advice:   "补互动引导（结尾提问/评论区置顶问题），别只堆信息。",
		})
	case ref.EngageRate != nil:
		verdicts = append(verdicts, playbookVerdict{
			ID: "engage", Title: "互动率健康", Verdict: "fail",
			Evidence: fmt.Sprintf("互动率 %.1f%%，明显偏低", *ref.EngageRate*100),
			Advice:   "先看开头钩子与结尾引导，内容留不住人时不要急着复刻。",
		})
	default:
		verdicts = append(verdicts, playbookVerdict{
			ID: "engage", Title: "互动率健康", Verdict: "unknown",
			Evidence: "缺少播放/互动指标。", Advice: "补采指标后再判。",
		})
	}

	// 5+6. Age: timeliness & learning-period freeze.
	ageDays := -1.0
	basis := ref.PublishedAt
	if basis == nil {
		basis = &ref.ObservedAt
	}
	if t, ok := parseWorkPublished(basis); ok {
		ageDays = time.Since(t).Hours() / 24
	}
	switch {
	case ageDays >= 0 && ageDays < 1:
		verdicts = append(verdicts, playbookVerdict{
			ID: "learning", Title: "学习期冻结", Verdict: "warn",
			Evidence: "发布不足 1 天，仍在首轮推荐学习期。",
			Advice:   "学习期内不要改标题/封面/正文（改动会重置推荐学习），只维护评论回复。",
		})
	case ageDays >= 14:
		verdicts = append(verdicts, playbookVerdict{
			ID: "decay", Title: "素材时效", Verdict: "fail",
			Evidence: fmt.Sprintf("已发布 %.0f 天，超过两周传播窗口。", ageDays),
			Advice:   "不要原样复刻：换人群或换场景重新切入，并准备 3 版变体轮换。",
		})
	case ageDays >= 3:
		verdicts = append(verdicts, playbookVerdict{
			ID: "decay", Title: "素材时效", Verdict: "warn",
			Evidence: fmt.Sprintf("已发布 %.0f 天，开始进入衰减观察区。", ageDays),
			Advice:   "复刻时同时准备至少 2 个变体角度，不要单条硬撑。",
		})
	case ageDays >= 0:
		verdicts = append(verdicts, playbookVerdict{
			ID: "decay", Title: "素材时效", Verdict: "pass",
			Evidence: fmt.Sprintf("发布 %.0f 天，仍在传播窗口内。", ageDays),
			Advice:   "趁窗口期复刻：钩子与结构直接借用，产品信息替换为自己的。",
		})
	default:
		verdicts = append(verdicts, playbookVerdict{
			ID: "decay", Title: "素材时效", Verdict: "unknown",
			Evidence: "发布时间未知。", Advice: "补发布时间字段后再判时效。",
		})
	}

	// 7. Multi-creative angles (>=3 ready angles).
	var angleCount int
	_ = s.Store.DB.QueryRow(`SELECT COUNT(*) FROM angles WHERE reference_id = ?`, ref.ID).Scan(&angleCount)
	if angleCount >= 3 {
		verdicts = append(verdicts, playbookVerdict{
			ID: "multi-creative", Title: "一组多创意", Verdict: "pass",
			Evidence: fmt.Sprintf("已沉淀 %d 个可复用角度。", angleCount),
			Advice:   "用不同角度各拍一版，让数据挑赢家，不要单条素材跑到死。",
		})
	} else {
		verdicts = append(verdicts, playbookVerdict{
			ID: "multi-creative", Title: "一组多创意", Verdict: "warn",
			Evidence: fmt.Sprintf("目前只有 %d 个角度，低于 3 版起步线。", angleCount),
			Advice:   "先点「AI 提取角度」补齐至少 3 个角度，再开拍。",
		})
	}

	// 8. AI + real-person mix (advice-only rule).
	verdicts = append(verdicts, playbookVerdict{
		ID: "ai-real", Title: "AI 70% + 真人感 30%", Verdict: "unknown",
		Evidence: "规则项：机器无法从文本判定真人感，需人工核查。",
		Advice:   "AI 出初稿后必须人工注入真人细节（口头禅/真实场景/具体数字），不要 AI 全自动直发。",
	})
	return verdicts
}

// ---------- viral copy generation from the deconstructed framework ----------

func (s *Server) handleRadarGenerateViralCopy(w http.ResponseWriter, args []json.RawMessage) {
	if !s.aiOrErr(w) {
		return
	}
	obj := argObject(args, 0)
	referenceID := strField(obj, "referenceId")
	if referenceID == "" {
		referenceID = argString(args, 0)
	}
	productContext := strings.TrimSpace(strField(obj, "productContext"))
	ref, err := s.getReference(referenceID)
	if err != nil {
		s.writeErr(w, "ERR_NOT_FOUND", "素材不存在。")
		return
	}
	structureText, sourceKind, ok := viralFrameworkText(s, ref)
	if !ok {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "该素材还没有拆解结果（深度拆解或简单拆解任一即可），请先在抽屉里运行拆解。")
		return
	}
	if productContext == "" {
		productContext = "沿用原文的产品/门店信息，只做结构复刻"
	}
	prompt := "下面是一条已拆解短视频的结构骨架（每段标注功能与可复用句式）。请按同样的结构与节奏，生成一版可直接口播的爆款文案：\n" +
		"规则（投流 playbook）：前 3 秒直接抛卖点或悬念，不要铺垫；5-15 秒展开钩子与核心冲突；结尾给明确转化动作（领取/咨询/进店）；只替换产品、场景与卖点表达，不得编造产品参数与功效数据，不确定的用中性表达；全文口语化，不要标题和解释。\n" +
		"目标产品/门店：" + productContext + "\n\n结构骨架：\n" + structureText +
		"\n\n原文（仅作素材参考，不要照抄）：\n" + truncateRunes(ref.ContentText, 4000)
	ctx, cancel := context.WithTimeout(context.Background(), 240*time.Second)
	defer cancel()
	text, _, err := s.AI.CompleteText(ctx, "chat",
		"你是资深短视频编导。只输出完整口播文本，不要标题、不要解释、不要 Markdown。", prompt, 6000)
	if err != nil {
		s.writeErr(w, "ERR_PROVIDER_REQUEST", s.sanitizeSecrets(err.Error()))
		return
	}
	text = strings.TrimSpace(strings.TrimPrefix(strings.TrimSpace(text), "```"))
	if text == "" {
		s.writeErr(w, "ERR_PROVIDER_REQUEST", "AI 返回的文案为空。")
		return
	}
	platform := ref.Platform
	switch platform {
	case "douyin", "xiaohongshu", "bilibili", "channels", "wechat", "youtube", "x":
	default:
		platform = "douyin"
	}
	project, err := s.createProjectInternal(map[string]any{
		"title":       truncateRunes(ref.Title, 50) + "（爆款复刻）",
		"goal":        productContext,
		"platform":    platform,
		"originMode":  "viral-copy",
		"sourceRefId": ref.ID,
	})
	if err != nil {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", err.Error())
		return
	}
	if _, err := s.saveScriptInternal(project.ID, text, "ai", "爆款文案（投流playbook）", true, nil); err != nil {
		s.writeErr(w, "ERR_IO", err.Error())
		return
	}
	writeOK(w, map[string]any{
		"projectId": project.ID, "text": text, "frameworkSource": sourceKind,
	})
}

// viralFrameworkText renders the reusable structure of a reference from its
// deep breakdown (preferred) or simple deconstruction.
func viralFrameworkText(s *Server, ref Reference) (string, string, bool) {
	if raw, ok := s.storedDeepReport(ref); ok {
		report := adaptDeepReport(ref, raw)
		stages, _ := report["stages"].([]any)
		if len(stages) == 0 {
			return "", "", false
		}
		lines := []string{}
		for _, rawStage := range stages {
			stage := recordOf(rawStage)
			lines = append(lines, fmt.Sprintf("- [%s] %s：%s（句式：%s）原文段落：%s",
				textOf(stage["roleTag"]), textOf(stage["name"]), textOf(stage["purpose"]),
				textOf(stage["reusableStructureTip"]), truncateRunes(textOf(stage["transcriptSegment"]), 300)))
		}
		return strings.Join(lines, "\n"), "deep", true
	}
	if deconstruct, ok := ref.Deconstruct.(map[string]any); ok && deconstruct != nil {
		lines := []string{"钩子：" + textOf(deconstruct["hook"])}
		for _, rawSeg := range anySlice(deconstruct["structure"]) {
			seg := recordOf(rawSeg)
			lines = append(lines, fmt.Sprintf("- %s：%s", textOf(seg["label"]), textOf(seg["summary"])))
		}
		if textOf(deconstruct["conversionDesign"]) != "" {
			lines = append(lines, "转化设计："+textOf(deconstruct["conversionDesign"]))
		}
		if len(lines) <= 1 {
			return "", "", false
		}
		return strings.Join(lines, "\n"), "deconstruct", true
	}
	return "", "", false
}
