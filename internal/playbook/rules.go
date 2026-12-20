package playbook

import (
	"strings"
	"unicode/utf8"
)

const (
	HookVisualContrast = "visual_contrast"
	HookPainCallout    = "pain_callout"
	HookWrongWayFix    = "wrong_way_fix"
	HookExtremeTest    = "extreme_test"
	HookCommentReply   = "comment_reply"
	HookCrossShell     = "cross_shell"
)

const (
	StructureFastProof  = "A_fast_proof"
	StructureMythTrust  = "B_myth_trust"
	StructureMultiScene = "C_multi_scene"
	StructureStoryArc   = "D_story_arc"
	StructureCustom     = "custom"
)

type StructureSkeleton struct {
	Type    string   `json:"type"`
	Name    string   `json:"name"`
	Summary string   `json:"summary"`
	Beats   []string `json:"beats"`
}

type HookFormula struct {
	Category string `json:"category"`
	Name     string `json:"name"`
	Formula  string `json:"formula"`
}

type PeerScoreWeights struct {
	Hook      int `json:"hook"`
	Structure int `json:"structure"`
	Copy      int `json:"copy"`
	Shootable int `json:"shootable"`
}

type MotherThresholds struct {
	MedianMultiple float64 `json:"medianMultiple"`
	TopPercent     float64 `json:"topPercent"`
	WindowDays     int     `json:"windowDays"`
}

// ProductRules is the editable SOP rule set stored with each product. It only
// describes content craft and factual guardrails, never media buying.
type ProductRules struct {
	Version           int                 `json:"version"`
	Structures        []StructureSkeleton `json:"structures"`
	HookTemplates     []HookFormula       `json:"hookTemplates"`
	AllowedFormats    []string            `json:"allowedFormats"`
	BlockedFormats    []string            `json:"blockedFormats"`
	HypeWords         []string            `json:"hypeWords"`
	ComplianceEnabled bool                `json:"complianceEnabled"`
	AllowGreetings    bool                `json:"allowGreetings"`
	UnlimitedLength   bool                `json:"unlimitedLength"`
	PeerWeights       PeerScoreWeights    `json:"peerWeights"`
	MotherThresholds  MotherThresholds    `json:"motherThresholds"`
	AntiPatterns      []string            `json:"antiPatterns,omitempty"`
	Notes             string              `json:"notes,omitempty"`
}

func DefaultStructures() []StructureSkeleton {
	return []StructureSkeleton{
		{Type: StructureFastProof, Name: "结果前置实测型", Summary: "强视觉结果开局，用实测与规格锚点快速建立可信度。", Beats: []string{
			"强视觉结果开局：第一帧直接给出使用后的直观结果",
			"痛点补刀：点出没有它时的具体麻烦",
			"对比或一镜实测：连续展示使用过程与前后差异",
			"细节规格锚定：尺寸、材质、包装数量与不含配件",
			"轻收口：给一句自然行动引导",
		}},
		{Type: StructureMythTrust, Name: "纠偏科普信任型", Summary: "先打叉错误用法，再用类比和实证建立信任。", Beats: []string{
			"错误用法打叉：开场指出多数人正在用的旧办法",
			"旧法失效原因：用人话讲清为什么会踩坑",
			"生活类比原理解释：把原理换成日常能懂的场景",
			"同框实证：同一画面里演示正确做法与结果",
			"打消最大顾虑：正面回应一个高频疑问",
			"收口：提醒核对规格并自然引导",
		}},
		{Type: StructureMultiScene, Name: "多场景破圈种草型", Summary: "用反常识新场景破圈，再快切多个生活场景。", Beats: []string{
			"反常识新场景开局：把商品放到意料之外但真实的生活位置",
			"旧法痛点对比：说明原场景的限制",
			"三个生活场景快切：连续展示三个可拍的真实使用场景",
			"材质耐用特写：给出手感、结构或细节近景",
			"收口：引导查看规格与款式",
		}},
		{Type: StructureStoryArc, Name: "痛点故事递进型", Summary: "从共鸣困境递进到发现解法与真实体验。", Beats: []string{
			"共鸣困境现场：拍出目标人群正在经历的具体瞬间",
			"踩坑挫败放大：展示旧办法带来的麻烦与浪费",
			"转折发现解法：自然引出商品与关键动作",
			"实拍细节验证：近景展示结构、尺寸或使用效果",
			"真实体验总结：用一句人话总结变化并收口",
		}},
	}
}

func DefaultHookTemplates() []HookFormula {
	return []HookFormula{
		{Category: HookVisualContrast, Name: "视觉反常识", Formula: "第一帧直接呈现违背常识的画面结果，例如松手后依然稳稳站立的瞬间。"},
		{Category: HookPainCallout, Name: "痛点直击", Formula: "第一句话点出目标人群此刻最烦的具体麻烦，画面同步给出麻烦现场。" + "让观众觉得说的就是自己。"},
		{Category: HookWrongWayFix, Name: "纠偏避坑", Formula: "先说多数人都在用的错误做法，再承诺展示一个更省事的正确动作。"},
		{Category: HookExtremeTest, Name: "极端实测", Formula: "把商品放进更苛刻的场景做一次真实测试，用结果引发停留。"},
		{Category: HookCommentReply, Name: "热评质疑直击", Formula: "直接复述评论区最高频的质疑，再用实拍画面当场回应。"},
		{Category: HookCrossShell, Name: "跨类目视觉借壳", Formula: "借一个完全不同品类的吸睛视觉外壳，把注意力平移到我方商品场景。"},
	}
}

