package editorial

import (
	"mediadesk-go/internal/workflow"
	"slices"
	"strings"
)

type StudyNotes struct {
	Focus string            `json:"focus"`
	Cases map[string]string `json:"cases"`
}

func (o Output) validateStudy() error {
	if o.Study == nil {
		return nil
	}
	v := o.Study
	if !filled(v.Focus) || !bounded(v.Focus) || len(v.Cases) != len(o.Quotes) {
		return invalid("请写清方法解决的编导问题，并逐篇说明取舍")
	}
	for _, q := range o.Quotes {
		if note := v.Cases[q.ID]; !filled(note) || !bounded(note) {
			return invalid("逐篇判断须与引用作品一一对应")
		}
	}
	return nil
}

var prewriting = []workflow.Step{
	{ID: "evidence", Name: "研读素材", Instruction: "从已确认的题目出发，找出谁在何时提出了什么问题。逐篇核对信息出处，题文冲突或近同稿单列。写明删掉哪句原话、选择或代价会改变判断。不得虚构顾客故事。引用必须是本次材料的连续原句，每篇指定作品至少一处。无可引用材料时只用已确认事实。", Output: `{"text":"关键事实、讲述资格、限制与缺口","quotes":[{"id":"材料ID","text":"原句"}]}`},
	{ID: "judgment", Name: "确定听众的问题", Instruction: "确定听众想解决的一个主要问题，用具体业务判断回答它。可保留影响选择的必要分支。把需要编导核验的计算、身份、条件和资料缺口另存 checks，它们不要求在正文中出现。", Output: `{"question":"听众要解决的问题","text":"直接回答，保留改变决定的条件","checks":["仅供核对的事实或边界，可空"]}`},
	{ID: "form", Name: "选择内容形式", Instruction: "根据真实材料选择合适形式，如多人原声、经营复盘、现场演示、提问答复或系统教学。解释谁能讲、原声何时保留，说明放弃另一种形式的具体原因。不要为套用方法换题。", Output: `{"title":"内容形式","text":"谁说、凭什么说、怎样组织","check":"另一种形式会损失什么"}`},
}

var listenStep = workflow.Step{ID: "listen", Name: "只读正文", Instruction: "只读送审稿。按真实听众的理解复述你听到了什么，标出最值得保留的原句和可以删去的原句，说明删后有什么损失。没有可删句就留空。不要猜原稿、补事实或改写。", Output: `{"listening":{"meaning":"听完实际记住的意思","keep":"值得保留的连续原文，可空","cut":"可删的连续原文，可空","why":"对听感和信息的影响"}}`}
var auditStep = workflow.Step{ID: "audit", Name: "对照原稿复核", Instruction: "对照定题、原文和首次阅读意见。判断是否解决听众的决定，关键业务条件有无删错，人物、引语和数字是否可信。checks 仅供核实，不能要求把验算、身份提示或审稿说明念出来。初读建议可以推翻。可直接通过，或退回已有创作步骤，允许只删不补。不得代写。", Output: `{"audit":{"verdict":"pass 或 return","target":"退回步骤ID，通过留空","answer":"听众得到的判断","facts":"事实、归属与限制","voice":"哪些话有用，哪些话可以删","feedback":"通过理由或具体返工动作"}}`}

type Audit struct {
	Verdict  string   `json:"verdict"`
	Target   string   `json:"target"`
	Answer   string   `json:"answer"`
	Facts    string   `json:"facts"`
	Voice    string   `json:"voice"`
	Feedback string   `json:"feedback"`
	Coverage []string `json:"coverage"`
}
type Return struct {
	Listening *Listening `json:"listening,omitempty"`
	Review    Audit      `json:"review"`
	Body      string     `json:"body"`
	Reviewer  string     `json:"reviewer"`
}

