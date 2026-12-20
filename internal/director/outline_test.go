package director

import (
	"encoding/json"
	"reflect"
	"strings"
	"testing"
)

func outlineFixture() (Inputs, Proposal) {
	in := Inputs{
		ProjectID: "P1", Intent: "只整理符号化结构",
		Rules: map[string]string{"contrast": "rule-v1"},
		Sources: map[string]Source{
			"title":    {ProjectID: "P1", Revision: "v1", Platform: "douyin", URL: "https://www.douyin.com/video/101", Text: "候选信号甲乙甲乙", Allowed: []EvidenceRole{Signal}},
			"captions": {ProjectID: "P1", Revision: "v1", Platform: "tiktok", URL: "https://www.tiktok.com/@fixture/video/201", Text: "WEBVTT\n\n00:03.000 --> 00:05.000\n结构片段甲乙丙丁\n\n00:05.000 --> 00:09.000\n结构片段戊己庚辛\n", Allowed: []EvidenceRole{Pattern}},
			"facts":    {ProjectID: "P1", Revision: "v1", Text: "本项目记录甲乙甲乙", Allowed: []EvidenceRole{Fact}},
			"text":     {ProjectID: "P1", Revision: "v1", Platform: "x", URL: "https://x.com/fixture/status/301", Text: "候选背景第一段落\n\n候选信号第二段落", Allowed: []EvidenceRole{Signal}},
		},
	}
	evidence := []Evidence{
		{ID: "E1", SourceID: "title", Role: Signal, Revision: in.Sources["title"].Stamp(), Quote: "候选信号甲乙"},
		{ID: "E2", SourceID: "captions", Role: Pattern, Revision: in.Sources["captions"].Stamp(), Quote: "结构片段甲乙"},
		{ID: "E3", SourceID: "facts", Role: Fact, Revision: in.Sources["facts"].Stamp(), Quote: "本项目记录甲乙"},
		{ID: "E4", SourceID: "text", Role: Signal, Revision: in.Sources["text"].Stamp(), Quote: "候选信号第二段落"},
	}
	return in, Proposal{Snapshot: in.Snapshot(), Reason: "只检验段落作用及其关系", RuleIDs: []string{"contrast"}, Evidence: evidence,
		Observations: []Observation{{EvidenceID: "E2", Reading: "结构观察甲", Uncertain: true}},
		Patterns:     []PatternCard{{ID: "F1", Function: "引出对照", When: "有两个可比较对象时", AnchorIDs: []string{"E2"}}},
		Beats: []Beat{
			{ID: "B1", Purpose: "问题与观众信号", PatternID: "F1", EvidenceIDs: []string{"E1", "E4"}},
			{ID: "B2", Purpose: "本项目已有事实", Claim: "fact", EvidenceIDs: []string{"E3"}},
			{ID: "B3", Purpose: "把说明接回问题", DependsOn: []string{"B1"}},
		},
	}
}

func outlineHas(result ReviewResult, code string) bool {
	for _, i := range result.Issues {
		if i.Code == code {
			return true
		}
	}
	return false
}

func TestOutlineStopsAtReviewWithTimedAndParagraphAnchors(t *testing.T) {
	in, p := outlineFixture()
	got := Validate(in, p)
	if got.State != Review || len(got.Issues) != 0 {
		t.Fatalf("review unavailable: %+v", got)
	}
	if got.Anchors["E2"].StartMS == nil || *got.Anchors["E2"].StartMS != 3000 || got.Anchors["E4"].Paragraph != 2 || got.Anchors["E4"].StartMS != nil {
		t.Fatalf("untrusted location or missing real anchor: %+v", got.Anchors)
	}
	p.Beats = p.Beats[:2]
	if got := Validate(in, p); got.State != Review {
		t.Fatalf("forced preset stage count: %+v", got)
	}
	raw, _ := json.Marshal(p)
	p2, err := DecodeProposal(raw)
	if err != nil || !reflect.DeepEqual(p2, p) {
		t.Fatalf("outline contract: %v %+v", err, p2)
	}
	if _, err := DecodeProposal([]byte(`{"Snapshot":"symbol","draft":"unrequested"}`)); err == nil {
		t.Fatal("accepted drafting data")
	}
	if _, err := DecodeProposal([]byte(`{"evidence":[{"id":"E1","startMs":101}]}`)); err == nil {
		t.Fatal("accepted model timestamp")
	}
}

