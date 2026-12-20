package playbook

import (
	"fmt"
	"math"
	"strings"
	"unicode"
	"unicode/utf8"
)

const (
	StageHook    = "hook"
	StageProblem = "problem"
	StageDemo    = "demo"
	StageProof   = "proof"
	StageScene   = "scene"
	StageCTA     = "cta"
)

var validStages = map[string]bool{
	StageHook: true, StageProblem: true, StageDemo: true,
	StageProof: true, StageScene: true, StageCTA: true,
}

type Shot struct {
	Index       int      `json:"index"`
	Stage       string   `json:"stage"`
	DurationSec float64  `json:"durationSec"`
	Visual      string   `json:"visual"`
	Spoken      string   `json:"spoken"`
	SpokenZh    string   `json:"spokenZh,omitempty"`
	Subtitle    string   `json:"subtitle"`
	Audio       string   `json:"audio"`
	ProofNote   string   `json:"proofNote"`
	ActionSec   float64  `json:"actionSec"`
	FactKeys    []string `json:"factKeys"`
}

type ShotScript struct {
	Title          string  `json:"title"`
	Language       string  `json:"language"` // zh | en | es
	TargetPace     float64 `json:"targetPace"`
	VariantType    string  `json:"variantType"` // original | hook_variant | angle_variant | format_variant
	Audience       string  `json:"audience"`
	Motive         string  `json:"motive"`
	SellingPoint   string  `json:"sellingPoint"`
	TestVariable   string  `json:"testVariable"`
	CTA            string  `json:"cta"`
	ComplianceNote string  `json:"complianceNote"`
	Shots          []Shot  `json:"shots"`
}

type ShotBudgetRow struct {
	Index              int      `json:"index"`
	Stage              string   `json:"stage"`
	StartSec           float64  `json:"startSec"`
	EndSec             float64  `json:"endSec"`
	DurationSec        float64  `json:"durationSec"`
	SpokenUnits        int      `json:"spokenUnits"`
	UnitLabel          string   `json:"unitLabel"`
	EstimatedSpokenSec float64  `json:"estimatedSpokenSec"`
	ActionSec          float64  `json:"actionSec"`
	RemainingVisualSec float64  `json:"remainingVisualSec"`
	RemainingTask      string   `json:"remainingTask"`
	Warnings           []string `json:"warnings"`
}

type AuditIssue struct {
	Code      string `json:"code"`
	ShotIndex int    `json:"shotIndex,omitempty"`
	Message   string `json:"message"`
}

type ScriptAudit struct {
	Passed            bool            `json:"passed"`
	Language          string          `json:"language"`
	TargetPace        float64         `json:"targetPace"`
	TotalDurationSec  float64         `json:"totalDurationSec"`
	TotalSpokenSec    float64         `json:"totalSpokenSec"`
	TotalRemainingSec float64         `json:"totalRemainingSec"`
	Rows              []ShotBudgetRow `json:"rows"`
	Issues            []string        `json:"issues"`
	Blockers          []AuditIssue    `json:"blockers"`
	Info              []string        `json:"info"`
}

func DefaultPace(lang string) float64 {
	switch strings.ToLower(strings.TrimSpace(lang)) {
	case "en", "es":
		return 145 // words per minute
	default:
		return 240 // Chinese characters per minute (~4.0 chars/sec)
	}
}

