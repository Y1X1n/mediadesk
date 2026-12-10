package ai

import (
	"context"
	"database/sql"
	"encoding/json"
	"strings"
	"time"

	"mediadesk-go/internal/store"
)

type CopilotSession struct {
	ID        string  `json:"id"`
	ProjectID *string `json:"projectId"`
	Title     string  `json:"title"`
	CreatedAt string  `json:"createdAt"`
	UpdatedAt string  `json:"updatedAt"`
}

func scanSession(row interface{ Scan(dest ...any) error }) (CopilotSession, error) {
	var s CopilotSession
	var projectID sql.NullString
	err := row.Scan(&s.ID, &projectID, &s.Title, &s.CreatedAt, &s.UpdatedAt)
	if err != nil {
		return s, err
	}
	if projectID.Valid {
		s.ProjectID = &projectID.String
	}
	return s, nil
}

const sessionColumns = `id, project_id, title, created_at, updated_at`

func (s *Service) StartSession(projectID *string, title string) (CopilotSession, error) {
	if strings.TrimSpace(title) == "" {
		title = "新对话"
	}
	id := newUUID()
	now := store.NowISO()
	if _, err := s.Store.DB.Exec(
		`INSERT INTO copilot_sessions (id, project_id, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`,
		id, projectID, title, now, now); err != nil {
		return CopilotSession{}, err
	}
	return CopilotSession{ID: id, ProjectID: projectID, Title: title, CreatedAt: now, UpdatedAt: now}, nil
}

func (s *Service) ListSessions(projectID *string) ([]CopilotSession, error) {
	query := `SELECT ` + sessionColumns + ` FROM copilot_sessions`
	var rows *sql.Rows
	var err error
	if projectID != nil && *projectID != "" {
		rows, err = s.Store.DB.Query(query+` WHERE project_id = ? ORDER BY updated_at DESC`, *projectID)
	} else {
		rows, err = s.Store.DB.Query(query + ` ORDER BY updated_at DESC`)
	}
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []CopilotSession{}
	for rows.Next() {
		sess, err := scanSession(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, sess)
	}
	return out, rows.Err()
}

type CopilotMessage struct {
	ID        string `json:"id"`
	Role      string `json:"role"`
	Content   string `json:"content"`
	ToolCalls any    `json:"toolCalls"`
	Usage     any    `json:"usage"`
	CreatedAt string `json:"createdAt"`
}

