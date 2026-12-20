package editorial

import (
	"encoding/json"
	"fmt"
	"strings"
	"testing"

	"mediadesk-go/internal/workflow"
)

func TestBookCatalogAndFlowScope(t *testing.T) {
	if len(catalog.Pages) != 77 || catalog.Title == "" {
		t.Fatal("catalog not loaded")
	}
	for i, p := range catalog.Pages {
		if p.ID != fmt.Sprintf("copy-%02d", i+1) || p.Chapter < 1 || p.Chapter > 9 || p.Advice == "" || p.Example == "" || p.Check == "" || p.Stage == "" {
			t.Fatal(p.ID)
		}
	}
	track := Track{}
	for _, flow := range workflow.Flows() {
		plan, err := track.snapshotGuides(flow, Input{})
		if err != nil || len(plan) != len(flow.Steps) {
			t.Fatal(flow.ID, err)
		}
		for _, step := range flow.Steps {
			if len(plan[step.ID]) != 2 {
				t.Fatal(step.ID)
			}
		}
		raw, _ := json.Marshal(plan)
		if strings.Contains(string(raw), "example") {
			t.Fatal("local exercise in task")
		}
	}
	f, _ := workflow.Lookup("C")
	for _, bad := range []map[string][]string{{"topics": {"copy-01"}}, {"idea": {"nonexistent"}}, {"draft": {"copy-03", "copy-03"}}, {"outline": {"copy-02", "copy-03", "copy-04"}}} {
		if _, err := track.snapshotGuides(f, Input{Guides: bad}); err == nil {
			t.Error(bad)
		}
	}
	plan, err := track.snapshotGuides(f, Input{Guides: map[string][]string{"idea": {}, "draft": {"copy-06"}}})
	if err != nil || len(plan["idea"]) != 0 || len(plan["draft"]) != 1 || plan["draft"][0].ID != "copy-06" {
		t.Fatal(plan, err)
	}
	off, on := true, false
	if err := track.method(Input{Action: "book", BookOff: &off}); err != nil {
		t.Fatal(err)
	}
	if got, _ := track.snapshotGuides(f, Input{}); len(got) != 0 {
		t.Fatal("track opt-out lost")
	}
	if got, _ := track.snapshotGuides(f, Input{BookOff: &on}); len(got) == 0 || !track.BookOff {
		t.Fatal("one task must not change defaults")
	}
	if plan["draft"][0].ID != "copy-06" {
		t.Fatal("old run mutated")
	}
}

func TestReviewAndProvenance(t *testing.T) {
	s := Service{}
	tr := Track{}
	source := Source{Platform: "own", Kind: "works", Approved: true, Title: "书店", Text: "第一位顾客  把旧地图摊开。"}
	key, err := tr.add(Input{Source: source})
	if err != nil {
		t.Fatal(err)
	}
	source.Text = "第一位顾客\n把旧地图摊开。"
	source.Title = "改了标题"
	source.Platform = "douyin"
	source.URL = "https://www.douyin.com/video/123456"
	other, err := tr.add(Input{Source: source})
	if err != nil || key != other || len(tr.Materials) != 1 {
		t.Fatal("duplicate text", err)
	}
	flow, _ := workflow.Lookup("B")
	r := Run{ID: "learning", StepID: "method", Flow: flow, Works: []string{key}, Outputs: map[string]Output{}, Hashes: map[string]string{key: hash(tr.Materials[0])}}
	o := Output{Title: "从物件讲人", Text: "先写一个动作", Fit: "物件有来历", Avoid: "没有现场记录", Quotes: []Quote{{ID: key, Text: "捡起地图"}}}
	if s.accept(&tr, &r, o) == nil {
		t.Fatal("fabricated quote")
	}
	o.Quotes[0].Text = "把旧地图摊开"
	missing := o
	missing.Avoid = ""
	if s.accept(&tr, &r, missing) == nil {
		t.Fatal("missing boundary")
	}
	if err := s.accept(&tr, &r, o); err != nil {
		t.Fatal(err)
	}
	first := r.LearnedID
	if _, err = tr.methods([]string{first}); err == nil || len(tr.shareable()) != 0 {
		t.Fatal("unreviewed method available")
	}
	if tr.method(Input{Action: "toggle", MethodID: first}) == nil {
		t.Fatal("bypassed review")
	}
	if tr.proposeMethod("repeated", o) != first || len(tr.Methods) != 1 {
		t.Fatal("duplicate method")
	}
	if err = tr.method(Input{Action: "accept", MethodID: first, Confirmed: true}); err != nil {
		t.Fatal(err)
	}
	snap, _ := tr.methods(nil)
	if len(snap) != 1 || len(methodBriefs(snap)[0].Quotes) != 0 || len(snap[0].Quotes) != 1 {
		t.Fatal("evidence leaked or lost")
	}
	o.Text = "先用顾客的问题引出物件"
	second := tr.proposeMethod("other", o)
	tr.markConflicts()
	if tr.Methods[0].ConflictID != first {
		t.Fatal("conflict not visible")
	}
	if tr.method(Input{Action: "accept", MethodID: second, Confirmed: true}) == nil {
		t.Fatal("silently replaced")
	}
	if err = tr.method(Input{Action: "replace", MethodID: second, Confirmed: true, SourceID: first}); err != nil {
		t.Fatal(err)
	}
	if tr.Methods[1].Enabled || !tr.Methods[0].Enabled || !snap[0].Enabled {
		t.Fatal("replacement or snapshot")
	}
	if err = s.source(&tr, Input{Action: "remove", SourceID: key}); err != nil {
		t.Fatal(err)
	}
	if len(tr.shareable()) != 0 || tr.method(Input{Action: "accept", MethodID: second, Confirmed: true}) == nil {
		t.Fatal("missing original")
	}
	o.Title = "另一个角度"
	third := tr.proposeMethod("third", o)
	if tr.method(Input{MethodID: third, Action: "dismiss"}) != nil || tr.Methods[0].Review != "dismissed" {
		t.Fatal("dismiss")
	}
	noRule := Run{StepID: "method", Flow: flow, Outputs: map[string]Output{}}
	if s.accept(&tr, &noRule, Output{SkipReason: "只有一句口号"}) != nil || len(tr.Methods) != 3 || noRule.Outputs["method"].SkipReason == "" {
		t.Fatal("skip without method")
	}
}
