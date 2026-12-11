package ai

import (
	"net/http"
	"strings"
	"testing"
)

func TestReadCodexStream(t *testing.T) {
	sse := strings.Join([]string{
		`event: response.output_text.delta`,
		`data: {"type":"response.output_text.delta","delta":"OK"}`,
		``,
		`event: response.output_item.done`,
		`data: {"type":"response.output_item.done","item":{"type":"function_call","call_id":"call_1","name":"echo","arguments":"{\"x\":1}"}}`,
		``,
		`event: response.completed`,
		`data: {"type":"response.completed","response":{"output":[{"type":"message","content":[{"type":"output_text","text":"OK"}]}],"usage":{"input_tokens":11,"output_tokens":7,"total_tokens":18}}}`,
		``,
	}, "\n")
	resp := &http.Response{Body: ioNopCloser{strings.NewReader(sse)}}
	svc := &Service{}
	var deltas []string
	msg, usage, err := svc.readCodexStream(resp, chatRequest{OnDelta: func(s string) { deltas = append(deltas, s) }})
	if err != nil {
		t.Fatal(err)
	}
	if msg.Content != "OK" {
		t.Fatalf("content=%q", msg.Content)
	}
	if len(msg.ToolCalls) != 1 || msg.ToolCalls[0].Name != "echo" || msg.ToolCalls[0].ID != "call_1" {
		t.Fatalf("toolcalls=%+v", msg.ToolCalls)
	}
	if usage.InputTokens != 11 || usage.OutputTokens != 7 || usage.TotalTokens != 18 {
		t.Fatalf("usage=%+v", usage)
	}
	if len(deltas) != 1 || deltas[0] != "OK" {
		t.Fatalf("deltas=%v", deltas)
	}
}

type ioNopCloser struct{ *strings.Reader }

func (ioNopCloser) Close() error { return nil }