func (s *Service) ListHistory(sessionID string) ([]CopilotMessage, error) {
	rows, err := s.Store.DB.Query(
		`SELECT id, role, content_text, tool_calls_json, usage_json, created_at
		 FROM copilot_messages WHERE session_id = ? ORDER BY created_at ASC, rowid ASC`, sessionID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []CopilotMessage{}
	for rows.Next() {
		var m CopilotMessage
		var toolCallsRaw, usageRaw sql.NullString
		if err := rows.Scan(&m.ID, &m.Role, &m.Content, &toolCallsRaw, &usageRaw, &m.CreatedAt); err != nil {
			return nil, err
		}
		if toolCallsRaw.Valid && strings.TrimSpace(toolCallsRaw.String) != "" {
			var v any
			if json.Unmarshal([]byte(toolCallsRaw.String), &v) == nil {
				m.ToolCalls = v
			}
		}
		if usageRaw.Valid && strings.TrimSpace(usageRaw.String) != "" {
			var v any
			if json.Unmarshal([]byte(usageRaw.String), &v) == nil {
				m.Usage = v
			}
		}
		out = append(out, m)
	}
	return out, rows.Err()
}

func (s *Service) appendMessage(sessionID, role, content string, toolCalls any, usage any) error {
	var toolCallsJSON, usageJSON any
	if toolCalls != nil {
		data, _ := json.Marshal(toolCalls)
		toolCallsJSON = string(data)
	}
	if usage != nil {
		data, _ := json.Marshal(usage)
		usageJSON = string(data)
	}
	if _, err := s.Store.DB.Exec(
		`INSERT INTO copilot_messages (id, session_id, role, content_text, tool_calls_json, usage_json, created_at)
		 VALUES (?, ?, ?, ?, ?, ?, ?)`,
		newUUID(), sessionID, role, content, toolCallsJSON, usageJSON, store.NowISO()); err != nil {
		return err
	}
	_, _ = s.Store.DB.Exec(`UPDATE copilot_sessions SET updated_at = ? WHERE id = ?`, store.NowISO(), sessionID)
	return nil
}

const copilotSystemPrompt = `你是 MediaDesk 的创作副驾，协助用户完成选题、写稿、拆解、卡片与发布准备。
原则：先用工具核实项目与素材现状再下结论；不要编造未查到的数据；涉及落盘的工具执行后明确说明结果；回答简洁中文。
工具结果中引用的项目 id、素材 id 必须原样使用，不要臆造。`

func (s *Service) StartSend(sessionID, text string, pageContext map[string]any) {
	ctx, cancel := context.WithCancel(context.Background())
	s.RegisterCancel(sessionID, cancel)
	go func() {
		defer s.UnregisterCancel(sessionID)
		defer cancel()
		s.runLoop(ctx, sessionID, text, pageContext)
	}()
}

func (s *Service) AbortSession(sessionID string) bool {
	return s.Abort(sessionID)
}

func (s *Service) runLoop(ctx context.Context, sessionID, text string, pageContext map[string]any) {
	emit := func(event map[string]any) {
		event["sessionId"] = sessionID
		s.emit(event)
	}
	if err := s.appendMessage(sessionID, "user", text, nil, nil); err != nil {
		emit(map[string]any{"type": "error", "code": "ERR_DB", "message": err.Error()})
		return
	}
	history, err := s.ListHistory(sessionID)
	if err != nil {
		emit(map[string]any{"type": "error", "code": "ERR_DB", "message": err.Error()})
		return
	}
	messages := []Message{{Role: "system", Content: copilotSystemPrompt}}
	if pageContext != nil && len(pageContext) > 0 {
		ctxJSON, _ := json.Marshal(pageContext)
		messages = append(messages, Message{Role: "system", Content: "当前页面上下文：" + string(ctxJSON)})
	}
	for _, h := range history {
		switch h.Role {
		case "user", "assistant":
			msg := Message{Role: h.Role, Content: h.Content}
			if h.ToolCalls != nil {
				data, _ := json.Marshal(h.ToolCalls)
				var calls []ToolCall
				if json.Unmarshal(data, &calls) == nil {
					msg.ToolCalls = calls
				}
			}
			messages = append(messages, msg)
		case "tool":
			messages = append(messages, Message{Role: "tool", Content: h.Content})
		}
	}

	resolved, err := s.Resolve("chat")
	if err != nil {
		emit(map[string]any{"type": "error", "code": "ERR_NO_PROVIDER_CONFIGURED", "message": err.Error()})
		return
	}
	tools := s.toolDefinitions()
	var totalUsage Usage
	var allCalls []ToolCall
	finalText := ""
	aborted := false

	for iteration := 0; iteration < 8; iteration++ {
		if ctx.Err() != nil {
			aborted = true
			break
		}
		callCtx, cancel := context.WithTimeout(ctx, 180*time.Second)
		msg, usage, cerr := s.Complete(callCtx, resolved, chatRequest{
			Messages:  messages,
			Tools:     tools,
			MaxTokens: 4000,
			Stream:    resolved.Provider.APIType == "openai",
			OnDelta: func(delta string) {
				emit(map[string]any{"type": "delta", "text": delta})
			},
		})
		cancel()
		if cerr != nil {
			if ctx.Err() != nil {
				aborted = true
				break
			}
			emit(map[string]any{"type": "error", "code": "ERR_PROVIDER_REQUEST", "message": cerr.Error()})
			return
		}
		totalUsage.add(usage)
		// non-streaming providers: emit the whole text once
		if resolved.Provider.APIType != "openai" && msg.Content != "" && len(msg.ToolCalls) == 0 {
			emit(map[string]any{"type": "delta", "text": msg.Content})
		}
		if len(msg.ToolCalls) == 0 {
			finalText = msg.Content
			break
		}
		messages = append(messages, msg)
		allCalls = append(allCalls, msg.ToolCalls...)
		for _, tc := range msg.ToolCalls {
			emit(map[string]any{
				"type": "tool_start", "toolName": tc.Name,
				"argsSummary": truncateRunes(tc.Arguments, 120),
			})
			started := time.Now()
			resultText, applyAction, toolErr := s.executeTool(ctx, tc.Name, tc.Arguments)
			status := "ok"
			summary := truncateRunes(resultText, 200)
			if toolErr != nil {
				status = "error"
				summary = truncateRunes(toolErr.Error(), 200)
				resultText = "工具执行失败：" + toolErr.Error()
			}
			event := map[string]any{
				"type": "tool_end", "toolName": tc.Name, "status": status,
				"summary": summary, "durationMs": time.Since(started).Milliseconds(),
			}
			if applyAction != nil {
				event["applyAction"] = applyAction
			}
			emit(event)
			messages = append(messages, Message{
				Role: "tool", Content: truncateRunes(resultText, 12000),
				ToolCallID: tc.ID, Name: tc.Name,
			})
		}
	}
	if finalText == "" && !aborted {
		// loop exhausted with tools still being called: ask once more for final text
		last, _, err := s.Complete(ctx, resolved, chatRequest{Messages: messages, MaxTokens: 2000})
		if err == nil {
			finalText = last.Content
		}
	}
	var toolCallsForStore any
	if len(allCalls) > 0 {
		toolCallsForStore = allCalls
	}
	_ = s.appendMessage(sessionID, "assistant", finalText, toolCallsForStore, totalUsage)
	done := map[string]any{"type": "done", "text": finalText, "usage": totalUsage}
	if aborted {
		done["aborted"] = true
	}
	emit(done)
}
