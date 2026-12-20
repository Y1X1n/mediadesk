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
	"time"
)

type ToolCall struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	Arguments string `json:"arguments"`
}

type Message struct {
	Role        string            `json:"role"`
	Content     string            `json:"content"`
	Attachments []MediaAttachment `json:"attachments,omitempty"`
	ToolCalls   []ToolCall        `json:"toolCalls,omitempty"`
	ToolCallID  string            `json:"toolCallId,omitempty"`
	Name        string            `json:"name,omitempty"`
}

type ToolDef struct {
	Name        string          `json:"name"`
	Description string          `json:"description"`
	Parameters  json.RawMessage `json:"parameters"`
}

type Usage struct {
	InputTokens  int     `json:"input"`
	OutputTokens int     `json:"output"`
	CacheRead    int     `json:"cacheRead"`
	CacheWrite   int     `json:"cacheWrite"`
	TotalTokens  int     `json:"total"`
	CostTotal    float64 `json:"costTotal"`
}

func (u *Usage) add(o Usage) {
	u.InputTokens += o.InputTokens
	u.OutputTokens += o.OutputTokens
	u.CacheRead += o.CacheRead
	u.CacheWrite += o.CacheWrite
	u.TotalTokens += o.TotalTokens
	u.CostTotal += o.CostTotal
}

func (s *Service) modelsConfig() map[string]any {
	var cfg map[string]any
	if ok, _ := s.Store.GetSetting("models.default", &cfg); !ok || cfg == nil {
		return map[string]any{"chat": nil, "utility": nil, "image": nil}
	}
	return cfg
}

type ResolvedModel struct {
	Provider  ProviderConfig
	ModelID   string
	APIKey    string
	AuthType  string // "api_key" | "oauth"
	AccountID string // Codex subscription account id (OAuth only)
}

const retiredProviderID = "ollama"

// Resolve picks the configured selection for a slot, falling back to the
// first provider that has a key configured.
func (s *Service) Resolve(kind string) (ResolvedModel, error) {
	cfg := s.modelsConfig()
	if sel, ok := cfg[kind].(map[string]any); ok && sel["provider"] == retiredProviderID {
		return ResolvedModel{}, fmt.Errorf("原模型已停用，请在「设置 → 模型服务」重新选择在线模型")
	}
	providers := s.allProviders()
	pick := func(selRaw any) (ResolvedModel, bool) {
		sel, _ := selRaw.(map[string]any)
		if sel == nil {
			return ResolvedModel{}, false
		}
		pid, _ := sel["provider"].(string)
		mid, _ := sel["id"].(string)
		if pid == "" {
			return ResolvedModel{}, false
		}
		for _, p := range providers {
			if p.ID == pid {
				if mid == "" && len(p.Models) > 0 {
					mid = p.Models[0]
				}
				key, authType, accountID := s.providerCredential(pid)
				return ResolvedModel{Provider: p, ModelID: mid, APIKey: key, AuthType: authType, AccountID: accountID}, true
			}
		}
		return ResolvedModel{}, false
	}
	if resolved, ok := pick(cfg[kind]); ok && resolved.ModelID != "" {
		if strings.TrimSpace(resolved.APIKey) != "" || resolved.Provider.NoKeyAllowed {
			return resolved, nil
		}
		// configured selection without a key: fall through to a keyed provider if one exists
		for _, p := range providers {
			key, authType, accountID := s.providerCredential(p.ID)
			if p.ID != resolved.Provider.ID && strings.TrimSpace(key) != "" && len(p.Models) > 0 {
				return ResolvedModel{Provider: p, ModelID: p.Models[0], APIKey: key, AuthType: authType, AccountID: accountID}, nil
			}
		}
		return resolved, nil
	}
	for _, p := range providers {
		key, authType, accountID := s.providerCredential(p.ID)
		if strings.TrimSpace(key) == "" || len(p.Models) == 0 {
			continue
		}
		return ResolvedModel{Provider: p, ModelID: p.Models[0], APIKey: key, AuthType: authType, AccountID: accountID}, nil
	}
	return ResolvedModel{}, fmt.Errorf("尚未配置任何可用的模型服务，请先在设置里填入 API Key 或完成 OAuth 订阅登录")
}

func (s *Service) HTTPClient() *http.Client {
	return &http.Client{Timeout: 180 * time.Second}
}

