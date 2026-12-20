package editorial

import (
	"strings"
	"testing"
)

func TestReadingMethodScope(t *testing.T) {
	s := Service{}
	item := Source{ID: "paper", Kind: "works", Platform: "own", Text: "page", Approved: true, Date: now()}
	phases := "选题　question\n构思　idea\n分段　order\n对稿　review"
	method := Method{ID: "chosen", Title: "time", Text: phases, Enabled: true, Review: "accepted", Fit: "when", Avoid: "unless", Quotes: []Quote{{ID: item.ID, Text: "page"}}}
	tr := Track{Profile: Profile{Hours: 12}, Materials: []Source{item}, Leases: map[string]string{}, Methods: []Method{
		{ID: "unrelated", Text: "legacy", Enabled: true},
		{ID: "pending", Text: "pending", Review: "pending", Quotes: method.Quotes},
		method,
	}}
	r, err := s.start(&tr, Input{FlowID: "A", Executor: "operator"}, false)
	if err != nil || len(r.Methods) != 1 || r.Methods[0].ID != method.ID {
		t.Fatal("method selection", err)
	}
	tr.Methods[2].Text = "changed"
	r.State = "running"
	tr.Leases[r.ID] = "lease"
	task, err := s.task(&tr, r, "lease")
	if err != nil || len(task.Methods) != 1 || task.Methods[0].Text != "question" || len(task.Methods[0].Quotes) > 0 || task.Methods[0].Avoid != "unless" {
		t.Fatal("task", err)
	}
	r.presentMethods()
	if r.Practice["topics"].Applied[0].Action != "question" {
		t.Fatal("manual guidance differs")
	}
	for step, expected := range map[string]string{"topics": "question", "research": "question", "reference": "idea", "idea": "idea", "outline": "order", "draft": "review", "revise": "review"} {
		if got := r.stepMethods(step)[0]; got.Text != expected || len(got.Quotes) != 0 || got.Fit != "when" {
			t.Error(step, got)
		}
	}
	if r.Methods[0].Text != phases || len(r.Methods[0].Quotes) != 1 {
		t.Fatal("snapshot changed")
	}
	for _, text := range []string{"normal", phases + "\nextra", strings.Replace(phases, "构思", "other", 1)} {
		if methodAction(text, "topics") != text {
			t.Error("unstructured method was truncated")
		}
	}
	tr.Topics = []Topic{{ID: "topic", Sources: []string{item.ID}}}
	for _, in := range []Input{{FlowID: "C", TopicID: "topic"}, {FlowID: "D", Works: []string{item.ID}}} {
		got, err := tr.chooseMethods(in, nil)
		if err != nil || len(got) != 1 || got[0].ID != method.ID {
			t.Fatal("wrong recommendation", err)
		}
	}
	if _, err = s.start(&tr, Input{FlowID: "A", Methods: []string{"pending"}}, false); err == nil {
		t.Fatal("pending method used")
	}
	r, err = s.start(&tr, Input{FlowID: "A", Methods: []string{}}, false)
	if err != nil || len(r.Methods) != 0 {
		t.Fatal("opt-out ignored")
	}
	if _, err = s.start(&tr, Input{FlowID: "C", TopicID: "topic", Confirmed: true}, false); err == nil {
		t.Fatal("bypassed decision")
	}
}

func TestOriginalRecordIntegrity(t *testing.T) {
	tr := Track{}
	item := Source{Approved: true, Platform: "douyin", Kind: "works", URL: "https://www.douyin.com/video/10001", Title: "page", Text: " first\nsecond! "}
	one, err := tr.add(Input{Source: item})
	if err != nil {
		t.Fatal(err)
	}
	item.URL = "https://www.douyin.com/video/10002"
	two, err := tr.add(Input{Source: item})
	if err != nil || one == two || len(tr.Materials) != 2 || tr.Materials[0].Text != item.Text {
		t.Fatal("distinct link or whitespace lost", err)
	}
	again, err := tr.add(Input{Source: item})
	if err != nil || again != two || len(tr.Materials) != 2 {
		t.Fatal("duplicate link", err)
	}
	r := Run{StepID: "analysis", Works: []string{two}, Hashes: map[string]string{two: hash(tr.Materials[0])}, Outputs: map[string]Output{}}
	s := Service{}
	valid := "【原稿】\n first\n\n【编导拆解】\nopen\n\n【原稿】\nsecond! \n【编导拆解】\nclose"
	if err := s.accept(&tr, &r, Output{Text: valid}); err != nil {
		t.Fatal(err)
	}
	for _, body := range []string{strings.Replace(valid, "!", "?", 1), strings.Replace(valid, "first\n", "first", 1), strings.Split(valid, "\n\n【原稿】")[0]} {
		if err := s.accept(&tr, &r, Output{Text: body}); err == nil {
			t.Fatal("changed or truncated text accepted")
		}
	}
	if r.Outputs["analysis"].Text != valid {
		t.Fatal("original overwritten")
	}
}