func TestOutlineWaitsForFactOrCausalEvidence(t *testing.T) {
	in, p := outlineFixture()
	p.Beats[1].EvidenceIDs = []string{"E2"}
	got := Validate(in, p)
	if got.State != NeedEvidence || !outlineHas(got, "own_fact_missing") {
		t.Fatalf("reference passed as project proof: %+v", got)
	}
	p.Beats[1].Claim = "cause"
	p.Beats[1].EvidenceIDs = []string{"E3"}
	got = Validate(in, p)
	if got.State != NeedEvidence || !outlineHas(got, "causal_basis_missing") {
		t.Fatalf("observation passed as cause: %+v", got)
	}
	p.Beats[1].Claim = "fact"
	p.Evidence[1].SourceID = "title"
	p.Evidence[1].Revision = in.Sources["title"].Stamp()
	p.Evidence[1].Quote = "候选信号甲乙"
	got = Validate(in, p)
	if got.State != Rejected || !outlineHas(got, "evidence_role_mismatch") {
		t.Fatalf("title-only result counted as pattern: %+v", got)
	}
}

func TestOutlineRefreshOnlyChangesDependents(t *testing.T) {
	in, p := outlineFixture()
	src := in.Sources["captions"]
	src.Text = strings.ReplaceAll(src.Text, "片段", "改版")
	in.Sources["captions"] = src // change bytes even if the underlying record forgot to increment its revision
	got := Validate(in, p)
	if got.State != NeedsRefresh || !reflect.DeepEqual(got.StaleBeats, []string{"B1", "B3"}) {
		t.Fatalf("should only refresh dependent beats: %+v", got)
	}
	if _, has := got.Anchors["E3"]; !has {
		t.Fatal("unchanged own evidence was discarded")
	}
	if _, has := got.Anchors["E2"]; has {
		t.Fatal("stale span was accepted")
	}
	in.Rules["contrast"] = "rule-v2"
	got = Validate(in, p)
	if got.State != NeedsRefresh || !outlineHas(got, "intent_or_rules_changed") || len(got.Anchors) > 0 {
		t.Fatalf("old choice passed changed rules: %+v", got)
	}
}

func TestOutlineEnforcesSelectedSourcesAndOrder(t *testing.T) {
	cases := []struct {
		name, code string
		mutate     func(*Inputs, *Proposal)
	}{
		{"unsupported", "platform_not_allowed", func(in *Inputs, p *Proposal) {
			s := in.Sources["text"]
			s.URL = "https://www.youtube.com/watch?v=301"
			in.Sources["text"] = s
			p.Evidence[3].Revision = s.Stamp()
		}},
		{"other_project", "source_outside_project", func(in *Inputs, p *Proposal) {
			s := in.Sources["facts"]
			s.ProjectID = "P2"
			in.Sources["facts"] = s
			p.Evidence[2].Revision = s.Stamp()
		}},
		{"ghost", "source_not_selected", func(in *Inputs, p *Proposal) { p.Evidence[0].SourceID = "other" }},
		{"fabricated", "quote_not_found", func(in *Inputs, p *Proposal) { p.Evidence[1].Quote = "这段实际没有出现" }},
		{"duplicate_url", "duplicate_evidence", func(in *Inputs, p *Proposal) {
			s := in.Sources["title"]
			s.URL += "?utm_source=sample"
			in.Sources["alias"] = s
			e := p.Evidence[0]
			e.ID = "E5"
			e.SourceID = "alias"
			e.Revision = s.Stamp()
			p.Evidence = append(p.Evidence, e)
		}},
		{"ambiguous", "quote_is_ambiguous", func(in *Inputs, p *Proposal) {
			s := in.Sources["title"]
			s.Text += "。" + s.Text
			in.Sources["title"] = s
			p.Evidence[0].Revision = s.Stamp()
		}},
		{"cycle", "dependency_must_precede_beat", func(in *Inputs, p *Proposal) { p.Beats[0].DependsOn = []string{"B3"} }},
		{"rule", "unknown_or_repeated_rule", func(in *Inputs, p *Proposal) { p.RuleIDs = []string{"not-installed"} }},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			in, p := outlineFixture()
			c.mutate(&in, &p)
			got := Validate(in, p)
			if got.State != Rejected || !outlineHas(got, c.code) {
				t.Fatalf("expected %s: %+v", c.code, got)
			}
		})
	}
	in, p := outlineFixture()
	in.Intent = ""
	got := Validate(in, p)
	if got.State != NeedIntent || len(got.Issues) != 1 || !outlineHas(got, "one_focused_question") {
		t.Fatalf("should ask one question: %+v", got)
	}
}
