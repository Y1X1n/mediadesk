package editorial

import (
	"encoding/json"
	"slices"
	"strings"
	"testing"

	"mediadesk-go/internal/workflow"
)

func TestFoundationCoverage(t *testing.T) {
	f := catalog.Foundation
	check := func(rows []Study, count int) {
		t.Helper()
		used := make(map[int]bool)
		for _, v := range rows {
			if len(v.Numbers) == 0 || !filled(v.Title, v.Kind, v.Analysis, v.Check) {
				t.Fatal(v.Title)
			}
			for _, n := range v.Numbers {
				if n < 1 || n > count || used[n] {
					t.Fatalf("invalid index %d", n)
				}
				used[n] = true
			}
		}
		if len(used) != count {
			t.Fatalf("coverage %d of %d", len(used), count)
		}
	}
	check(f.Monologues, 0)
	check(f.Episodes, 0)
	if len(catalog.Patterns) != 32 || len(catalog.Example) > 0 || len(f.Approaches) != 9 {
		t.Fatal("study coverage")
	}
	ids := map[string]bool{}
	for _, v := range f.Approaches {
		if ids[v.ID] || !filled(v.ID, v.Title, v.Fit, v.Research, v.Idea, v.Outline, v.Draft, v.Analysis, v.Avoid) || len(v.Book) != 4 {
			t.Fatal(v.ID)
		}
		ids[v.ID] = true
		for _, n := range v.Book {
			if n < 1 || n > len(catalog.Pages) {
				t.Fatal(n)
			}
		}
		for _, n := range v.Episodes {
			if n < 1 || n > 20 {
				t.Fatal(n)
			}
		}
		for _, n := range v.Monologues {
			if n < 1 || n > 125 {
				t.Fatal(n)
			}
		}
		for _, flow := range workflow.Flows() {
			r := Run{Flow: flow, Commission: &Commission{Brief: Brief{Approach: v.ID}}}
			r.planPractice()
			for _, step := range flow.Steps {
				p := r.Practice[step.ID]
				if len(p.Questions) < 2 || !json.Valid([]byte(step.Output)) {
					t.Fatal(step.ID)
				}
				if flow.ID == "C" && (len(p.Options) != 1 || p.Options[0].ID != v.ID) {
					t.Fatal("ambiguous technique")
				}
			}
			raw, _ := json.Marshal(r.Practice)
			if strings.Contains(string(raw), "monologues") || strings.Contains(string(raw), "episodes") {
				t.Fatal("private case in task")
			}
		}
	}
}

func TestCommissionScopeAndChoice(t *testing.T) {
	track := Track{Topics: []Topic{{ID: "first", Report: "research", Angle: "old", Alternate: "new", Sources: []string{"m1"}, Brief: &Brief{Position: "proposed"}}},
		Runs: []*Run{{ID: "research", Outputs: map[string]Output{"research": {Findings: []Finding{{ID: "m1"}, {ID: "m2"}}}}}}}
	in := Input{FlowID: "C", TopicID: "first", Brief: &Brief{Approach: "unit", Position: "edited"}}
	c, err := track.commission(in, true)
	if err != nil || c.Angle != "new" || c.Brief.Position != "edited" || len(c.Findings) != 1 || c.Findings[0].ID != "m1" || track.Topics[0].Brief.Position != "proposed" {
		t.Fatal(c, err)
	}
	flow, _ := workflow.Lookup("C")
	plan, err := track.snapshotGuides(flow, in)
	if err != nil || plan["idea"][0].Number != "08" || plan["draft"][1].Number != "62" {
		t.Fatal(plan, err)
	}
	in.Guides = map[string][]string{"draft": {}}
	plan, err = track.snapshotGuides(flow, in)
	if err != nil || len(plan["draft"]) != 0 {
		t.Fatal("explicit opt-out lost")
	}
	in.Brief.Approach = "unknown"
	if _, err = track.commission(in, true); err == nil {
		t.Fatal("unknown approach")
	}
	if c.Brief.Approach != "unit" {
		t.Fatal("snapshot changed")
	}
	r := Run{Flow: flow, Outputs: map[string]Output{"idea": {Ideas: []Part{{Approach: "after"}, {Approach: "responsibility"}}, Choice: 1}}}
	r.planPractice()
	r.selectIdea()
	for _, key := range []string{"outline", "draft"} {
		opts := r.Practice[key].Options
		if len(opts) != 1 || opts[0].ID != "responsibility" {
			t.Fatal(key, opts)
		}
	}
}