func NormalizeScript(s ShotScript) (ShotScript, string) {
	s.Title = strings.TrimSpace(s.Title)
	s.Language = strings.ToLower(strings.TrimSpace(s.Language))
	if s.Language != "en" && s.Language != "es" {
		s.Language = "zh"
	}
	if s.TargetPace <= 0 {
		s.TargetPace = DefaultPace(s.Language)
	}
	if s.TargetPace < 60 || s.TargetPace > 420 {
		return s, "口播目标语速超出合理范围（60–420 词或字/分钟）。"
	}
	s.VariantType = strings.TrimSpace(s.VariantType)
	if s.VariantType == "" {
		s.VariantType = "original"
	}
	s.Audience = strings.TrimSpace(s.Audience)
	s.Motive = strings.TrimSpace(s.Motive)
	s.SellingPoint = strings.TrimSpace(s.SellingPoint)
	s.TestVariable = strings.TrimSpace(s.TestVariable)
	s.CTA = strings.TrimSpace(s.CTA)
	s.ComplianceNote = strings.TrimSpace(s.ComplianceNote)

	if len(s.Shots) > 30 {
		return s, "单条脚本最多包含 30 个镜头。"
	}
	cleaned := make([]Shot, 0, len(s.Shots))
	for i, sh := range s.Shots {
		sh.Index = i + 1
		sh.Stage = strings.ToLower(strings.TrimSpace(sh.Stage))
		if !validStages[sh.Stage] {
			sh.Stage = StageDemo
		}
		if sh.DurationSec < 0 {
			sh.DurationSec = 0
		}
		if sh.ActionSec < 0 {
			sh.ActionSec = 0
		}
		sh.Visual = strings.TrimSpace(sh.Visual)
		sh.Spoken = strings.TrimSpace(sh.Spoken)
		sh.SpokenZh = strings.TrimSpace(sh.SpokenZh)
		sh.Subtitle = strings.TrimSpace(sh.Subtitle)
		sh.Audio = strings.TrimSpace(sh.Audio)
		sh.ProofNote = strings.TrimSpace(sh.ProofNote)
		if sh.FactKeys == nil {
			sh.FactKeys = []string{}
		}
		cleaned = append(cleaned, sh)
	}
	s.Shots = cleaned
	return s, ""
}

func countSpokenUnits(text, lang string) (int, string) {
	trimmed := strings.TrimSpace(text)
	if trimmed == "" {
		if lang == "en" || lang == "es" {
			return 0, "词"
		}
		return 0, "字"
	}
	if lang == "en" || lang == "es" {
		return len(strings.Fields(trimmed)), "词"
	}
	count := 0
	for _, r := range trimmed {
		if unicode.IsLetter(r) || unicode.IsNumber(r) {
			count++
		}
	}
	return count, "字"
}

func round1(v float64) float64 {
	return math.Round(v*10) / 10
}

func resolveRules(rules []ProductRules) ProductRules {
	if len(rules) > 0 {
		if norm, problem := NormalizeRules(rules[0]); problem == "" {
			return norm
		}
	}
	return DefaultProductRules()
}

func shotText(sh Shot) string {
	return strings.Join([]string{sh.Visual, sh.Spoken, sh.SpokenZh, sh.Subtitle, sh.ProofNote}, " ")
}

func isBlankVisual(visual string) bool {
	v := strings.TrimSpace(visual)
	if v == "" {
		return true
	}
	switch v {
	case "空镜", "空镜头", "无", "待补", "待补充", "画面待定", "TBD":
		return true
	}
	return utf8.RuneCountInString(v) < 2
}

func excludedNegated(text string) bool {
	for _, token := range []string{"不含", "不包含", "不附赠", "不赠送", "不送", "另购", "单独购买", "需自备", "请自备"} {
		if strings.Contains(text, token) {
			return true
		}
	}
	return false
}

func excludedKeywords(value string) []string {
	clean := value
	for _, token := range []string{"不包含", "不含", "不附赠", "不赠送", "不送", "需自备", "请自备", "单独购买", "另购", "自备", "注意", "提示", "包装内", "包装"} {
		clean = strings.ReplaceAll(clean, token, " ")
	}
	parts := strings.FieldsFunc(clean, func(r rune) bool {
		return unicode.IsSpace(r) || strings.ContainsRune("，,。.；;、/|（）()【】[]：:", r)
	})
	out := []string{}
	seen := map[string]bool{}
	for _, p := range parts {
		p = strings.TrimSpace(p)
		if utf8.RuneCountInString(p) < 2 || seen[p] {
			continue
		}
		seen[p] = true
		out = append(out, p)
	}
	return out
}

