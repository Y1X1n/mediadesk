package editorial

import (
	"slices"
	"strings"

	"mediadesk-go/internal/workflow"
)

type MethodPick struct {
	ID     string `json:"id"`
	Reason string `json:"reason"`
	Action string `json:"action"`
}
type MethodUse struct {
	ID     string `json:"id"`
	Line   string `json:"line"`
	Reason string `json:"reason"`
}
type Selection struct {
	Approach string              `json:"approach"`
	Picks    []MethodPick        `json:"picks"`
	Guides   map[string][]string `json:"guides,omitempty"`
}
type MatchScope struct {
	Patterns bool           `json:"patterns,omitempty"`
	Shared   bool           `json:"shared,omitempty"`
	Versions map[string]int `json:"versions"`
	Book     bool           `json:"book"`
	Pinned   []string       `json:"pinned,omitempty"`
}
type MatchLibrary struct {
	Methods    []Method    `json:"methods"`
	Approaches []Technique `json:"approaches"`
	Book       []Guide     `json:"book,omitempty"`
	Steps      []string    `json:"steps"`
	GuideSteps []string    `json:"guideSteps"`
}

func (t *Track) prepareMatch(r *Run, in Input) error {
	catalog := t.knowledge()
	auto := r.Executor != "human" && in.Methods == nil && slices.ContainsFunc(t.matchPool(in.IncludeShared, in.IncludePatterns), Method.usable)
	if in.AutoMatch != nil {
		auto = *in.AutoMatch
	}
	if !auto {
		var err error
		r.Methods, err = t.chooseMethods(in, nil)
		return err
	}
	if len(in.Methods) > 0 || r.Executor == "human" {
		return invalid("自动匹配需选择 AI 执行者并取消手动指定方法")
	}
	scope := &MatchScope{Patterns: in.IncludePatterns, Shared: in.IncludeShared, Versions: map[string]int{}, Book: !t.BookOff}
	if in.BookOff != nil {
		scope.Book = !*in.BookOff
	}
	scope.Book = scope.Book && len(catalog.Pages) > 0
	for _, m := range t.matchPool(scope.Shared, scope.Patterns) {
		if m.usable() {
			scope.Versions[m.ID] = m.Version
		}
	}
	for _, step := range r.Flow.Steps {
		if _, ok := in.Guides[step.ID]; ok {
			scope.Pinned = append(scope.Pinned, step.ID)
		}
	}
	r.Matching = scope
	step := workflow.Step{ID: "match", Name: "匹配编导方法",
		Instruction: "先看选题、听众要做的决定、材料中的矛盾和缺口。通读 library 中所有可用方法，按适用条件和禁用条件筛选，可以跨作品借用。已确认的 approach 保持不变，未指定时从 approaches 选一种。picks 选 0 至 3 个互补的作品方法，按重要性给出真实 id、具体依据和用在哪一句或哪一步。不凑数量。guides 只为 guideSteps 各选 0 至 2 个 book 的 id。text 说明本题的关键选择和舍去的方向。不要写正文。",
		Output:      `{"text":"取舍","selection":{"approach":"写法id","picks":[{"id":"方法id","reason":"本题具体依据","action":"后续怎么用"}],"guides":{}}}`}
	r.Flow.Steps = append([]workflow.Step{step}, r.Flow.Steps...)
	r.Flow.Version++
	r.StepID = step.ID
	for i, s := range r.Flow.Steps {
		if s.ID != "draft" && s.ID != "revise" {
			continue
		}
		r.Flow.Steps[i].Instruction += " 对照 outputs.match.selection.picks，逐条填 uses。采用的填正文中能逐字找到的连续句和作用。未采用的 line 留空并解释。正文不要写方法名。"
		r.Flow.Steps[i].Output = strings.TrimSuffix(s.Output, "}") + `,"uses":[{"id":"方法id","line":"正文连续原句","reason":"使用或舍弃理由"}]}`
	}
	r.Practice["match"] = Practice{Version: catalog.Foundation.Version, Questions: []string{"听众现在要决定什么，材料里哪句话改变了判断？", "哪些方法的前提不具备？哪些方法即使换一篇作品也用得上？"}}
	return nil
}