type chatRequest struct {
	Messages  []Message
	Tools     []ToolDef
	MaxTokens int
	Stream    bool
	OnDelta   func(string)
	// Mode is "chat" or "utility"; consumed by the compat layer.
	Mode             string
	declaredEndpoint bool
}

func (s *Service) Complete(ctx context.Context, resolved ResolvedModel, req chatRequest) (Message, Usage, error) {
	var msg Message
	var usage Usage
	var err error
	switch resolved.Provider.Protocol {
	case "codex-responses":
		msg, usage, err = s.completeCodex(ctx, resolved, req)
	case "anthropic-messages":
		msg, usage, err = s.completeAnthropic(ctx, resolved, req)
	case "google-generate":
		msg, usage, err = s.completeGoogle(ctx, resolved, req)
	default:
		msg, usage, err = s.completeOpenAI(ctx, resolved, req)
	}
	if err == nil && (usage.InputTokens > 0 || usage.OutputTokens > 0) {
		s.recordUsage(resolved.Provider.ID, resolved.ModelID, usage)
	}
	return msg, usage, err
}

func (s *Service) CompleteText(ctx context.Context, kind, system, user string, maxTokens int) (string, Usage, error) {
	resolved, err := s.Resolve(kind)
	if err != nil {
		return "", Usage{}, err
	}
	mode := "chat"
	if kind == "utility" {
		mode = "utility"
	}
	msg, usage, err := s.Complete(ctx, resolved, chatRequest{
		Messages:  []Message{{Role: "system", Content: s.sopPrefixCtx(ctx) + system}, {Role: "user", Content: user}},
		MaxTokens: maxTokens,
		Mode:      mode,
	})
	if err != nil {
		return "", usage, err
	}
	return strings.TrimSpace(msg.Content), usage, nil
}

// CompleteJSON asks for a JSON object and parses the first JSON object found.
// Smaller models occasionally emit a stray bracket or a trailing comma, so a
// single repair round-trip is attempted before giving up.
func (s *Service) CompleteJSON(ctx context.Context, kind, system, user string, maxTokens int) (map[string]any, Usage, error) {
	const suffix = "\n\n严格输出一个 JSON 对象，不要 Markdown 代码围栏，不要任何额外解释。"
	text, usage, err := s.CompleteText(ctx, kind, system, user+suffix, maxTokens)
	if err != nil {
		return nil, usage, err
	}
	if strings.TrimSpace(text) == "" && usage.OutputTokens > 0 {
		// Thinking models can burn the whole budget on reasoning and return no
		// visible content; retry once with a larger output budget.
		bigger := maxTokens * 3
		if bigger > 16000 {
			bigger = 16000
		}
		if bigger > maxTokens {
			if retryText, retryUsage, retryErr := s.CompleteText(ctx, kind, system, user+suffix, bigger); retryErr == nil && strings.TrimSpace(retryText) != "" {
				text = retryText
				usage.add(retryUsage)
			}
		}
	}
	obj, parseErr := ExtractJSONObject(text)
	if parseErr == nil {
		return obj, usage, nil
	}
	if usage.OutputTokens >= maxTokens && maxTokens < 16000 {
		// The answer was cut off by the token cap, so repairing it cannot help:
		// ask again with a bigger output budget instead.
		bigger := maxTokens * 2
		if bigger > 16000 {
			bigger = 16000
		}
		if longer, longerUsage, longerErr := s.CompleteText(ctx, kind, system, user+suffix, bigger); longerErr == nil {
			usage.add(longerUsage)
			longerObj, retryErr := ExtractJSONObject(longer)
			if retryErr == nil {
				return longerObj, usage, nil
			}
			text, parseErr = longer, retryErr
		}
	}
	repairUser := user + suffix +
		"\n\n你上一次的输出不是合法 JSON（" + parseErr.Error() + "）。请检查数组与对象的括号、逗号是否成对，重新只输出一个合法 JSON 对象，不要解释。\n上一次输出：\n" +
		truncateRunes(text, 3000)
	repaired, repairUsage, repairErr := s.CompleteText(ctx, kind, system, repairUser, maxTokens)
	usage.add(repairUsage)
	if repairErr == nil {
		if obj, retryErr := ExtractJSONObject(repaired); retryErr == nil {
			return obj, usage, nil
		}
	}
	head := strings.TrimSpace(truncateRunes(text, 120))
	if repairErr != nil {
		return nil, usage, fmt.Errorf("模型返回的不是合法 JSON: %w（自动重试也失败：%v；开头：%s）", parseErr, repairErr, head)
	}
	return nil, usage, fmt.Errorf("模型返回的不是合法 JSON: %w（自动重试后仍不合法；开头：%s）", parseErr, head)
}

