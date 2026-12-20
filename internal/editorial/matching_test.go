package editorial

import (
	"encoding/json"
	"fmt"
	"strings"
	"testing"

	"mediadesk-go/internal/workflow"
)

func testMatch(t *testing.T, flow string, in Input) (*Track, *Run) {
	t.Helper()
	tr := &Track{Leases: map[string]string{"sample": "token"}}
	for i := 0; i < 7; i++ {
		tr.Methods = append(tr.Methods, Method{ID: fmt.Sprintf("m%d", i), Title: "sample", Text: "check", Fit: "fits", Avoid: "unless", Review: "accepted", Enabled: i != 6, Version: 2, History: []string{"private-history"}, Quotes: []Quote{{ID: "other", Text: "private-work"}}})
	}
	tr.Methods[5].Review = "pending"
	f, _ := workflow.Lookup(flow)
	in.FlowID = flow
	r := &Run{ID: "sample", Executor: "DSH", Flow: f, StepID: f.Steps[0].ID, Commission: &Commission{}, Outputs: map[string]Output{}, State: "running"}
	r.planPractice()
	var err error
	r.Guides, err = tr.snapshotGuides(f, in)
	if err != nil {
		t.Fatal(err)
	}
	if err = tr.prepareMatch(r, in); err != nil {
		t.Fatal(err)
	}
	return tr, r
}

func TestMatchFlowAndEvidence(t *testing.T) {
	for _, flow := range []string{"C", "D", "E"} {
		tr, r := testMatch(t, flow, Input{})
		s := Service{}
		task, err := s.task(tr, r, "token")
		if err != nil || task.Step.ID != "match" || len(task.Library.Methods) != 5 || len(task.Library.Approaches) != 9 || len(task.Library.Book) != 77 {
			t.Fatal("library", err)
		}
		data, _ := json.Marshal(task)
		if strings.Contains(string(data), "private-") || strings.Contains(string(data), `"example"`) {
			t.Fatal("unauthorized context")
		}
		for _, step := range r.Flow.Steps {
			if !json.Valid([]byte(step.Output)) {
				t.Fatal("invalid schema", step.ID)
			}
		}
		choice := Output{Text: "fit", Selection: &Selection{Approach: "return", Picks: []MethodPick{{"m4", "reason", "application"}, {"m0", "alternative", "test"}}, Guides: map[string][]string{r.Flow.Steps[1].ID: {"copy-19"}}}}
		if _, err = s.advance(tr, r, "submit", Input{StepID: "match", Executor: "DSH", Output: choice, LeaseID: "token"}, true); err != nil {
			t.Fatal(err)
		}
		if r.StepID == "match" || len(r.Methods) != 2 || r.Methods[0].ID != "m4" || r.Guides[r.StepID][0].ID != "copy-19" {
			t.Fatal("selection lost")
		}
		tr.Methods[4].Text = "changed"
		r.State = "running"
		tr.Leases[r.ID] = "new"
		next, err := s.task(tr, r, "new")
		if err != nil || next.Library != nil || len(next.Methods) != 2 || next.Methods[0].Text != "check" || len(next.Methods[0].Quotes) > 0 || len(next.Practice.Options) != 1 || next.Practice.Options[0].ID != "return" {
			t.Fatal("wrong handoff", err)
		}
		draft := Output{Text: "new content", Uses: []MethodUse{{"m4", "new", "why"}, {"m0", "", "not used"}}}
		if _, err := r.validatedUses(draft); err != nil {
			t.Fatal(err)
		}
		draft.Uses[0].Line = "not present"
		if _, err := r.validatedUses(draft); err == nil {
			t.Fatal("fabricated proof")
		}
		draft.Uses[0] = draft.Uses[1]
		if _, err := r.validatedUses(draft); err == nil {
			t.Fatal("duplicate proof")
		}
	}
}

func TestMatchOverridesAndInvalidSelections(t *testing.T) {
	s := Service{}
	tr, r := testMatch(t, "C", Input{Guides: map[string][]string{"idea": {}, "draft": {"copy-02"}}})
	r.Commission.Brief.Approach = "unit"
	v := MethodPick{"m1", "fit", "use"}
	bad := func(picks []MethodPick, approach string, plan map[string][]string) {
		t.Helper()
		o := Output{Text: "why", Selection: &Selection{Approach: approach, Picks: picks, Guides: plan}}
		if s.accept(tr, r, o) == nil || len(r.Outputs) != 0 || len(r.Methods) > 0 {
			t.Fatal("invalid selection accepted")
		}
	}
	bad([]MethodPick{v, v}, "unit", nil)
	bad([]MethodPick{v}, "return", nil)
	bad([]MethodPick{v}, "unit", map[string][]string{"draft": {"copy-01"}})
	bad([]MethodPick{v}, "unit", map[string][]string{"outline": {"bad"}})
	bad([]MethodPick{v}, "unit", map[string][]string{"idea": {"copy-01"}})
	bad([]MethodPick{v, v, v, v}, "unit", nil)
	for _, id := range []string{"m6", "m5", "unknown"} {
		bad([]MethodPick{{id, "fit", "use"}}, "unit", nil)
	}
	tr.Methods[1].Version++
	bad([]MethodPick{v}, "unit", nil)
	if err := s.accept(tr, r, Output{Text: "none", Selection: &Selection{Approach: "unit", Picks: []MethodPick{}}}); err != nil || len(r.Guides["idea"]) != 0 || r.Guides["draft"][0].ID != "copy-02" {
		t.Fatal("manual plan lost", err)
	}
	off := true
	tr, r = testMatch(t, "D", Input{BookOff: &off})
	if len(tr.matchLibrary(r).Book) != 0 {
		t.Fatal("book opt-out")
	}
	bad([]MethodPick{v}, "direct", map[string][]string{"idea": {"copy-01"}})
	_, r = testMatch(t, "C", Input{Methods: []string{}})
	if r.Matching != nil || len(r.Methods) != 0 {
		t.Fatal("opt-out")
	}
	_, r = testMatch(t, "C", Input{Methods: []string{"m3"}})
	if r.Matching != nil || len(r.Methods) != 1 || r.Methods[0].ID != "m3" {
		t.Fatal("manual override")
	}
}