func factConflict(text string, sh Shot, facts map[string]Fact) string {
	for _, fk := range sh.FactKeys {
		f, ok := facts[fk]
		if !ok || f.Status == StatusUnknown || f.Status == StatusAssumed || strings.TrimSpace(f.Value) == "" {
			def, _ := FieldOf(fk)
			label := def.Label
			if label == "" {
				label = fk
			}
			return "把待确认或缺失事实写成确定结论：" + label
		}
		val := strings.TrimSpace(f.Value)
		if utf8.RuneCountInString(val) >= 2 {
			for _, neg := range []string{"不是" + val, "并非" + val, "而不是" + val} {
				if strings.Contains(text, neg) {
					return "与已确认事实冲突：" + val
				}
			}
		}
	}
	return ""
}

func sameShotBody(a, b Shot) []string {
	diffs := []string{}
	if a.Stage != b.Stage {
		diffs = append(diffs, "stage")
	}
	if round1(a.DurationSec) != round1(b.DurationSec) {
		diffs = append(diffs, "durationSec")
	}
	if a.Visual != b.Visual {
		diffs = append(diffs, "visual")
	}
	if a.Spoken != b.Spoken {
		diffs = append(diffs, "spoken")
	}
	if a.SpokenZh != b.SpokenZh {
		diffs = append(diffs, "spokenZh")
	}
	if a.Subtitle != b.Subtitle {
		diffs = append(diffs, "subtitle")
	}
	if a.Audio != b.Audio {
		diffs = append(diffs, "audio")
	}
	if a.ProofNote != b.ProofNote {
		diffs = append(diffs, "proofNote")
	}
	if round1(a.ActionSec) != round1(b.ActionSec) {
		diffs = append(diffs, "actionSec")
	}
	if strings.Join(a.FactKeys, ",") != strings.Join(b.FactKeys, ",") {
		diffs = append(diffs, "factKeys")
	}
	return diffs
}

// AuditVariantLock enforces the control-variable rule: shots from #2 onward
// must stay identical to the proven mother script; only shot #1 may change.
func AuditVariantLock(motherShots, variantShots []Shot) []AuditIssue {
	issues := []AuditIssue{}
	if len(motherShots) < 2 {
		return issues
	}
	if len(variantShots) < len(motherShots) {
		for i := len(variantShots) + 1; i <= len(motherShots); i++ {
			issues = append(issues, AuditIssue{
				Code: "variant_body_drift", ShotIndex: i,
				Message: fmt.Sprintf("第 %d 镜：变体缺少母片后段镜头", i),
			})
		}
	}
	if len(variantShots) > len(motherShots) {
		for i := len(motherShots) + 1; i <= len(variantShots); i++ {
			issues = append(issues, AuditIssue{
				Code: "variant_body_drift", ShotIndex: i,
				Message: fmt.Sprintf("第 %d 镜：变体不得追加母片之外的镜头", i),
			})
		}
	}
	limit := len(motherShots)
	if len(variantShots) < limit {
		limit = len(variantShots)
	}
	for i := 1; i < limit; i++ {
		if diffs := sameShotBody(motherShots[i], variantShots[i]); len(diffs) > 0 {
			issues = append(issues, AuditIssue{
				Code: "variant_body_drift", ShotIndex: i + 1,
				Message: fmt.Sprintf("第 %d 镜：变体后段与母片不一致（%s 被改动）", i+1, strings.Join(diffs, "、")),
			})
		}
	}
	return issues
}

// AuditScript checks only the five hard guardrails. Spoken duration is shown
// as gentle info-level reference and never blocks saving or forces trimming.
func AuditScript(s ShotScript, facts map[string]Fact, rules ...ProductRules) ScriptAudit {
	return auditScriptInternal(s, nil, facts, resolveRules(rules))
}

// AuditScriptWithMother runs the standard audit plus the variant body lock.
func AuditScriptWithMother(s ShotScript, mother *ShotScript, facts map[string]Fact, rules ...ProductRules) ScriptAudit {
	return auditScriptInternal(s, mother, facts, resolveRules(rules))
}

