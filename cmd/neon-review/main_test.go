package main

import (
	"encoding/json"
	"strings"
	"testing"

	"mediadesk-go/internal/editorial"
)

func TestSeparateReading(t *testing.T) {
	var task editorial.Task
	task.Step.ID = "listen"
	task.Packet = &editorial.ReviewPacket{Body: "clean text", Question: "hidden"}
	task.Materials = []editorial.Source{{Text: "original", Title: "episode number"}}
	task.Commission = &editorial.Commission{Brief: editorial.Brief{Decision: "choice"}}
	task.Request = "notes"
	task.Profile.Facts = "facts"
	task.Outputs = map[string]editorial.Output{"draft": {Check: "hint"}}
	b, _ := json.Marshal(payload(task))
	if string(b) != `{"body":"clean text"}` {
		t.Fatal(string(b))
	}
	task.Step.ID = "audit"
	b, _ = json.Marshal(payload(task))
	for _, s := range []string{"original", "episode number", "clean text", "choice", "facts"} {
		if !strings.Contains(string(b), s) {
			t.Error(s)
		}
	}
	if strings.Contains(string(b), "hint") {
		t.Fatal("writer note leaked")
	}
}

func TestFreshSession(t *testing.T) {
	const response = `{"event":"init","conversation_id":"z","init":{"model":"gemini-4-neon-high"}}
{"event":"step_update","step_update":{"step_type":"agent_response"}}
{"event":"result","result":{"conversation_id":"z","status":"SUCCESS","num_turns":1,"response":"{\"R1\":{\"listening\":{\"meaning\":\"test\",\"why\":\"example\"}}}"}}`
	out, _, err := readReply(strings.NewReader(response))
	if err != nil || out["R1"].Listening == nil {
		t.Fatal(err)
	}
	for _, pair := range [][2]string{
		{model, "other"}, {"SUCCESS", "ERROR"}, {"agent_response", "tool_call"},
		{`"num_turns":1`, `"num_turns":2`}, {`"conversation_id":"z"`, `"conversation_id":"x"`},
	} {
		if _, _, err := readReply(strings.NewReader(strings.Replace(response, pair[0], pair[1], 1))); err == nil {
			t.Errorf("unexpected acceptance: %s", pair[0])
		}
	}
}
