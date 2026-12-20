package playbook

import (
	"strings"
	"unicode/utf8"
)

// Idea is one row of the content matrix. Angle answers "what reason do we
// persuade with"; Format answers "how is it shown". They must not be merged.
type Idea struct {
	Audience     string   `json:"audience"`
	Scene        string   `json:"scene"`
	Need         string   `json:"need"`
	Motive       string   `json:"motive"`
	SellingPoint string   `json:"sellingPoint"`
	Angle        string   `json:"angle"`
	HookType     string   `json:"hookType"`
	FirstFrame   string   `json:"firstFrame"`
	StayReason   string   `json:"stayReason"`
	Curiosity    string   `json:"curiosity"`
	Payoff       string   `json:"payoff"`
	Proof        string   `json:"proof"`
	Format       string   `json:"format"`
	CTA          string   `json:"cta"`
	Difficulty   string   `json:"difficulty"`
	TestGoal     string   `json:"testGoal"`
	Risk         string   `json:"risk"`
	FactKeys     []string `json:"factKeys"`
}

type Scores struct {
	Audience    *int `json:"audience"`
	Hook        *int `json:"hook"`
	Proof       *int `json:"proof"`
	Purchase    *int `json:"purchase"`
	Feasibility *int `json:"feasibility"`
}

func (s Scores) all() []*int {
	return []*int{s.Audience, s.Hook, s.Proof, s.Purchase, s.Feasibility}
}

const (
	PriorityP1       = "P1"
	PriorityP2       = "P2"
	PriorityRedo     = "redo"
	PriorityVetoed   = "vetoed"
	PriorityUnscored = "unscored"
)

type Verdict struct {
	Total    *int     `json:"total"`
	Priority string   `json:"priority"`
	Issues   []string `json:"issues"`
}

type textField struct {
	label string
	value *string
	max   int
}

func (i *Idea) fields() []textField {
	return []textField{
		{"目标人群", &i.Audience, 80}, {"使用场景", &i.Scene, 120}, {"用户需求", &i.Need, 120},
		{"购买动机", &i.Motive, 120}, {"核心卖点", &i.SellingPoint, 120}, {"内容切入角度", &i.Angle, 60},
		{"钩子机制", &i.HookType, 30}, {"第一镜画面", &i.FirstFrame, 160}, {"停留原因", &i.StayReason, 120},
		{"继续观看动机", &i.Curiosity, 120}, {"后续承接", &i.Payoff, 160}, {"价值证明方式", &i.Proof, 160},
		{"视频表现形式", &i.Format, 30}, {"购买引导", &i.CTA, 80}, {"拍摄难度", &i.Difficulty, 20},
		{"测试目标", &i.TestGoal, 120}, {"商品事实 / 宣传风险", &i.Risk, 200},
	}
}

// Required parts answer the six hook questions plus the purchase reason;
// without them a score would rate an idea nobody can shoot.
var requiredLabels = map[string]bool{
	"目标人群": true, "使用场景": true, "购买动机": true, "内容切入角度": true,
	"第一镜画面": true, "停留原因": true, "后续承接": true, "价值证明方式": true, "视频表现形式": true,
}

// NormalizeIdea trims every field and rejects oversize input. It does not
// demand completeness; incomplete ideas are kept as drafts with issues.
func NormalizeIdea(i Idea) (Idea, string) {
	for _, f := range i.fields() {
		*f.value = strings.TrimSpace(*f.value)
		if utf8.RuneCountInString(*f.value) > f.max {
			return i, f.label + "过长，请写成可执行的短句。"
		}
	}
	seen := map[string]bool{}
	keys := []string{}
	for _, k := range i.FactKeys {
		k = strings.TrimSpace(k)
		if _, ok := FieldOf(k); ok && !seen[k] {
			seen[k] = true
			keys = append(keys, k)
		}
	}
	if len(keys) > 8 {
		return i, "一条创意最多引用 8 条商品事实。"
	}
	i.FactKeys = keys
	return i, ""
}

func ValidScores(s Scores) bool {
	for _, v := range s.all() {
		if v != nil && (*v < 0 || *v > 2) {
			return false
		}
	}
	return true
}

// Evaluate applies the 5 × 0–2 gate. A fact conflict is a veto regardless of
// score; reliance on unknown facts or missing parts caps the idea at P2.
func Evaluate(i Idea, s Scores, conflict bool, facts map[string]Fact) Verdict {
	v := Verdict{Issues: []string{}}
	missing := []string{}
	for _, f := range i.fields() {
		if requiredLabels[f.label] && *f.value == "" {
			missing = append(missing, f.label)
		}
	}
	if len(missing) > 0 {
		v.Issues = append(v.Issues, "缺少："+strings.Join(missing, "、"))
	}
	if len(i.FactKeys) == 0 {
		v.Issues = append(v.Issues, "没有关联商品事实，卖点无法回查")
	}
	unsure := []string{}
	for _, k := range i.FactKeys {
		f, ok := facts[k]
		if !ok || f.Status == StatusUnknown {
			def, _ := FieldOf(k)
			unsure = append(unsure, def.Label)
		} else if f.Status == StatusAssumed {
			def, _ := FieldOf(k)
			unsure = append(unsure, def.Label+"（推导假设）")
		}
	}
	if len(unsure) > 0 {
		v.Issues = append(v.Issues, "依赖待确认事实："+strings.Join(unsure, "、"))
	}
	if conflict {
		v.Issues = append(v.Issues, "与商品事实或合规冲突，一票否决")
		v.Priority = PriorityVetoed
		return v
	}
	total, scored := 0, true
	for _, p := range s.all() {
		if p == nil {
			scored = false
			break
		}
		total += *p
	}
	if !scored {
		v.Priority = PriorityUnscored
		return v
	}
	v.Total = &total
	switch {
	case total >= 8:
		v.Priority = PriorityP1
	case total >= 6:
		v.Priority = PriorityP2
	default:
		v.Priority = PriorityRedo
	}
	if v.Priority == PriorityP1 && (len(missing) > 0 || len(unsure) > 0 || len(i.FactKeys) == 0) {
		v.Priority = PriorityP2
		v.Issues = append(v.Issues, "补齐上述内容前只能作为 P2 补充测试")
	}
	return v
}

type Change struct {
	Revision int    `json:"revision"`
	Field    string `json:"field"`
	Impact   int    `json:"impact"`
}

// AffectedBy lists the changes after the idea was last reviewed that require
// it to be checked again: every major/important change, and local changes on
// facts the idea relies on.
func AffectedBy(i Idea, reviewedAt int, changes []Change) []Change {
	uses := map[string]bool{}
	for _, k := range i.FactKeys {
		uses[k] = true
	}
	out := []Change{}
	for _, c := range changes {
		if c.Revision <= reviewedAt || c.Impact == ImpactNone {
			continue
		}
		if c.Impact == ImpactMajor || c.Impact == ImpactImportant || uses[c.Field] {
			out = append(out, c)
		}
	}
	return out
}