func ExtractJSONObject(text string) (map[string]any, error) {
	cleaned := strings.TrimSpace(text)
	cleaned = strings.TrimPrefix(cleaned, "```json")
	cleaned = strings.TrimPrefix(cleaned, "```")
	cleaned = strings.TrimSuffix(strings.TrimSpace(cleaned), "```")
	start := strings.Index(cleaned, "{")
	if start < 0 {
		return nil, fmt.Errorf("未找到 JSON 对象")
	}
	depth := 0
	inString := false
	escaped := false
	for i := start; i < len(cleaned); i++ {
		c := cleaned[i]
		if escaped {
			escaped = false
			continue
		}
		if c == '\\' {
			escaped = true
			continue
		}
		if c == '"' {
			inString = !inString
			continue
		}
		if inString {
			continue
		}
		if c == '{' {
			depth++
		} else if c == '}' {
			depth--
			if depth == 0 {
				var obj map[string]any
				if err := json.Unmarshal([]byte(cleaned[start:i+1]), &obj); err != nil {
					return nil, err
				}
				return obj, nil
			}
		}
	}
	return nil, fmt.Errorf("JSON 对象不完整")
}

// ---------- OpenAI-compatible ----------

type openAIToolCall struct {
	ID       string `json:"id"`
	Index    int    `json:"index"`
	Type     string `json:"type"`
	Function struct {
		Name      string `json:"name"`
		Arguments string `json:"arguments"`
	} `json:"function"`
}

func renderOpenAIMessages(messages []Message) []map[string]any {
	out := []map[string]any{}
	for _, m := range messages {
		entry := map[string]any{"role": m.Role}
		switch m.Role {
		case "assistant":
			entry["content"] = m.Content
			if len(m.ToolCalls) > 0 {
				calls := []map[string]any{}
				for _, tc := range m.ToolCalls {
					calls = append(calls, map[string]any{
						"id": tc.ID, "type": "function",
						"function": map[string]any{"name": tc.Name, "arguments": tc.Arguments},
					})
				}
				entry["tool_calls"] = calls
			}
		case "tool":
			entry["tool_call_id"] = m.ToolCallID
			entry["content"] = m.Content
		default:
			entry["content"] = renderOpenAIContent(m)
		}
		out = append(out, entry)
	}
	return out
}

func openAITools(tools []ToolDef) []any {
	out := []any{}
	for _, t := range tools {
		out = append(out, map[string]any{
			"type": "function",
			"function": map[string]any{
				"name": t.Name, "description": t.Description, "parameters": json.RawMessage(t.Parameters),
			},
		})
	}
	return out
}

func (s *Service) completeOpenAI(ctx context.Context, resolved ResolvedModel, req chatRequest) (Message, Usage, error) {
	base := strings.TrimRight(resolved.Provider.BaseURL, "/")
	body := map[string]any{
		"model": resolved.ModelID, "messages": renderOpenAIMessages(req.Messages),
	}
	if req.MaxTokens > 0 {
		body["max_tokens"] = req.MaxTokens
	}
	if len(req.Tools) > 0 {
		body["tools"] = openAITools(req.Tools)
	}
	if req.Stream {
		body["stream"] = true
	}
	body = normalizePayload(body, resolved, req.Mode)
	payload, _ := json.Marshal(body)
	httpReq, reqErr := http.NewRequestWithContext(ctx, http.MethodPost, base+"/chat/completions", bytes.NewReader(payload))
	if reqErr != nil {
		return Message{}, Usage{}, reqErr
	}
	httpReq.Header.Set("content-type", "application/json")
	if resolved.APIKey != "" {
		httpReq.Header.Set("authorization", "Bearer "+resolved.APIKey)
	}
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
	if req.Stream {
		return s.readOpenAIStream(resp, req)
	}
	var parsed struct {
		Choices []struct {
			Message struct {
				Role      string           `json:"role"`
				Content   string           `json:"content"`
				ToolCalls []openAIToolCall `json:"tool_calls"`
			} `json:"message"`
		} `json:"choices"`
		Usage struct {
			PromptTokens     int `json:"prompt_tokens"`
			CompletionTokens int `json:"completion_tokens"`
			TotalTokens      int `json:"total_tokens"`
		} `json:"usage"`
	}
	data, err := io.ReadAll(resp.Body)
	if err != nil {
		return Message{}, Usage{}, err
	}
	if json.Unmarshal(data, &parsed) != nil || len(parsed.Choices) == 0 {
		return Message{}, Usage{}, fmt.Errorf("模型返回无可用内容")
	}
	msg := parsed.Choices[0].Message
	out := Message{Role: "assistant", Content: msg.Content}
	for _, tc := range msg.ToolCalls {
		out.ToolCalls = append(out.ToolCalls, ToolCall{ID: tc.ID, Name: tc.Function.Name, Arguments: tc.Function.Arguments})
	}
	usage := Usage{InputTokens: parsed.Usage.PromptTokens, OutputTokens: parsed.Usage.CompletionTokens, TotalTokens: parsed.Usage.TotalTokens}
	if req.OnDelta != nil && out.Content != "" {
		req.OnDelta(out.Content)
	}
	return out, usage, nil
}

