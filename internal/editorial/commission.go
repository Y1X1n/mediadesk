package editorial

import (
	"errors"
	"slices"
	"strings"
	"unicode/utf8"
)

type Brief struct {
	Audience string `json:"audience,omitempty"`
	Decision string `json:"decision,omitempty"`
	Position string `json:"position,omitempty"`
	Answer   string `json:"answer,omitempty"`
	Gap      string `json:"gap,omitempty"`
	Approach string `json:"approach,omitempty"`
}
type Finding struct {
	ID          string `json:"id"`
	Observation string `json:"observation"`
	Question    string `json:"question"`
	Quote       string `json:"quote,omitempty"`
}
type Commission struct {
	Facts    string    `json:"facts,omitempty"`
	Angle    string    `json:"angle"`
	Brief    Brief     `json:"brief"`
	Findings []Finding `json:"findings,omitempty"`
}
type Review struct {
	Opening string `json:"opening"`
	Payoff  string `json:"payoff"`
	Voice   string `json:"voice"`
	Facts   string `json:"facts"`
	Gap     string `json:"gap,omitempty"`
}

type editorialError struct{ message string }

func (e *editorialError) Error() string { return e.message }
func invalid(message string) error      { return &editorialError{message} }
func filled(values ...string) bool {
	for _, s := range values {
		if clean(s) == "" {
			return false
		}
	}
	return true
}
func bounded(values ...string) bool {
	for _, s := range values {
		if utf8.RuneCountInString(s) > 600 {
			return false
		}
	}
	return true
}

func (b *Brief) validate(required bool) error {
	if required && (b == nil || !filled(b.Audience, b.Decision, b.Position, b.Answer, b.Approach)) {
		return invalid("每题需要具体听众、要做的决定、本业务的判断、能给的回答和写法")
	}
	if b == nil {
		return nil
	}
	if !bounded(b.Audience, b.Decision, b.Position, b.Answer, b.Gap) {
		return invalid("定题内容每栏请控制在 600 字以内")
	}
	if b.Approach != "" && catalog.Foundation.approach(b.Approach) == nil {
		return invalid("请选择知识库中已有的写法")
	}
	return nil
}

func (t *Track) commission(in Input, decide bool) (*Commission, error) {
	if in.FlowID != "C" && in.FlowID != "D" && in.FlowID != "E" {
		if in.Brief != nil || in.ConfirmedFacts != "" {
			return nil, errors.New("仅在确认选题时填写定题内容")
		}
		return nil, nil
	}
	v := t.findTopic(in.TopicID)
	if in.ProjectID != "" {
		v = t.project(in.ProjectID)
		if in.TopicID != "" && (v == nil || v.ID != in.TopicID) {
			return nil, conflict
		}
	}
	if (in.Brief != nil || in.ConfirmedFacts != "") && (!decide || v == nil || v.ProjectID != "" || in.FlowID == "E") {
		return nil, errors.New("定题内容只能在首次确认时提交")
	}
	if utf8.RuneCountInString(in.ConfirmedFacts) > 2000 {
		return nil, invalid("补充的业务事实限 2000 字以内")
	}
	c := &Commission{Facts: clean(in.ConfirmedFacts)}
	if v == nil {
		return c, nil
	}
	if v.ProjectID != "" {
		for _, old := range t.Runs {
			if old.ProjectID == v.ProjectID && old.Commission != nil {
				return activeCommission(old.Commission), nil
			}
		}
	}
	c.Angle = v.Angle
	if v.Alternate != "" {
		c.Angle = v.Alternate
	}
	if v.Brief != nil {
		c.Brief = *v.Brief
	}
	if in.Brief != nil {
		c.Brief = *in.Brief
	}
	if err := c.Brief.validate(false); err != nil {
		return nil, err
	}
	if report := t.findRun(v.Report); report != nil {
		for _, f := range report.Outputs["research"].Findings {
			if !strings.HasPrefix(f.ID, "comment:") && slices.Contains(v.Sources, f.ID) {
				c.Findings = append(c.Findings, f)
			}
		}
	}
	return c, nil
}