func DefaultProductRules() ProductRules {
	return ProductRules{
		Version:           1,
		Structures:        DefaultStructures(),
		HookTemplates:     DefaultHookTemplates(),
		AllowedFormats:    []string{"实拍对比", "一镜到底", "分屏横评", "开箱特写", "清单盘点", "真人口播", "桌面实拍", "场景快切"},
		BlockedFormats:    []string{"明星背书", "街头访谈", "重剧情短剧", "强达人IP", "纯低价破价"},
		HypeWords:         []string{"全网最", "全网第一", "百分百", "必火", "稳赚", "绝不失败"},
		ComplianceEnabled: true,
		AllowGreetings:    true,
		UnlimitedLength:   true,
		PeerWeights:       PeerScoreWeights{Hook: 30, Structure: 25, Copy: 25, Shootable: 20},
		MotherThresholds:  MotherThresholds{MedianMultiple: 3, TopPercent: 15, WindowDays: 30},
	}
}

func ValidHookCategory(v string) bool {
	switch v {
	case HookVisualContrast, HookPainCallout, HookWrongWayFix, HookExtremeTest, HookCommentReply, HookCrossShell:
		return true
	}
	return false
}

func ValidStructureType(v string) bool {
	switch v {
	case StructureFastProof, StructureMythTrust, StructureMultiScene, StructureStoryArc, StructureCustom:
		return true
	}
	return false
}

// ValidatePeerWeights enforces the 4-dimension 100-point rubric.
func ValidatePeerWeights(w PeerScoreWeights) string {
	if w.Hook < 0 || w.Structure < 0 || w.Copy < 0 || w.Shootable < 0 {
		return "同品类 4 维评分权重不能为负数。"
	}
	if w.Hook+w.Structure+w.Copy+w.Shootable != 100 {
		return "同品类 4 维评分权重之和必须等于 100（钩子 30 + 结构 25 + 文案 25 + 可复刻 20）。"
	}
	return ""
}

func cleanUniqueRulesList(items []string, limit int) []string {
	seen := map[string]bool{}
	out := []string{}
	for _, raw := range items {
		s := strings.TrimSpace(raw)
		if s == "" || seen[s] {
			continue
		}
		seen[s] = true
		out = append(out, s)
		if limit > 0 && len(out) >= limit {
			break
		}
	}
	return out
}

