package api

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"regexp"
	"strconv"
	"strings"
	"time"

	"mediadesk-go/internal/ai"
)

// ---------- playbook diagnosis ----------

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

	// 7b. Visual hook (frame-level; text pipeline cannot judge it fully).
	visualVerdict := playbookVerdict{
		ID: "visual-hook", Title: "视觉钩子", Verdict: "unknown",
		Evidence: "文本拆解管线暂无逐帧画面信息。",
		Advice:   "人工核查前 3 秒画面：第一帧能否停住手指（奇观/堆叠/突变/动作冲击/大字弹出/POV 任一即可）。",
	}
	if hasDeep {
		shots, _ := recordOf(adapted["visualAndShots"])["shots"].([]any)
		if len(shots) > 0 {
			visualVerdict = playbookVerdict{
				ID: "visual-hook", Title: "视觉钩子", Verdict: "pass",
				Evidence: fmt.Sprintf("深度拆解记录了 %d 个镜头画面。", len(shots)),
				Advice:   "复刻时保留首帧构图与视觉钩子类型，文案与画面同步强化同一卖点。",
			}
		}
	}
	verdicts = append(verdicts, visualVerdict)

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
	scriptType := strFieldDef(obj, "scriptType", "seed")
	if scriptType != "seed" && scriptType != "direct" {
		scriptType = "seed"
	}
	ref, err := s.getReference(referenceID)
	if err != nil {
		s.writeErr(w, "ERR_NOT_FOUND", "素材不存在。")
		return
	}
	structureText, sourceKind, ok := viralFrameworkText(s, ref)
	if !ok {
		if productContext == "" {
			s.writeErr(w, "ERR_INVALID_ARGUMENT", "该素材还没有拆解结果：请先在抽屉里运行拆解，或填写产品信息走通用爆款公式基线。")
			return
		}
		structureText = baselineFormulaText(scriptType)
		sourceKind = "formula-baseline"
	}
	if productContext == "" {
		productContext = "沿用原文的产品/门店信息，只做结构复刻"
	}
	typeRules := "种草视频要求：像真人店主/老板对着镜头聊天，口语自然、有语气词和连接词（你看/说白了/其实/我跟你说），长短句交错、有停顿有来回，禁止电报式一句一动作、禁止把骨架逐段翻译成命令句；具体数据锚点（不用很多/大量）；感官描述（看得见摸得着）；最多 3 个核心卖点；结尾明确转化动作；不使用绝对化用语。"
	if scriptType == "direct" {
		typeRules = "强钩子口播要求：前 3 秒必须有强钩子（数据型或痛点型，不要用问句开头）；信息密集、卖点直给，但仍是真人口语、长短句交错、有语气词，禁止电报式断句；最多 3 个卖点；结尾给出明确行动点（点击/进直播间/下单）；不使用绝对化用语，不做未经验证的功效承诺。"
	}
	prompt := "下面是一条短视频的结构骨架（每段标注功能与可复用句式）。请按同样的结构生成 Part A 口播脚本 + Part B 分镜表。\n" +
		"规则（爆款口播结构）：前 3 秒直接抛卖点或悬念，不要铺垫；5-15 秒展开钩子与核心冲突；结尾给明确转化动作；只替换产品、场景与卖点表达，不得编造产品参数与功效数据，不确定的用中性表达；" +
		"钩子三件套互补不复读：口播第一句、画面动作、字幕锚点各承担不同信息，口播说了的字幕不要重复；3–15 秒必须顺着钩子的前提往下承接，不能马上拐去夸产品；" +
		"每句过三问：能脑内成像吗、能被验证对错吗、竞品能写同一句吗（能则重写）；" +
		"把骨架融成连贯讲述：一段里可以包含多个动作、现场对话和员工来回，保留同期声的自然问答，不要每行只写一个动作指令；" + typeRules + "\n" +
		"目标产品/门店：" + productContext + "\n\n结构骨架：\n" + structureText +
		"\n\n原文（仅作素材参考，不要照抄）：\n" + truncateRunes(ref.ContentText, 4000) +
		"\n\n只输出严格 JSON：{\"script\":\"完整口播文本，段落间用换行分隔，每段标注预估秒数如(0-3s)\",\"storyboard\":[[\"镜号\",\"时长\",\"景别\",\"画面内容\",\"旁白/字幕\",\"拍摄建议\"]]}。分镜表前 3 秒必须包含视觉钩子设计（钩子类型+第一帧画面描述）。"
	ctx, cancel := context.WithTimeout(context.Background(), 240*time.Second)
	defer cancel()
	if pid := strField(obj, "productId"); pid != "" {
		if _, rules, rerr := s.rulesForProductID(pid); rerr == nil {
			ctx = ai.WithSOP(ctx, &rules)
		}
	}
	generated, _, err := s.AI.CompleteJSON(ctx, "chat",
		"你是资深短视频编导，擅长种草口播与卖点直给结构。严格按要求输出 JSON，不要任何额外解释。", prompt, 8000)
	if err != nil {
		s.writeErr(w, "ERR_PROVIDER_REQUEST", s.sanitizeSecrets(err.Error()))
		return
	}
	text := strings.TrimSpace(textOf(generated["script"]))
	if text == "" {
		s.writeErr(w, "ERR_PROVIDER_REQUEST", "AI 返回的文案为空。")
		return
	}
	storyboardText := ""
	if boardRaw := anySlice(generated["storyboard"]); len(boardRaw) > 0 {
		lines := []string{"| 镜号 | 时长 | 景别 | 画面内容 | 旁白/字幕 | 拍摄建议 |", "|---|---|---|---|---|---|"}
		for _, rowRaw := range boardRaw {
			if cells0 := anySlice(rowRaw); len(cells0) > 0 && textOf(cells0[0]) == "镜号" {
				continue // model echoed the header row
			}
			cells := []string{"", "", "", "", "", ""}
			for i, cellRaw := range anySlice(rowRaw) {
				if i < len(cells) {
					cells[i] = strings.ReplaceAll(textOf(cellRaw), "|", "｜")
				}
			}
			lines = append(lines, "| "+strings.Join(cells, " | ")+" |")
		}
		storyboardText = strings.Join(lines, "\n")
	}
	warnings := lintSpokenStyle(text)
	if storyboardText == "" {
		warnings = append(warnings, "分镜表未生成（模型输出缺少 storyboard），正文已照常保存。")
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
	if _, err := s.saveScriptInternal(project.ID, text, "ai", "爆款文案（结构复刻）", true, nil); err != nil {
		s.writeErr(w, "ERR_IO", err.Error())
		return
	}
	if storyboardText != "" {
		if path, _, perr := s.projectFilePath(project.ID, "storyboard.md"); perr == nil {
			_ = os.WriteFile(path, []byte(storyboardText+"\n"), 0o644)
		}
	}
	writeOK(w, map[string]any{
		"projectId": project.ID, "text": text, "storyboard": storyboardText,
		"frameworkSource": sourceKind, "scriptType": scriptType, "warnings": warnings,
	})
}