func (r *Run) requiresDetail() bool { return r.Flow.Version >= 3 && r.Executor != "human" }
func (s *Service) checkFindings(t *Track, r *Run, rows []Finding) error {
	if len(rows) > len(r.Sources) {
		return invalid("每条材料最多保留一项观察")
	}
	if len(rows) == 0 {
		return nil
	}
	sources, _ := s.evidence(t, r)
	seen := map[string]bool{}
	for _, f := range rows {
		m, ok := sources[f.ID]
		if !ok || commentID(f.ID) || seen[f.ID] || !slices.Contains(r.Sources, f.ID) || hash(m) != r.Hashes[f.ID] {
			return invalid("请核对观察所用材料和版本，每条材料只记录一次")
		}
		if !filled(f.Observation, f.Question) || !bounded(f.Observation, f.Question, f.Quote) {
			return invalid("请分开填写材料中的观察和编导提出的问题，每项最多 600 字")
		}
		if f.Quote != "" && (clean(f.Quote) == "" || !strings.Contains(m.Text, f.Quote)) {
			return invalid("引用必须是该材料正文里能找到的连续原句")
		}
		seen[f.ID] = true
	}
	return nil
}
func (r *Run) checkTopic(v Topic) error {
	if err := v.Brief.validate(r.requiresDetail()); err != nil {
		return err
	}
	rows := r.Outputs["research"].Findings
	matched := false
	for i, key := range v.Sources {
		if slices.Contains(v.Sources[:i], key) {
			return invalid("同一选题请勿重复引用材料")
		}
		if slices.ContainsFunc(rows, func(f Finding) bool { return f.ID == key }) {
			matched = true
		}
	}
	if r.requiresDetail() && !matched && (len(rows) > 0 || r.researchedByAI()) {
		return invalid("每题至少关联一条已经分析的材料，没有可用材料时请提交空选题列表")
	}
	return nil
}
func (r *Run) researchedByAI() bool {
	return slices.ContainsFunc(r.Log, func(e Entry) bool { return e.StepID == "research" && e.State == "completed" && e.Executor != "human" })
}

func (r *Run) checkPart(v Part) error {
	if !bounded(v.Approach, v.Speaker, v.Answer, v.Basis, v.Turn) {
		return invalid("构思和段落的补充说明每项最多 600 字")
	}
	if v.Approach != "" && !slices.ContainsFunc(r.Practice["idea"].Options, func(a Technique) bool { return a.ID == v.Approach }) {
		return invalid("构思的写法需要和本次定题一致")
	}
	if !r.requiresDetail() {
		return nil
	}
	if r.StepID == "idea" && !filled(v.Speaker, v.Answer, v.Approach) {
		return invalid("每个构思需说明谁来讲、能回答什么和采用的写法")
	}
	if r.StepID == "outline" && !filled(v.Turn, v.Basis) {
		return invalid("每段需说明增加了什么信息，以及事实或判断的依据")
	}
	return nil
}

func (r *Run) checkReview(o Output) error {
	v := o.Review
	if v == nil {
		if r.requiresDetail() && r.StepID == "draft" {
			return invalid("请在正文外附上开头、回应、口吻和事实核对")
		}
		return nil
	}
	if !filled(v.Opening, v.Payoff, v.Voice, v.Facts) || !bounded(v.Opening, v.Payoff, v.Voice, v.Facts, v.Gap) {
		return invalid("请补全成稿核对，每项最多 600 字")
	}
	if !strings.HasPrefix(clean(o.Text), clean(v.Opening)) || !strings.Contains(o.Text, v.Payoff) {
		return invalid("请从成稿中逐字摘录开头和兑现句")
	}
	return nil
}
