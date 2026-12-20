package ai

import (
	"bufio"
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
	// The ChatGPT Codex backend requires streaming (stream:true); deltas are
	// accumulated and tool calls are taken from item/completed events.
	body := map[string]any{
		"model":  resolved.ModelID,
		"input":  input,
		"stream": true,
		"store":  false,
	}
	if len(systemParts) > 0 {
		body["instructions"] = strings.Join(systemParts, "\n")
	}
	if req.MaxTokens > 0 {
		v := req.MaxTokens
		if v < 16 {
			v = 16 // Codex backend minimum max_output_tokens
		}
		body["max_output_tokens"] = v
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
	applyProviderHeaders(httpReq, resolved.Provider.Headers)

	resp, err := s.sendCompletion(httpReq, req.declaredEndpoint)
	if err != nil {
		return Message{}, Usage{}, err
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		data, _ := io.ReadAll(resp.Body)
		return Message{}, Usage{}, providerHTTPError(resp.StatusCode, data)
	}
	return s.readCodexStream(resp, req)
}

// readCodexStream consumes the Responses SSE stream: output_text deltas for
// content, output_item.done / response.completed for tool calls and usage.
func (s *Service) readCodexStream(resp *http.Response, req chatRequest) (Message, Usage, error) {
	out := Message{Role: "assistant"}
	usage := Usage{}
	toolByCallID := map[string]ToolCall{}
	toolOrder := []string{}
	scanner := bufio.NewScanner(resp.Body)
	scanner.Buffer(make([]byte, 0, 64*1024), 4*1024*1024)
	var eventType string
	for scanner.Scan() {
		line := scanner.Text()
		if strings.HasPrefix(line, "event:") {
			eventType = strings.TrimSpace(strings.TrimPrefix(line, "event:"))
			continue
		}
		if !strings.HasPrefix(line, "data:") {
			continue
		}
		dataStr := strings.TrimSpace(strings.TrimPrefix(line, "data:"))
		if dataStr == "" || dataStr == "[DONE]" {
			continue
		}
		var evt struct {
			Type  string `json:"type"`
			Delta string `json:"delta"`
			Item  *struct {
				Type      string `json:"type"`
				CallID    string `json:"call_id"`
				Name      string `json:"name"`
				Arguments string `json:"arguments"`
			} `json:"item"`
			Response *struct {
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
				Usage *struct {
					InputTokens  int `json:"input_tokens"`
					OutputTokens int `json:"output_tokens"`
					TotalTokens  int `json:"total_tokens"`
				} `json:"usage"`
				Error *struct {
					Message string `json:"message"`
				} `json:"error"`
			} `json:"response"`
		}
		if json.Unmarshal([]byte(dataStr), &evt) != nil {
			continue
		}
		if evt.Type == "" {
			evt.Type = eventType
		}
		switch evt.Type {
		case "response.output_text.delta":
			out.Content += evt.Delta
			if req.OnDelta != nil && evt.Delta != "" {
				req.OnDelta(evt.Delta)
			}
		case "response.output_item.done":
			if evt.Item != nil && evt.Item.Type == "function_call" {
				tc := ToolCall{ID: evt.Item.CallID, Name: evt.Item.Name, Arguments: evt.Item.Arguments}
				if _, exists := toolByCallID[tc.ID]; !exists {
					toolOrder = append(toolOrder, tc.ID)
				}
				toolByCallID[tc.ID] = tc
			}
		case "response.completed":
			if evt.Response != nil {
				if evt.Response.Error != nil && evt.Response.Error.Message != "" {
					return Message{}, Usage{}, fmt.Errorf("Codex 接口错误：%s", evt.Response.Error.Message)
				}
				for _, item := range evt.Response.Output {
					if item.Type == "function_call" {
						tc := ToolCall{ID: item.CallID, Name: item.Name, Arguments: item.Arguments}
						if _, exists := toolByCallID[tc.ID]; !exists {
							toolOrder = append(toolOrder, tc.ID)
						}
						toolByCallID[tc.ID] = tc
					}
					if item.Type == "message" && out.Content == "" {
						for _, block := range item.Content {
							out.Content += block.Text
						}
					}
				}
				if evt.Response.Usage != nil {
					usage = Usage{
						InputTokens:  evt.Response.Usage.InputTokens,
						OutputTokens: evt.Response.Usage.OutputTokens,
						TotalTokens:  evt.Response.Usage.TotalTokens,
					}
				}
			}
		case "response.failed", "error":
			return Message{}, Usage{}, fmt.Errorf("Codex 接口错误：%s", dataStr)
		}
	}
	if err := scanner.Err(); err != nil {
		return Message{}, Usage{}, err
	}
	for _, id := range toolOrder {
		out.ToolCalls = append(out.ToolCalls, toolByCallID[id])
	}
	if usage.TotalTokens == 0 {
		usage.TotalTokens = usage.InputTokens + usage.OutputTokens
	}
	if out.Content == "" && len(out.ToolCalls) == 0 {
		return Message{}, Usage{}, fmt.Errorf("模型返回无可用内容")
	}
	return out, usage, nil
}