func (s *Service) readOpenAIStream(resp *http.Response, req chatRequest) (Message, Usage, error) {
	var content strings.Builder
	toolByIndex := map[int]*ToolCall{}
	toolOrder := []int{}
	var usage Usage
	scanner := bufio.NewScanner(resp.Body)
	scanner.Buffer(make([]byte, 0, 64*1024), 4*1024*1024)
	for scanner.Scan() {
		line := strings.TrimSpace(scanner.Text())
		if !strings.HasPrefix(line, "data:") {
			continue
		}
		data := strings.TrimSpace(strings.TrimPrefix(line, "data:"))
		if data == "[DONE]" {
			break
		}
		var chunk struct {
			Choices []struct {
				Delta struct {
					Content   string           `json:"content"`
					ToolCalls []openAIToolCall `json:"tool_calls"`
				} `json:"delta"`
			} `json:"choices"`
			Usage *struct {
				PromptTokens     int `json:"prompt_tokens"`
				CompletionTokens int `json:"completion_tokens"`
				TotalTokens      int `json:"total_tokens"`
			} `json:"usage"`
		}
		if json.Unmarshal([]byte(data), &chunk) != nil {
			continue
		}
		if chunk.Usage != nil {
			usage = Usage{InputTokens: chunk.Usage.PromptTokens, OutputTokens: chunk.Usage.CompletionTokens, TotalTokens: chunk.Usage.TotalTokens}
		}
		for _, choice := range chunk.Choices {
			if choice.Delta.Content != "" {
				content.WriteString(choice.Delta.Content)
				if req.OnDelta != nil {
					req.OnDelta(choice.Delta.Content)
				}
			}
			for _, tc := range choice.Delta.ToolCalls {
				entry, ok := toolByIndex[tc.Index]
				if !ok {
					entry = &ToolCall{ID: tc.ID}
					toolByIndex[tc.Index] = entry
					toolOrder = append(toolOrder, tc.Index)
				}
				if tc.Function.Name != "" {
					entry.Name = tc.Function.Name
				}
				if tc.ID != "" {
					entry.ID = tc.ID
				}
				entry.Arguments += tc.Function.Arguments
			}
		}
	}
	if err := scanner.Err(); err != nil {
		return Message{}, usage, err
	}
	out := Message{Role: "assistant", Content: content.String()}
	for _, idx := range toolOrder {
		out.ToolCalls = append(out.ToolCalls, *toolByIndex[idx])
	}
	return out, usage, nil
}

func providerHTTPError(status int, body []byte) error {
	text := string(body)
	if len(text) > 400 {
		text = text[:400]
	}
	if status == 401 || status == 403 {
		return fmt.Errorf("ERR_PROVIDER_AUTH: HTTP %d %s", status, text)
	}
	return fmt.Errorf("ERR_PROVIDER_REQUEST: HTTP %d %s", status, text)
}

// ---------- Anthropic ----------

