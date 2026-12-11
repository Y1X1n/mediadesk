package ai

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
)

// completeCodex calls the ChatGPT subscription backend (Responses API shape)
// with the OAuth access token. Translation is intentionally minimal:
// system -> instructions, chat messages -> input items, tools -> function
// tools, function_call output items -> ToolCalls.
func (s *Service) completeCodex(ctx context.Context, resolved ResolvedModel, req chatRequest) (Message, Usage, error) {
	systemParts := []string{}
	input := []any{}
	for _, m := range req.Messages {
		switch m.Role {
		case "system":
			if m.Content != "" {
				systemParts = append(systemParts, m.Content)
			}
		case "assistant":
			if m.Content != "" {
				input = append(input, map[string]any{
					"type": "message", "role": "assistant",
					"content": []any{map[string]any{"type": "output_text", "text": m.Content}},
				})
			}
			for _, tc := range m.ToolCalls {
				input = append(input, map[string]any{
					"type": "function_call", "call_id": tc.ID,
					"name": tc.Name, "arguments": tc.Arguments,
				})
			}
		case "tool":
			input = append(input, map[string]any{
				"type": "function_call_output", "call_id": m.ToolCallID, "output": m.Content,
			})
		default: // user and others
			input = append(input, map[string]any{
				"type": "message", "role": m.Role,
				"content": []any{map[string]any{"type": "input_text", "text": m.Content}},
			})
		}
	}
	body := map[string]any{
		"model":  resolved.ModelID,
		"input":  input,
		"stream": false,
		"store":  false,
	}
	if len(systemParts) > 0 {
		body["instructions"] = strings.Join(systemParts, "\n")
	}
	if req.MaxTokens > 0 {
		body["max_output_tokens"] = req.MaxTokens
	}
	if len(req.Tools) > 0 {
		tools := []any{}
		for _, t := range req.Tools {
			tools = append(tools, map[string]any{
				"type": "function", "name": t.Name,
				"description": t.Description, "parameters": json.RawMessage(t.Parameters),
			})
		}
		body["tools"] = tools
		body["tool_choice"] = "auto"
	}
	payload, _ := json.Marshal(body)
	base := strings.TrimRight(resolved.Provider.BaseURL, "/")
	httpReq, err := http.NewRequestWithContext(ctx, http.MethodPost, base+"/responses", bytes.NewReader(payload))
	if err != nil {
		return Message{}, Usage{}, err
	}
	httpReq.Header.Set("Content-Type", "application/json")
	httpReq.Header.Set("Authorization", "Bearer "+resolved.APIKey)
	if resolved.AccountID != "" {
		httpReq.Header.Set("ChatGPT-Account-Id", resolved.AccountID)
	}
	httpReq.Header.Set("originator", "mediadesk-go")
	resp, err := s.HTTPClient().Do(httpReq)
	if err != nil {
		return Message{}, Usage{}, err
	}
	defer resp.Body.Close()
	data, _ := io.ReadAll(resp.Body)
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return Message{}, Usage{}, providerHTTPError(resp.StatusCode, data)
	}
	var parsed struct {
		Output []struct {
			Type      string `json:"type"`
			CallID    string `json:"call_id"`
			Name      string `json:"name"`
			Arguments string `json:"arguments"`
			Content   []struct {
				Type string `json:"type"`
				Text string `json:"text"`
			} `json:"content"`
		} `json:"output"`
		Error *struct {
			Message string `json:"message"`
		} `json:"error"`
		Usage struct {
			InputTokens  int `json:"input_tokens"`
			OutputTokens int `json:"output_tokens"`
			TotalTokens  int `json:"total_tokens"`
		} `json:"usage"`
	}
	if json.Unmarshal(data, &parsed) != nil {
		return Message{}, Usage{}, fmt.Errorf("模型返回无可用内容")
	}
	if parsed.Error != nil && parsed.Error.Message != "" {
		return Message{}, Usage{}, fmt.Errorf("Codex 接口错误：%s", parsed.Error.Message)
	}
	out := Message{Role: "assistant"}
	for _, item := range parsed.Output {
		switch item.Type {
		case "message":
			for _, block := range item.Content {
				if block.Text != "" {
					out.Content += block.Text
				}
			}
		case "function_call":
			out.ToolCalls = append(out.ToolCalls, ToolCall{ID: item.CallID, Name: item.Name, Arguments: item.Arguments})
		}
	}
	usage := Usage{
		InputTokens:  parsed.Usage.InputTokens,
		OutputTokens: parsed.Usage.OutputTokens,
		TotalTokens:  parsed.Usage.TotalTokens,
	}
	if usage.TotalTokens == 0 {
		usage.TotalTokens = usage.InputTokens + usage.OutputTokens
	}
	if req.OnDelta != nil && out.Content != "" {
		req.OnDelta(out.Content)
	}
	return out, usage, nil
}
