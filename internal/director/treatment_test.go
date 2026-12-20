package director

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestReadAnalysisDistinguishesLocatedTextFromAConfirmedTreatment(t *testing.T) {
	in, _ := outlineFixture()
	src := in.Sources["captions"]
	src.Text = "1\n00:00:01,000 --> 00:00:03,000\n我们试了三次，还没有稳定结果。先看结果，再说步骤。\n"
	in.Sources["captions"] = src
	const process = "我们试了三次，还没有稳定结果"
	const visual = "先看结果，再说步骤"
	cases := []struct {
		name, quote, code, claim, assertion, issue string
	}{
		{name: "safe intent", quote: process, code: "process"},
		{name: "explicit fact", quote: process, claim: "fact", assertion: "这段证明已经稳定见效", issue: "own_fact_missing"},
		{name: "untagged reversal", quote: process, assertion: "这段证明已经稳定见效", issue: "interpretation_basis_missing"},
		{name: "untyped visual", quote: visual, assertion: "原片开头展示成品画面", issue: "interpretation_basis_missing"},
		{name: "typed visual", quote: visual, code: "visual", issue: "visual_basis_missing"},
		{name: "typed result", quote: process, code: "result", issue: "result_basis_missing"},
		{name: "typed causal", quote: process, code: "causal", issue: "causal_basis_missing"},
		{name: "typed plus disallowed free text", quote: process, code: "process", assertion: "已证实效果", issue: "interpretation_basis_missing"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			a := Analysis{
				Assessments: []Assessment{{SourceID: "captions", Decision: "recommend", Reason: "待核对表达方式", EvidenceIDs: []string{"span"}}},
				Plan: Proposal{RuleIDs: []string{"contrast"}, Evidence: []Evidence{
					{ID: "sig", SourceID: "title", Role: Signal, Quote: "候选信号甲乙"},
					{ID: "span", SourceID: "captions", Role: Pattern, Quote: c.quote},
				}, Patterns: []PatternCard{{ID: "p", Code: c.code, Function: c.assertion, AnchorIDs: []string{"span"}}},
					Beats: []Beat{{ID: "first", Code: "question", EvidenceIDs: []string{"sig"}}, {ID: "ref", Code: c.code, Claim: c.claim, Purpose: c.assertion, PatternID: "p", DependsOn: []string{"first"}}}},
			}
			raw, _ := json.Marshal(a)
			got, err := ReadAnalysis(in, map[string]string{"title": "候选信号甲乙甲乙", "captions": process + "。" + visual}, string(raw))
			if err != nil {
				t.Fatal(err)
			}
			review := ValidateStored(in, got.Plan)
			if c.issue == "" && review.State != Review || c.issue != "" && (review.State != NeedEvidence || !outlineHas(review, c.issue)) {
				t.Fatalf("unexpected result: %+v", review)
			}
			if a := review.Anchors["span"]; a.StartMS == nil || *a.StartMS != 1000 {
				t.Fatalf("true subtitle anchor was lost: %+v", a)
			}
			saved, _ := json.Marshal(got.Plan)
			if c.assertion != "" && strings.Contains(string(saved), c.assertion) {
				t.Fatal("an unchecked assertion entered the outline")
			}
			got.Plan.Policy = ""
			if old := ValidateStored(in, got.Plan); old.State != NeedsRefresh {
				t.Fatal("pre-policy record can still be freshly confirmed")
			}
		})
	}
}

func TestRemovingUnsupportedIndependentBeatKeepsTextPlanConfirmable(t *testing.T) {
	in, p := outlineFixture()
	p.Policy = EvidencePolicy
	p.Patterns = append(p.Patterns, PatternCard{ID: "visual", Code: "visual", Function: "手法待核", When: "没有画面", AnchorIDs: []string{"E2"}})
	p.Beats = append(p.Beats, Beat{ID: "visual", PatternID: "visual", Purpose: "待核对画面"})
	if got := ValidateStored(in, p); got.State != NeedEvidence || !outlineHas(got, "visual_basis_missing") {
		t.Fatalf("unsupported independent beat could be confirmed: %+v", got)
	}
	p, ok := EditBeat(p, "visual", "remove_beat")
	if !ok {
		t.Fatal("independent beat should be removable")
	}
	if got := ValidateStored(in, p); got.State != Review {
		t.Fatalf("withdrawn beat blocked the remaining grounded plan: %+v", got)
	}
}