func TestFoundationRejectsInventedEvidenceAndThinResults(t *testing.T) {
	s := Service{}
	m := Source{ID: "m", Kind: "works", Platform: "own", Date: now(), Text: "能分两次交吗？"}
	tr := Track{Profile: Profile{Hours: 24}, Materials: []Source{m}}
	flow, _ := workflow.Lookup("A")
	r := Run{Flow: flow, Executor: "DSH", StepID: "research", Hashes: map[string]string{"m": hash(m)}, Sources: []string{"m"}, Outputs: map[string]Output{}}
	row := Finding{ID: "m", Quote: "顾客很满意", Observation: "提到两次", Question: "能否分开交"}
	if s.accept(&tr, &r, Output{Text: "有疑问", Findings: []Finding{row}}) == nil {
		t.Fatal("invented quote")
	}
	row.Quote = "分两次交"
	if err := s.accept(&tr, &r, Output{Text: "有疑问", Findings: []Finding{row}}); err != nil {
		t.Fatal(err)
	}
	r.StepID = "topics"
	issue := Topic{Title: "如何交付", Angle: "时间", Reason: "刚收到问题", Business: "交付", Sources: []string{"m"}}
	if s.accept(&tr, &r, Output{Topics: []Topic{issue}}) == nil {
		t.Fatal("missing brief")
	}
	issue.Brief = &Brief{Audience: "要分期的客户", Decision: "一次或两次", Position: "看条件", Answer: "先确认份数", Approach: "direct"}
	if err := s.accept(&tr, &r, Output{Topics: []Topic{issue}}); err != nil {
		t.Fatal(err)
	}
	if len(tr.Topics) != 1 || tr.Topics[0].ProjectID != "" {
		t.Fatal("unconfirmed project")
	}
	r.Flow, _ = workflow.Lookup("C")
	r.StepID = "idea"
	r.Commission = &Commission{Brief: *issue.Brief}
	r.planPractice()
	part := Part{Title: "切口", Detail: "展开", Answer: "先核对", Speaker: "店长", Approach: "witness"}
	if err := r.checkPart(part); err == nil {
		t.Fatal("overrode user choice")
	}
	part.Approach = "direct"
	if err := r.checkPart(part); err != nil {
		t.Fatal(err)
	}
	r.StepID = "outline"
	if r.checkPart(part) == nil {
		t.Fatal("missing factual basis")
	}
	r.StepID = "draft"
	o := Output{Text: "请先看份数。两份可分开取。", Check: "已核对"}
	if r.checkReview(o) == nil {
		t.Fatal("missing review")
	}
	o.Review = &Review{Opening: "请先看份数。", Payoff: "保证免费", Facts: "按份数", Voice: "店长"}
	if r.checkReview(o) == nil {
		t.Fatal("fabricated payoff")
	}
	o.Review.Payoff = "两份可分开取。"
	if err := r.checkReview(o); err != nil {
		t.Fatal(err)
	}
	for _, executor := range []string{"human", "Codex"} {
		r.Executor = executor
		r.Flow.Version = 2
		if r.checkReview(Output{}) != nil || r.checkPart(Part{}) != nil {
			t.Fatal("legacy step")
		}
	}
	if !slices.Contains(r.Sources, "m") {
		t.Fatal("material lost")
	}
}
