package director

import (
	"encoding/json"
	"reflect"
	"testing"
)

func TestWithdrawingIndependentStaleBeatKeepsRemainingOutline(t *testing.T) {
	in, p := outlineFixture()
	p.Policy = EvidencePolicy
	const source = "second-caption"
	in.Sources[source] = Source{ProjectID: "P1", Revision: "v1", Text: "另一个独立使用的文字片段", Allowed: []EvidenceRole{Pattern}}
	p.Evidence = append(p.Evidence, Evidence{ID: "E5", SourceID: source, Role: Pattern, Revision: in.Sources[source].Stamp(), Quote: "独立使用的文字片段"})
	p.Patterns = append(p.Patterns, PatternCard{ID: "F2", Code: "visual", Function: "画面待核", When: "只收录文字", AnchorIDs: []string{"E5"}})
	p.Beats = append(p.Beats, Beat{ID: "B4", PatternID: "F2", Purpose: "标记画面待核"})
	if got := ValidateStored(in, p); got.State != NeedEvidence || !outlineHas(got, "visual_basis_missing") {
		t.Fatalf("unsupported visual treatment must stay pending: %+v", got)
	}
	delete(in.Sources, source)
	if got := ValidateStored(in, p); got.State != NeedsRefresh || !reflect.DeepEqual(got.StaleBeats, []string{"B4"}) {
		t.Fatalf("only the dependent beat should be stale: %+v", got)
	}
	p, ok := EditBeat(p, "B4", "remove_beat")
	if !ok {
		t.Fatal("independent beat should be removable")
	}
	got := ValidateStored(in, p)
	if got.State != Review || len(got.StaleBeats) != 0 || outlineHas(got, "source_changed") || outlineHas(got, "visual_basis_missing") {
		t.Fatalf("withdrawn, detached references still block confirmation: %+v", got)
	}
	if a := got.Anchors["E2"]; a.StartMS == nil || *a.StartMS != 3000 {
		t.Fatalf("original caption locator was lost: %+v", a)
	}
	if _, ok := got.Anchors["E5"]; ok {
		t.Fatal("a removed source must never be surfaced as a live locator")
	}
}

func TestDetachedSignalStillRequiresOneLiveAnchor(t *testing.T) {
	in, p := outlineFixture()
	p.Policy = EvidencePolicy
	p.Beats[0].EvidenceIDs = nil
	delete(in.Sources, "text")
	if got := ValidateStored(in, p); got.State != Review || outlineHas(got, "source_changed") {
		t.Fatalf("detached stale signal blocked a second live candidate signal: %+v", got)
	}
	delete(in.Sources, "title")
	if got := ValidateStored(in, p); got.State != NeedsRefresh || !outlineHas(got, "topic_signal_missing") || !outlineHas(got, "source_changed") {
		t.Fatalf("cannot confirm when all candidate signals are stale: %+v", got)
	}
}

func TestOwnRecordTreatmentCannotDowngradeCausalClaim(t *testing.T) {
	in, _ := outlineFixture()
	signal, pattern, own := "候选信号甲乙", "结构片段甲乙", "本项目记录甲乙"
	raw, _ := json.Marshal(Analysis{
		Assessments: []Assessment{{SourceID: "captions", Decision: "recommend", Reason: "待核对表达方式", EvidenceIDs: []string{"anchor"}}},
		Plan: Proposal{RuleIDs: []string{"contrast"}, Evidence: []Evidence{
			{ID: "signal", SourceID: "title", Role: Signal, Quote: signal},
			{ID: "anchor", SourceID: "captions", Role: Pattern, Quote: pattern},
			{ID: "own", SourceID: "facts", Role: Fact, Quote: own},
		}, Patterns: []PatternCard{{ID: "p", Code: "process", AnchorIDs: []string{"anchor"}}},
			Beats: []Beat{{ID: "intro", Code: "process", PatternID: "p", EvidenceIDs: []string{"signal"}}, {ID: "record", Code: "own_record", Claim: "cause", EvidenceIDs: []string{"own"}}}},
	})
	a, err := ReadAnalysis(in, map[string]string{"title": signal, "captions": pattern, "facts": own}, string(raw))
	if err != nil {
		t.Fatal(err)
	}
	if got := ValidateStored(in, a.Plan); got.State != NeedEvidence || !outlineHas(got, "causal_basis_missing") {
		t.Fatalf("plain own record silently validated a causal claim: %+v", got)
	}
}