func (t *Track) matchLibrary(r *Run) *MatchLibrary {
	catalog := t.knowledge()
	all := &MatchLibrary{Methods: []Method{}, GuideSteps: []string{}}
	for _, m := range t.matchPool(r.Matching.Shared, r.Matching.Patterns) {
		if v, ok := r.Matching.Versions[m.ID]; ok && v == m.Version && m.usable() {
			all.Methods = append(all.Methods, m)
		}
	}
	all.Methods = methodBriefs(all.Methods)
	if r.Flow.Version >= 6 {
		for i, m := range all.Methods {
			all.Methods[i].Text = m.layers().Creative
		}
	}
	for _, a := range catalog.Foundation.Approaches {
		all.Approaches = append(all.Approaches, a.technique("idea"))
	}
	if r.Matching.Book {
		for _, p := range catalog.Pages {
			all.Book = append(all.Book, p.Guide)
		}
	}
	for _, s := range r.Flow.Steps {
		if !slices.Contains([]string{"idea", "outline", "draft", "revise", "reference"}, s.ID) || r.Reviewer != "" && s.ID == "reference" {
			continue
		}
		all.Steps = append(all.Steps, s.ID)
		if r.Matching.Book && !slices.Contains(r.Matching.Pinned, s.ID) {
			all.GuideSteps = append(all.GuideSteps, s.ID)
		}
	}
	return all
}

func (t *Track) acceptMatch(r *Run, o Output) error {
	catalog := t.knowledge()
	scope := r.Matching
	s := o.Selection
	if scope == nil || s == nil || s.Picks == nil || clean(o.Text) == "" || !bounded(o.Text) || len(s.Picks) > maxMethods {
		return invalid("请给出选用理由和最多三条方法。没有合适的方法时提交空列表")
	}
	if r.Commission == nil || catalog.Foundation.approach(s.Approach) == nil ||
		(r.Commission.Brief.Approach != "" && r.Commission.Brief.Approach != s.Approach) {
		return invalid("请保留已确认的写法，或选择已有的通用写法")
	}
	chosen := []Method{}
	for _, pick := range s.Picks {
		if !filled(pick.ID, pick.Reason, pick.Action) || !bounded(pick.Reason, pick.Action) || slices.ContainsFunc(chosen, func(m Method) bool { return m.ID == pick.ID }) {
			return invalid("每个方法需要独立的选用依据和具体用法，请勿重复选择")
		}
		version, ok := scope.Versions[pick.ID]
		pool := Track{Methods: t.matchPool(scope.Shared, scope.Patterns)}
		m, err := pool.methods([]string{pick.ID})
		if !ok || err != nil || len(m) != 1 || m[0].Version != version {
			return invalid("方法不可用或版本改变，请按本次候选重新选择")
		}
		chosen = append(chosen, m[0])
	}
	plan := map[string][]string{}
	for step, ids := range s.Guides {
		if r.Reviewer != "" && step == "reference" || !scope.Book || !slices.Contains([]string{"idea", "outline", "draft", "revise", "reference"}, step) || slices.Contains(scope.Pinned, step) {
			return invalid("请保留已指定或关闭的书中方法")
		}
		plan[step] = ids
	}
	for _, step := range scope.Pinned {
		for _, g := range r.Guides[step] {
			plan[step] = append(plan[step], g.ID)
		}
		if plan[step] == nil {
			plan[step] = []string{}
		}
	}
	brief := r.Commission.Brief
	brief.Approach = s.Approach
	off := !scope.Book
	guides, err := t.snapshotGuides(r.Flow, Input{BookOff: &off, Brief: &brief, Guides: plan})
	if err != nil {
		return invalid(err.Error())
	}
	if r.Reviewer != "" && r.Flow.ID == "D" {
		guides["reference"] = r.Guides["reference"]
	}
	r.Guides = guides
	r.Methods = chosen
	r.Commission.Brief = brief
	for key, p := range r.Practice {
		if slices.Contains([]string{"idea", "outline", "draft", "revise", "reference"}, key) {
			p.Options = []Technique{catalog.Foundation.approach(s.Approach).technique(key)}
			r.Practice[key] = p
		}
	}
	return nil
}

func (r *Run) validatedUses(o Output) ([]MethodUse, error) {
	if r.Matching == nil || (r.Executor == "human" && len(o.Uses) == 0) {
		return nil, nil
	}
	if len(o.Uses) != len(r.Methods) {
		return nil, invalid("请逐条说明已选方法用了哪句，或为何舍弃")
	}
	seen := map[string]bool{}
	for _, use := range o.Uses {
		if seen[use.ID] || !slices.ContainsFunc(r.Methods, func(m Method) bool { return m.ID == use.ID }) ||
			!filled(use.Reason) || !bounded(use.Line, use.Reason) || use.Line != "" && (clean(use.Line) == "" || !strings.Contains(o.Text, use.Line)) {
			return nil, invalid("方法须属于本次选择且不重复，使用的句子须出自本次文案")
		}
		seen[use.ID] = true
	}
	return o.Uses, nil
}