func (s *Service) completeAnthropic(ctx context.Context, resolved ResolvedModel, req chatRequest) (Message, Usage, error) {
	var systemParts []string
	type block struct {
		Type      string `json:"type"`
		Text      string `json:"text,omitempty"`
		ID        string `json:"id,omitempty"`
		Name      string `json:"name,omitempty"`
		Input     any    `json:"input,omitempty"`
		ToolUseID string `json:"tool_use_id,omitempty"`
		Content   string `json:"content,omitempty"`
	}
	messages := []map[string]any{}
	for _, m := range req.Messages {
		if m.Role == "system" {
			systemParts = append(systemParts, m.Content)
			continue
		}
		if m.Role == "tool" {
			messages = append(messages, map[string]any{
				"role":    "user",
				"content": []block{{Type: "tool_result", ToolUseID: m.ToolCallID, Content: m.Content}},
			})
			continue
		}
		blocks := []block{}
		if m.Content != "" {
			blocks = append(blocks, block{Type: "text", Text: m.Content})
		}
		for _, tc := range m.ToolCalls {
			var input any
			_ = json.Unmarshal([]byte(tc.Arguments), &input)
			blocks = append(blocks, block{Type: "tool_use", ID: tc.ID, Name: tc.Name, Input: input})
		}
		if len(blocks) == 0 {
			blocks = append(blocks, block{Type: "text", Text: ""})
		}
		messages = append(messages, map[string]any{"role": m.Role, "content": blocks})
	}
	body := map[string]any{
		"model": resolved.ModelID, "messages": messages,
		"max_tokens": maxTokensOr(req.MaxTokens, 4096),
	}
	if len(systemParts) > 0 {
		body["system"] = strings.Join(systemParts, "\n")
	}
	if len(req.Tools) > 0 {
		tools := []any{}
		for _, t := range req.Tools {
			tools = append(tools, map[string]any{
				"name": t.Name, "description": t.Description, "input_schema": json.RawMessage(t.Parameters),
			})
		}
		body["tools"] = tools
	}
	payload, _ := json.Marshal(body)
	base := strings.TrimRight(resolved.Provider.BaseURL, "/")
	httpReq, reqErr := http.NewRequestWithContext(ctx, http.MethodPost, base+"/messages", bytes.NewReader(payload))
	if reqErr != nil {
		return Message{}, Usage{}, reqErr
	}
	httpReq.Header.Set("content-type", "application/json")
	if resolved.AuthType == "oauth" {
		httpReq.Header.Set("authorization", "Bearer "+resolved.APIKey)
		httpReq.Header.Set("anthropic-beta", "oauth-2025-04-20")
	} else {
		httpReq.Header.Set("x-api-key", resolved.APIKey)
	}
	httpReq.Header.Set("anthropic-version", "2023-06-01")
	applyProviderHeaders(httpReq, resolved.Provider.Headers)
	resp, err := s.sendCompletion(httpReq, req.declaredEndpoint)
	if err != nil {
		return Message{}, Usage{}, err
	}
	defer resp.Body.Close()
	data, _ := io.ReadAll(resp.Body)
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return Message{}, Usage{}, providerHTTPError(resp.StatusCode, data)
	}
	var parsed struct {
		Content []struct {
			Type  string          `json:"type"`
			Text  string          `json:"text"`
			ID    string          `json:"id"`
			Name  string          `json:"name"`
			Input json.RawMessage `json:"input"`
		} `json:"content"`
		Usage struct {
			InputTokens  int `json:"input_tokens"`
			OutputTokens int `json:"output_tokens"`
		} `json:"usage"`
	}
	if json.Unmarshal(data, &parsed) != nil {
		return Message{}, Usage{}, fmt.Errorf("模型返回无可用内容")
	}
	out := Message{Role: "assistant"}
	for _, blk := range parsed.Content {
		switch blk.Type {
		case "text":
			out.Content += blk.Text
		case "tool_use":
			out.ToolCalls = append(out.ToolCalls, ToolCall{ID: blk.ID, Name: blk.Name, Arguments: string(blk.Input)})
		}
	}
	usage := Usage{InputTokens: parsed.Usage.InputTokens, OutputTokens: parsed.Usage.OutputTokens, TotalTokens: parsed.Usage.InputTokens + parsed.Usage.OutputTokens}
	if req.OnDelta != nil && out.Content != "" {
		req.OnDelta(out.Content)
	}
	return out, usage, nil
}

func maxTokensOr(v, def int) int {
	if v > 0 {
		return v
	}
	return def
}

// ---------- Google Gemini ----------