func (r *Run) planProduction(in Input) error {
	if r.Executor == "human" {
		return nil
	}
	catalog := r.knowledge()
	r.Author = r.Executor
	r.Reviewer = clean(in.Reviewer)
	if r.Reviewer == "" {
		r.Reviewer = r.Executor
	}
	if len(r.Reviewer) > 60 || r.Reviewer != "writer" && r.Author == "writer" || r.Reviewer == "writer" && r.Author != "writer" {
		return invalid("审稿人须已获授权")
	}
	steps := slices.Clone(prewriting)
	for _, s := range r.Flow.Steps {
		switch s.ID {
		case "reference":
			s.Instruction = "比较每篇原作能提供的判断、表达形式与本次允许使用的事实。注明哪些话可以直接引、哪些只能标明归属转述。"
			steps = slices.Insert(steps, 1, s)
			continue
		case "idea":
			s.Instruction += " 提交至少两种能成立的方案，围绕同一个听众问题，不用编造或缺资料的选项陪衬。check 写比较和取舍。"
			s.Output = strings.TrimSuffix(s.Output, "}") + `,"check":"取舍理由"}`
		case "match":
			s.Instruction = "围绕听众问题和内容形式。优先考虑相匹配的经营条件。可空选，勿按每篇三条凑齐。" + s.Instruction
		case "draft", "revise":
			s.Instruction = "只写听众需要的内容。验算、分人标识、事实检查留在稿外。允许直接保留有用原话，不要复述刚说过的意思。保留核心判断、必要业务步骤和原稿中起作用的差异。可以明确归属后转述案例。" + s.Instruction
			s.Instruction = strings.ReplaceAll(s.Instruction, "review 逐字摘录最终稿的开头和兑现句，其余检查留在稿外。", "check 只写写作说明。")
			s.Output = `{"text":"正文","check":"这版的写作取舍"}`
			if r.Matching != nil {
				s.Output = `{"text":"正文","check":"这版的写作取舍","uses":[{"id":"方法ID","line":"用到的连续原句或空串","reason":"作用或不用的理由"}]}`
			}
		}
		steps = append(steps, s)
	}
	r.Flow.Steps = append(steps, listenStep, auditStep)
	r.Flow.Version = 6
	r.StepID = steps[0].ID

	for _, s := range prewriting {
		r.Practice[s.ID] = Practice{Version: catalog.Foundation.Version, Questions: []string{s.Instruction, "这一步怎样服务原来确认的问题？"}}
	}
	return nil
}

func (r *Run) sourceNotes(t *Track) []string {
	var notes []string
	for _, m := range t.Methods {
		if m.Study == nil || !m.usable() {
			continue
		}
		for _, q := range m.Quotes {
			if slices.Contains(r.Works, q.ID) || slices.Contains(r.Sources, q.ID) {
				notes = append(notes, q.ID+" · "+m.Title+" · "+m.Study.Cases[q.ID])
			}
		}
	}
	return notes
}

func (s *Service) acceptPreparation(t *Track, r *Run, o Output) (Output, error) {
	if !filled(o.Text) || len(o.Text) > 16000 {
		return Output{}, invalid("请补充本步的具体内容")
	}
	out := Output{Text: o.Text}
	switch r.StepID {
	case "evidence":
		sources, _ := s.evidence(t, r)
		for _, q := range o.Quotes {
			m, ok := sources[q.ID]
			if !ok || commentID(q.ID) || r.Hashes[q.ID] != hash(m) || !filled(q.Text) || !bounded(q.Text) || !strings.Contains(m.Text, q.Text) {
				return Output{}, invalid("引用必须来自选中的材料且逐字相同")
			}
		}
		for _, key := range r.Works {
			if !slices.ContainsFunc(o.Quotes, func(q Quote) bool { return q.ID == key }) {
				return Output{}, invalid("请逐篇交代原稿依据")
			}
		}
		out.Quotes = o.Quotes
	case "judgment":
		if r.Flow.Version >= 6 {
			if !filled(o.Question) || !bounded(o.Question) || len(o.Checks) > 12 || !bounded(o.Checks...) || !filled(o.Checks...) || len(o.Points) > 0 {
				return Output{}, invalid("请确定一个听众问题，核查事项单独填写")
			}
			out.Question = clean(o.Question)
			out.Checks = o.Checks
			break
		}
		if len(o.Points) == 0 || len(o.Points) > 12 || !filled(o.Points...) || !bounded(o.Points...) {
			return Output{}, invalid("请列出 1 至 12 项具体的必答问题")
		}
		for i, x := range o.Points {
			if slices.Contains(o.Points[:i], x) {
				return Output{}, invalid("请合并重复问题")
			}
		}
		out.Points = o.Points
	case "form":
		if !filled(o.Title, o.Check) || !bounded(o.Title, o.Check) {
			return Output{}, invalid("请说明采用的内容形式与取舍理由")
		}
		out.Title = o.Title
		out.Check = o.Check
	}
	return out, nil
}