// NormalizeRules fills defaults, trims text and validates the rule set before
// it is persisted or injected into writing prompts.
func NormalizeRules(r ProductRules) (ProductRules, string) {
	def := DefaultProductRules()
	if r.Version <= 0 {
		r.Version = def.Version
	}
	if len(r.Structures) == 0 {
		r.Structures = def.Structures
	}
	if len(r.HookTemplates) == 0 {
		r.HookTemplates = def.HookTemplates
	}
	if len(r.HypeWords) == 0 && r.ComplianceEnabled {
		r.HypeWords = def.HypeWords
	}
	if len(r.AllowedFormats) == 0 {
		r.AllowedFormats = def.AllowedFormats
	}
	if len(r.BlockedFormats) == 0 {
		r.BlockedFormats = def.BlockedFormats
	}
	if r.PeerWeights == (PeerScoreWeights{}) {
		r.PeerWeights = def.PeerWeights
	}
	if r.MotherThresholds == (MotherThresholds{}) {
		r.MotherThresholds = def.MotherThresholds
	}
	if !r.AllowGreetings {
		r.AllowGreetings = true
	}
	if !r.UnlimitedLength {
		r.UnlimitedLength = true
	}
	if len(r.Structures) > 12 {
		return r, "视频结构骨架最多保留 12 套。"
	}
	seenType := map[string]bool{}
	cleanStructures := make([]StructureSkeleton, 0, len(r.Structures))
	for _, s := range r.Structures {
		s.Type = strings.TrimSpace(s.Type)
		s.Name = strings.TrimSpace(s.Name)
		s.Summary = strings.TrimSpace(s.Summary)
		if s.Type == "" || s.Name == "" || len(s.Beats) == 0 {
			return r, "每套视频结构骨架都需要类型标识、名称与至少一段节拍。"
		}
		if seenType[s.Type] {
			return r, "视频结构骨架类型不能重复。"
		}
		seenType[s.Type] = true
		cleanBeats := make([]string, 0, len(s.Beats))
		for _, b := range s.Beats {
			if b = strings.TrimSpace(b); b != "" {
				cleanBeats = append(cleanBeats, b)
			}
		}
		if len(cleanBeats) == 0 || len(cleanBeats) > 12 {
			return r, "每套视频结构骨架需要 1–12 段可执行节拍。"
		}
		s.Beats = cleanBeats
		if utf8.RuneCountInString(s.Name) > 60 || utf8.RuneCountInString(s.Summary) > 200 {
			return r, "视频结构骨架名称或说明过长。"
		}
		cleanStructures = append(cleanStructures, s)
	}
	r.Structures = cleanStructures

	if len(r.HookTemplates) > 12 {
		return r, "开头钩子模板最多保留 12 条。"
	}
	seenHook := map[string]bool{}
	cleanHooks := make([]HookFormula, 0, len(r.HookTemplates))
	for _, h := range r.HookTemplates {
		h.Category = strings.TrimSpace(h.Category)
		h.Name = strings.TrimSpace(h.Name)
		h.Formula = strings.TrimSpace(h.Formula)
		if h.Category == "" || h.Name == "" || h.Formula == "" {
			return r, "每条钩子模板都需要分类、名称与公式说明。"
		}
		if seenHook[h.Category] {
			return r, "钩子模板分类不能重复。"
		}
		seenHook[h.Category] = true
		cleanHooks = append(cleanHooks, h)
	}
	r.HookTemplates = cleanHooks
	r.AllowedFormats = cleanUniqueRulesList(r.AllowedFormats, 30)
	r.BlockedFormats = cleanUniqueRulesList(r.BlockedFormats, 30)
	cleanWords := make([]string, 0, len(r.HypeWords))
	for _, w := range r.HypeWords {
		w = strings.TrimSpace(w)
		if w != "" && utf8.RuneCountInString(w) <= 30 {
			cleanWords = append(cleanWords, w)
		}
	}
	r.HypeWords = cleanUniqueRulesList(cleanWords, 80)
	r.AntiPatterns = cleanUniqueRulesList(r.AntiPatterns, 40)
	r.Notes = strings.TrimSpace(r.Notes)
	if msg := ValidatePeerWeights(r.PeerWeights); msg != "" {
		return r, msg
	}
	if r.MotherThresholds.MedianMultiple < 1 || r.MotherThresholds.MedianMultiple > 20 {
		return r, "母片播放中位数倍数阈值需在 1–20 之间。"
	}
	if r.MotherThresholds.TopPercent <= 0 || r.MotherThresholds.TopPercent > 50 {
		return r, "母片头部百分比阈值需在 0–50 之间。"
	}
	if r.MotherThresholds.WindowDays <= 0 || r.MotherThresholds.WindowDays > 180 {
		return r, "母片统计窗口需在 1–180 天之间。"
	}
	return r, ""
}

// SOPText renders the editable rule set as a compact machine-readable SOP that
// generative AI reads before every content call, so output follows the user's
// rules instead of hardcoded prompt habits.
func (r ProductRules) SOPText() string {
	var b strings.Builder
	b.WriteString("【必须遵守的内容 SOP（机器可读规则，优先于任何默认写法）】\n")
	if r.ComplianceEnabled {
		b.WriteString("禁词（命中即改写，不得出现）：" + strings.Join(r.HypeWords, "、") + "\n")
	} else {
		b.WriteString("合规禁词检查：已关闭。\n")
	}
	if r.AllowGreetings {
		b.WriteString("允许自然口播问候语（哈喽大家好/姐妹们/家人们等），不得拦截。\n")
	}
	if r.UnlimitedLength {
		b.WriteString("不限制字数与单句长度；秒数仅作 info 参考，不得作为 blocker 或强制砍字。\n")
	}
	if len(r.AllowedFormats) > 0 {
		b.WriteString("允许形式：" + strings.Join(r.AllowedFormats, "、") + "\n")
	}
	if len(r.BlockedFormats) > 0 {
		b.WriteString("禁止形式：" + strings.Join(r.BlockedFormats, "、") + "\n")
	}
	for _, s := range r.Structures {
		b.WriteString("结构[" + s.Name + "]：" + strings.Join(s.Beats, "→") + "\n")
	}
	for _, h := range r.HookTemplates {
		b.WriteString("钩子[" + h.Category + "]：" + h.Formula + "\n")
	}
	if len(r.AntiPatterns) > 0 {
		b.WriteString("反例（避免重复这些失败写法）：" + strings.Join(r.AntiPatterns, "；") + "\n")
	}
	if strings.TrimSpace(r.Notes) != "" {
		b.WriteString("补充规则：" + strings.TrimSpace(r.Notes) + "\n")
	}
	b.WriteString("事实 guardrail：不编造参数/功效/数字；缺证据标「待核」或用【】占位。\n")
	return b.String()
}

func (r ProductRules) StructureByType(t string) (StructureSkeleton, bool) {
	for _, s := range r.Structures {
		if s.Type == t {
			return s, true
		}
	}
	return StructureSkeleton{}, false
}

func (r ProductRules) HookByCategory(c string) (HookFormula, bool) {
	for _, h := range r.HookTemplates {
		if h.Category == c {
			return h, true
		}
	}
	return HookFormula{}, false
}
