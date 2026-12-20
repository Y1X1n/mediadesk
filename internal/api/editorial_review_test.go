package api

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestWritingAndIndependentAudit(t *testing.T) {
	h, _ := newTestServer(t)
	d := deskTest{t, h, ""}
	d.profile("Review")
	topic := d.write("editorial.topic", map[string]any{"title": "Which slot?"})
	r := d.write("workflow.decide", map[string]any{"topicId": topic["topicId"], "flowId": "C", "confirmed": true, "executor": "Codex", "reviewer": "DSH", "autoMatch": true})
	step := func(id string, out map[string]any, bad bool) {
		t.Helper()
		if r["stepId"] != id {
			t.Fatalf("expected %s got %v", id, r)
		}
		actor := "Codex"
		if id == "listen" || id == "audit" {
			actor = "DSH"
		}
		claim := d.write("workflow.claim", map[string]any{"executor": actor, "revision": r["revision"], "runId": r["runId"], "stepId": id})
		args := map[string]any{"trackId": d.key, "runId": r["runId"], "revision": claim["revision"], "executor": actor, "leaseId": claim["leaseId"], "action": "task"}
		task := mustData(t, call(t, h, "workflow.read", args))
		if id == "listen" || id == "audit" {
			j, _ := json.Marshal(task)
			if strings.Contains(string(j), "private-choice") || task["packet"] == nil || task["rework"] != nil || task["practice"] != nil {
				t.Fatalf("leak in review")
			}
		}
		if id == "match" && task["library"] == nil {
			t.Fatal("missing approved methods")
		}
		if id == "listen" {
			b, _ := json.Marshal(task)
			if task["topic"] != nil || task["commission"] != nil || strings.Contains(string(b), "Which slot") || strings.Contains(string(b), "Friday only") || len(task["packet"].(map[string]any)) != 1 {
				t.Fatal("blind review leaked context")
			}
		}
		if id == "audit" && task["packet"].(map[string]any)["listening"] == nil {
			t.Fatal("missing first read")
		}
		if id == "draft" {
			b, _ := json.Marshal(task)
			if strings.Contains(string(b), "internal guard") {
				t.Fatal("checklist in writer task")
			}
		}
		delete(args, "action")
		args["stepId"] = id
		args["output"] = out
		if bad {
			args["requestId"] = newUUID()
			if call(t, h, "workflow.submit", args).OK {
				t.Fatal("invalid output accepted", id)
			}
			r = d.write("workflow.control", map[string]any{"runId": r["runId"], "revision": claim["revision"], "action": "transfer", "executor": actor})
			return
		}
		r = d.write("workflow.submit", args)
		if id != "audit" && r["candidate"] != nil {
			t.Fatal("premature candidate")
		}
	}
	step("evidence", map[string]any{"text": "Friday only", "quotes": []any{}}, false)
	step("judgment", map[string]any{"text": "Mornings", "question": "When?", "checks": []string{"internal guard"}}, false)
	step("form", map[string]any{"text": "What is open", "title": "notice", "check": "No interview"}, false)
	step("match", map[string]any{"text": "private-choice", "selection": map[string]any{"approach": "unit", "picks": []any{}}}, false)
	idea := func(v string) any {
		return map[string]any{"title": v, "speaker": "staff", "answer": "Friday", "approach": "unit", "detail": v}
	}
	step("idea", map[string]any{"ideas": []any{idea("hours"), idea("calendar")}, "choice": 1, "check": "private-choice"}, false)
	step("outline", map[string]any{"parts": []any{map[string]any{"title": "Hours", "detail": "schedule", "turn": "when", "basis": "calendar"}}}, false)
	step("draft", map[string]any{"text": "Friday", "check": "private-choice"}, true)
	step("draft", map[string]any{"text": "Friday?", "check": "private-choice 2"}, false)
	listen := func(quote string) map[string]any {
		return map[string]any{"listening": map[string]any{"meaning": "opening hours", "keep": quote, "why": "Names a day."}}
	}
	step("listen", listen("bad quote"), true)
	step("listen", listen("Friday?"), false)
	audit := func(v, target, answer string) map[string]any {
		return map[string]any{"audit": map[string]any{"verdict": v, "target": target, "answer": "time slot", "feedback": "include time", "facts": "calendar", "voice": "informal", "coverage": func() []string {
			if answer == "" {
				return nil
			}
			return []string{answer}
		}()}}
	}
	step("audit", audit("pass", "", "Friday?"), true)
	step("audit", audit("return", "draft", ""), false)
	if r["candidate"] != nil {
		t.Fatal("rejected draft promoted")
	}
	step("draft", map[string]any{"text": "Friday morning.", "check": "specified time"}, false)
	step("listen", listen("Friday morning."), false)
	step("audit", audit("pass", "", "not present"), true)
	step("audit", audit("pass", "", ""), false)
	if r["candidate"] == nil || r["state"] != "completed" {
		t.Fatal(r)
	}
	full := d.view()["runs"].([]any)[0].(map[string]any)
	if len(full["returns"].([]any)) != 1 {
		t.Fatal("rework lost")
	}
}
