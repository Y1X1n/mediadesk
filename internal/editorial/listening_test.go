package editorial

import (
	"encoding/json"
	"mediadesk-go/internal/workflow"
	"strings"
	"testing"
)

func TestTwoPassScope(t *testing.T) {
	m := Method{ID: "rule", Title: "method", Text: "选题　premise\n构思　idea\n分段　turn\n对稿　internal check", Avoid: "limit"}
	r := Run{Flow: workflow.Flow{Version: 6, Steps: []workflow.Step{{ID: "draft"}, {ID: "listen"}, {ID: "audit"}}}, Methods: []Method{m}, Outputs: map[string]Output{"draft": {Text: "candidate"}, "judgment": {Text: "hidden decision", Question: "main", Checks: []string{"guard"}}}}
	task := Task{Outputs: r.Outputs, Guides: []Guide{{Advice: "usable", Check: "check"}}}
	r.StepID = "draft"
	r.isolate(&task)
	if len(task.Outputs["judgment"].Checks) > 0 || task.Guides[0].Check != "" || len(r.Outputs["judgment"].Checks) != 1 || strings.Contains(r.stepMethods("draft")[0].Text, "internal check") {
		t.Fatal("writer scope")
	}
	create := func() Task {
		return Task{Profile: Profile{Business: "hidden business", Facts: "allowed facts"}, Request: "hidden request", Topic: &Topic{Title: "title", Reason: "hidden reason"}, Outputs: r.Outputs, Manuscript: "prior", Materials: []Source{{Text: "source"}}, Methods: []Method{m}, Commission: &Commission{Brief: Brief{Position: "hidden position", Decision: "main"}}}
	}
	task = create()
	r.StepID = "listen"
	r.isolate(&task)
	b, _ := json.Marshal(task)
	for _, v := range []string{"hidden", "allowed facts", "internal check", "guard", "source", "title", "prior"} {
		if strings.Contains(string(b), v) {
			t.Fatalf("leaked %s", v)
		}
	}
	if task.Packet.Body != "candidate" {
		t.Fatal("missing draft")
	}
	r.Outputs["listen"] = Output{Listening: &Listening{Meaning: "meaning", Why: "why"}}
	r.StepID = "audit"
	task = create()
	r.isolate(&task)
	b, _ = json.Marshal(task)
	if strings.Contains(string(b), "hidden") || task.Packet.Listening.Meaning != "meaning" || len(task.Packet.Checks) != 2 || len(task.Materials) != 1 || len(task.Packet.Targets) != 1 {
		t.Fatal("bad fact review scope", string(b))
	}
	r.Flow.Version = 5
	r.Outputs["judgment"] = Output{Points: []string{"where"}}
	task = create()
	r.isolate(&task)
	if len(task.Packet.Points) != 1 || task.Packet.Listening != nil {
		t.Fatal("old review changed")
	}
}