// baselineFormulaText is the distilled generic formula baseline used when a
// reference has no breakdown yet (hook taxonomy + rhythm + conversion path).
func baselineFormulaText(scriptType string) string {
	base := "通用爆款公式基线：\n" +
		"文案钩子六型：反常识（打破认知）/ 痛点（直击难题）/ 数据（具体数字）/ 场景（还原画面）/ 悬念（留好奇）/ 利益（直接好处）。\n" +
		"视觉钩子六型（与文案配合）：视觉奇观 / 产品堆叠 / 画面突变 / 动作冲击 / 文字弹出 / 第一人称POV。\n" +
		"节奏模型：快-慢-快（开头抓注意力→中间细节→结尾催行动）为默认主线。\n" +
		"结构：0-3秒钩子 → 产品引入（3-8秒品牌背书一句话）→ 核心卖点展示（最多3个，数据锚点+实拍演示）→ 价格锚定（与消费场景对比，不贬损竞品）→ CTA 收口。\n"
	if scriptType == "direct" {
		base += "强钩子路径：钩子（数据/痛点型，不用问句开头）→ 卖点直给 → 价格锚定 → 明确行动点（点击/进直播间/下单）。\n"
	} else {
		base += "种草路径：钩子 → 痛点共鸣 → 成分/功效信任（第一人称体感）→ 价格锚定 → 软引导（关注/收藏）。\n"
	}
	return base
}