func (s *Service) completeGoogle(ctx context.Context, resolved ResolvedModel, req chatRequest) (Message, Usage, error) {
	var systemParts []string
	contents := []map[string]any{}
	for _, m := range req.Messages {
		if m.Role == "system" {
			systemParts = append(systemParts, m.Content)
			continue
		}
		parts := []map[string]any{}
		if m.Content != "" {
			parts = append(parts, map[string]any{"text": m.Content})
		}
		for _, a := range m.Attachments {
			if a.DataBase64 != "" && a.MimeType != "" {
				parts = append(parts, map[string]any{
					"inline_data": map[string]any{"mime_type": a.MimeType, "data": a.DataBase64},
				})
			}
		}
		for _, tc := range m.ToolCalls {
			var args any
			_ = json.Unmarshal([]byte(tc.Arguments), &args)
			parts = append(parts, map[string]any{"functionCall": map[string]any{"name": tc.Name, "args": args}})
		}
		if m.Role == "tool" {
			parts = []map[string]any{{"functionResponse": map[string]any{
				"name":     m.Name,
				"response": map[string]any{"result": m.Content},
			}}}
		}
		role := m.Role
		if role == "assistant" {
			role = "model"
		}
		if role == "tool" {
			role = "user"
		}
		contents = append(contents, map[string]any{"role": role, "parts": parts})
	}
	body := map[string]any{"contents": contents}
	if len(systemParts) > 0 {
		body["systemInstruction"] = map[string]any{"parts": []map[string]any{{"text": strings.Join(systemParts, "\n")}}}
	}
	if len(req.Tools) > 0 {
		decls := []any{}
		for _, t := range req.Tools {
			decls = append(decls, map[string]any{
				"name": t.Name, "description": t.Description, "parameters": json.RawMessage(t.Parameters),
			})
		}
		body["tools"] = []any{map[string]any{"functionDeclarations": decls}}
	}
	if req.MaxTokens > 0 {
		body["generationConfig"] = map[string]any{"maxOutputTokens": req.MaxTokens}
	}
	payload, _ := json.Marshal(body)
	base := strings.TrimRight(resolved.Provider.BaseURL, "/")
	url := fmt.Sprintf("%s/models/%s:generateContent", base, resolved.ModelID)
	httpReq, reqErr := http.NewRequestWithContext(ctx, http.MethodPost, url, bytes.NewReader(payload))
	if reqErr != nil {
		return Message{}, Usage{}, reqErr
	}
	httpReq.Header.Set("content-type", "application/json")
	httpReq.Header.Set("x-goog-api-key", resolved.APIKey)
	applyProviderHeaders(httpReq, resolved.Provider.Headers)
	resp, err := s.sendCompletion(httpReq, req.declaredEndpoint)
	if err != nil {
		return Message{}, Usage{}, err
	}
	defer resp.Body.Close()
	data, _ := io.ReadAll(resp.Body)
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return Message{}, Usage{}, providerHTTPError(resp.StatusCode, data)
	}
	var parsed struct {
		Candidates []struct {
			Content struct {
				Parts []struct {
					Text         string `json:"text"`
					FunctionCall *struct {
						Name string          `json:"name"`
						Args json.RawMessage `json:"args"`
					} `json:"functionCall"`
				} `json:"parts"`
			} `json:"content"`
		} `json:"candidates"`
		UsageMetadata struct {
			PromptTokenCount     int `json:"promptTokenCount"`
			CandidatesTokenCount int `json:"candidatesTokenCount"`
			TotalTokenCount      int `json:"totalTokenCount"`
		} `json:"usageMetadata"`
	}
	if json.Unmarshal(data, &parsed) != nil || len(parsed.Candidates) == 0 {
		return Message{}, Usage{}, fmt.Errorf("模型返回无可用内容")
	}
	out := Message{Role: "assistant"}
	for _, part := range parsed.Candidates[0].Content.Parts {
		out.Content += part.Text
		if part.FunctionCall != nil {
			out.ToolCalls = append(out.ToolCalls, ToolCall{
				ID: "call-" + part.FunctionCall.Name, Name: part.FunctionCall.Name, Arguments: string(part.FunctionCall.Args),
			})
		}
	}
	usage := Usage{
		InputTokens:  parsed.UsageMetadata.PromptTokenCount,
		OutputTokens: parsed.UsageMetadata.CandidatesTokenCount,
		TotalTokens:  parsed.UsageMetadata.TotalTokenCount,
	}
	if req.OnDelta != nil && out.Content != "" {
		req.OnDelta(out.Content)
	}
	return out, usage, nil
}