func auditScriptInternal(s ShotScript, mother *ShotScript, facts map[string]Fact, rule ProductRules) ScriptAudit {
	s, _ = NormalizeScript(s)
	out := ScriptAudit{
		Language:   s.Language,
		TargetPace: s.TargetPace,
		Rows:       make([]ShotBudgetRow, 0, len(s.Shots)),
		Issues:     []string{},
		Blockers:   []AuditIssue{},
		Info:       []string{},
	}
	addBlocker := func(code string, shot int, msg string) {
		out.Blockers = append(out.Blockers, AuditIssue{Code: code, ShotIndex: shot, Message: msg})
		if shot > 0 {
			out.Issues = append(out.Issues, fmt.Sprintf("第 %d 镜：%s", shot, msg))
		} else {
			out.Issues = append(out.Issues, msg)
		}
	}
	if len(s.Shots) == 0 {
		addBlocker("empty_visual", 0, "脚本还没有分镜，请至少添加 1 个具备具体可拍画面的镜头。")
		out.Passed = false
		return out
	}

	builtinHype := []string{"爆款", "必火", "一定出单", "百分百", "100%", "稳赚", "全网最"}
	hypeWords := rule.HypeWords
	if rule.ComplianceEnabled {
		_ = builtinHype
	} else {
		hypeWords = nil
	}

	var cursor float64
	for i, sh := range s.Shots {
		units, unitLabel := countSpokenUnits(sh.Spoken, s.Language)
		estSec := round1(float64(units) / s.TargetPace * 60.0)
		remSec := round1(sh.DurationSec - estSec)
		infos := []string{}
		if units > 0 {
			infos = append(infos, fmt.Sprintf("参考朗读约 %.1fs（仅提示，不限制字数与定时长）", estSec))
		}
		if sh.DurationSec <= 0 {
			infos = append(infos, "镜头时长未填写，可在分镜表补充参考时长")
		}
		if i == 0 && sh.DurationSec > 4.5 {
			infos = append(infos, "首镜钩子建议控制在 2–3.5 秒内，便于快速抓停")
		}

		if isBlankVisual(sh.Visual) {
			addBlocker("empty_visual", sh.Index, "缺少具体可拍画面，空镜头无法执行。")
		}

		text := shotText(sh)
		if rule.ComplianceEnabled {
			for _, w := range hypeWords {
				if w != "" && strings.Contains(text, w) {
					addBlocker("compliance_hype", sh.Index, "命中夸大违规词："+w)
					break
				}
			}
		}

		if msg := factConflict(text, sh, facts); msg != "" {
			addBlocker("fact_unverified_or_conflict", sh.Index, msg)
		}
		for _, fk := range sh.FactKeys {
			if f, ok := facts[fk]; ok && f.Status == StatusAssumed && !strings.Contains(text, "待确认") {
				// assumed facts already blocked above; keep this branch explicit for future statuses.
				_ = f
			}
		}

		if excluded, ok := facts["excluded"]; ok && strings.TrimSpace(excluded.Value) != "" {
			unique := []string{}
			seenKw := map[string]bool{}
			for _, kw := range excludedKeywords(excluded.Value) {
				if !seenKw[kw] {
					seenKw[kw] = true
					unique = append(unique, kw)
				}
			}
			for _, kw := range unique {
				if strings.Contains(text, kw) && !excludedNegated(text) {
					addBlocker("excluded_missing_notice", sh.Index, "出现不包含配件「"+kw+"」但未标明不含/另购。")
					break
				}
			}
		}

		task := sh.ProofNote
		if task == "" {
			if remSec > 0.4 {
				task = sh.Visual
			} else {
				task = "口播与镜头时长接近，可自行保留停顿空间"
			}
		}
		row := ShotBudgetRow{
			Index:              sh.Index,
			Stage:              sh.Stage,
			StartSec:           round1(cursor),
			EndSec:             round1(cursor + sh.DurationSec),
			DurationSec:        round1(sh.DurationSec),
			SpokenUnits:        units,
			UnitLabel:          unitLabel,
			EstimatedSpokenSec: estSec,
			ActionSec:          round1(sh.ActionSec),
			RemainingVisualSec: remSec,
			RemainingTask:      task,
			Warnings:           infos,
		}
		out.Rows = append(out.Rows, row)
		for _, info := range infos {
			out.Info = append(out.Info, fmt.Sprintf("第 %d 镜：%s", sh.Index, info))
		}
		cursor += sh.DurationSec
		out.TotalSpokenSec += estSec
	}

	if mother != nil {
		drift := AuditVariantLock(mother.Shots, s.Shots)
		for _, issue := range drift {
			addBlocker(issue.Code, issue.ShotIndex, strings.TrimPrefix(issue.Message, fmt.Sprintf("第 %d 镜：", issue.ShotIndex)))
		}
	}

	out.TotalDurationSec = round1(cursor)
	out.TotalSpokenSec = round1(out.TotalSpokenSec)
	out.TotalRemainingSec = round1(out.TotalDurationSec - out.TotalSpokenSec)
	out.Passed = len(out.Issues) == 0
	return out
}