// lintSpokenStyle flags delivery problems in a spoken script. All findings are
// info-level hints (never blockers): natural Chinese speech breathes in groups
// of roughly 20-35 characters, so a long-sentence flag uses that band rather
// than punishing normal spoken length, and a telegraphic flag catches the
// opposite failure (one clipped action per line).
func lintSpokenStyle(text string) []string {
	warnings := []string{}
	clean := spokenLabelRe.ReplaceAllString(text, "")
	sentences := []string{}
	current := strings.Builder{}
	for _, r := range clean {
		current.WriteRune(r)
		if r == '。' || r == '！' || r == '？' || r == '!' || r == '?' || r == '\n' {
			if s := strings.TrimSpace(current.String()); s != "" {
				sentences = append(sentences, s)
			}
			current.Reset()
		}
	}
	if s := strings.TrimSpace(current.String()); s != "" {
		sentences = append(sentences, s)
	}
	longCount, shortCount, totalRunes := 0, 0, 0
	for _, s := range sentences {
		n := len([]rune(s))
		totalRunes += n
		if n > 35 {
			longCount++
		}
		if n <= 8 {
			shortCount++
		}
	}
	if longCount >= 3 {
		warnings = append(warnings, fmt.Sprintf("有 %d 句超过 35 字，一个气口念不完，建议在逗号处断句。", longCount))
	}
	if len(sentences) >= 6 && shortCount >= len(sentences)/2 {
		warnings = append(warnings, "电报体：过半句子≤8 字、一句一动作，念起来像清单不像人说话；合并成有语气词和连接的完整口语句。")
	}
	if len(sentences) >= 6 && !spokenVoiceRe.MatchString(clean) {
		warnings = append(warnings, "缺少真人语气：没有语气词（你看/说白了/其实/哎/嘛）或现场问答，建议加入口头连接与员工/客人对话来回。")
	}
	for _, phrase := range []string{"综上所述", "值得注意的是", "在当今时代", "不仅如此", "显著提升", "充分利用", "进行操作", "接下来我们将", "赋能", "抓手", "闭环打法"} {
		if strings.Contains(clean, phrase) {
			warnings = append(warnings, fmt.Sprintf("书面腔：「%s」建议改成口语表达。", phrase))
		}
	}
	structureCount := 0
	for _, word := range []string{"首先", "其次", "最后", "总而言之"} {
		structureCount += strings.Count(clean, word)
	}
	if structureCount >= 2 {
		warnings = append(warnings, "结构词（首先/其次/最后）偏多，读起来像报告，换成自然衔接。")
	}
	if totalSec, ok := spokenLabeledSeconds(text); ok && totalRunes > 0 {
		estimated := float64(totalRunes) / 4.5
		if estimated > float64(totalSec)*1.35 || estimated < float64(totalSec)*0.6 {
			warnings = append(warnings, fmt.Sprintf("时长与字数不匹配：正文约 %d 字，按 4.5 字/秒约需 %.0f 秒，但标注总时长 %d 秒；调整秒数或增删内容。", totalRunes, estimated, totalSec))
		}
	}
	return warnings
}

var spokenLabelRe = regexp.MustCompile(`\(\s*\d+\s*-\s*\d+\s*s\s*\)`)
var spokenVoiceRe = regexp.MustCompile(`你看|说白了|其实|我跟你说|哎|嘛|呢|吧|啊|对不对|是不是|你说|我问|客人|员工`)

// spokenLabeledSeconds sums the (a-bs) segment labels to a total duration.
func spokenLabeledSeconds(text string) (int, bool) {
	matches := regexp.MustCompile(`\(\s*(\d+)\s*-\s*(\d+)\s*s\s*\)`).FindAllStringSubmatch(text, -1)
	if len(matches) == 0 {
		return 0, false
	}
	maxEnd := 0
	for _, m := range matches {
		end, _ := strconv.Atoi(m[2])
		if end > maxEnd {
			maxEnd = end
		}
	}
	return maxEnd, true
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