// RenderScriptMarkdown formats a shot script and its reference spoken-time
// table as clean Markdown for shooting handoff and final export.
func RenderScriptMarkdown(s ShotScript, audit ScriptAudit) string {
	var b strings.Builder
	fmt.Fprintf(&b, "# %s\n\n", s.Title)
	if s.Audience != "" || s.SellingPoint != "" {
		fmt.Fprintf(&b, "- 目标人群：%s\n- 核心动机：%s\n- 核心卖点：%s\n", s.Audience, s.Motive, s.SellingPoint)
	}
	if s.TestVariable != "" {
		fmt.Fprintf(&b, "- 测试变量：%s\n", s.TestVariable)
	}
	if s.ComplianceNote != "" {
		fmt.Fprintf(&b, "- 事实与合规提醒：%s\n", s.ComplianceNote)
	}
	b.WriteString("\n## 分镜与口播正文\n\n")
	for i, sh := range s.Shots {
		fmt.Fprintf(&b, "### 第 %d 镜", sh.Index)
		if i < len(audit.Rows) {
			row := audit.Rows[i]
			fmt.Fprintf(&b, "（%.1fs–%.1fs｜%s）", row.StartSec, row.EndSec, sh.Stage)
		} else {
			fmt.Fprintf(&b, "（%s）", sh.Stage)
		}
		b.WriteString("\n")
		if sh.Visual != "" {
			fmt.Fprintf(&b, "- 画面动作：%s\n", sh.Visual)
		}
		if sh.Spoken != "" {
			fmt.Fprintf(&b, "- 口播：%s\n", sh.Spoken)
		}
		if sh.SpokenZh != "" {
			fmt.Fprintf(&b, "- 中文对照：%s\n", sh.SpokenZh)
		}
		if sh.Subtitle != "" {
			fmt.Fprintf(&b, "- 屏幕花字：%s\n", sh.Subtitle)
		}
		if sh.ProofNote != "" {
			fmt.Fprintf(&b, "- 视觉证明：%s\n", sh.ProofNote)
		}
		if sh.Audio != "" {
			fmt.Fprintf(&b, "- 声音设计：%s\n", sh.Audio)
		}
		b.WriteString("\n")
	}
	b.WriteString("## 逐镜参考朗读秒数（仅提示，不限字数）\n\n")
	b.WriteString("| 镜头 | 时段 | 时长 | 口播量 | 参考朗读 | 剩余画面 | 剩余画面任务 |\n")
	b.WriteString("|---|---|---:|---:|---:|---:|---|\n")
	for _, r := range audit.Rows {
		fmt.Fprintf(&b, "| #%d (%s) | %.1f–%.1fs | %.1fs | %d%s | 约 %.1fs | %.1fs | %s |\n",
			r.Index, r.Stage, r.StartSec, r.EndSec, r.DurationSec, r.SpokenUnits, r.UnitLabel,
			r.EstimatedSpokenSec, r.RemainingVisualSec, strings.ReplaceAll(r.RemainingTask, "|", "/"))
	}
	return b.String()
}
