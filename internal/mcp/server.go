// Package mcp implements the loopback MCP server (Streamable HTTP shape):
// Bearer-token auth, tools/list and tools/call for the desktop tool set.
// Tools operate directly on the shared workspace database and project files.
package mcp

import (
	"crypto/rand"
	"crypto/subtle"
	"database/sql"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"

	"mediadesk-go/internal/store"
)

type Manager struct {
	Store   *store.Store
	Secrets *store.Secrets

	mu       sync.Mutex
	server   *http.Server
	listener net.Listener
	port     int
}

func NewManager(st *store.Store, secrets *store.Secrets) *Manager {
	return &Manager{Store: st, Secrets: secrets}
}

// Apply starts or stops the server to match the saved MCP configuration.
func (m *Manager) Apply(enabled bool, port int) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if !enabled {
		m.stopLocked()
		return
	}
	if port < 1024 || port > 65535 {
		port = 18765
	}
	if m.server != nil && m.port == port {
		return
	}
	m.stopLocked()
	listener, err := net.Listen("tcp", fmt.Sprintf("127.0.0.1:%d", port))
	if err != nil {
		return
	}
	m.listener = listener
	m.port = port
	m.server = &http.Server{Handler: m.handler()}
	go func() {
		_ = m.server.Serve(listener)
	}()
}

func (m *Manager) Close() {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.stopLocked()
}

func (m *Manager) stopLocked() {
	if m.server != nil {
		_ = m.server.Close()
		m.server = nil
	}
	if m.listener != nil {
		_ = m.listener.Close()
		m.listener = nil
	}
	m.port = 0
}

// Addr returns the current listen address (empty when stopped).
func (m *Manager) Addr() string {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.listener == nil {
		return ""
	}
	return m.listener.Addr().String()
}

type rpcRequest struct {
	JSONRPC string          `json:"jsonrpc"`
	ID      json.RawMessage `json:"id"`
	Method  string          `json:"method"`
	Params  json.RawMessage `json:"params"`
}

func (m *Manager) handler() http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		token := m.Secrets.KeyOf("mcp-token")
		provided := strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
		if token == "" || subtle.ConstantTimeCompare([]byte(provided), []byte(token)) != 1 {
			w.Header().Set("WWW-Authenticate", `Bearer realm="mediadesk-mcp"`)
			w.Header().Set("content-type", "application/json")
			w.WriteHeader(http.StatusUnauthorized)
			_, _ = w.Write([]byte(`{"jsonrpc":"2.0","id":null,"error":{"code":-32001,"message":"unauthorized"}}`))
			return
		}
		if r.Method != http.MethodPost {
			w.WriteHeader(http.StatusMethodNotAllowed)
			return
		}
		body, err := io.ReadAll(io.LimitReader(r.Body, 10<<20))
		if err != nil {
			writeRPCError(w, nil, -32700, "parse error")
			return
		}
		var req rpcRequest
		if json.Unmarshal(body, &req) != nil {
			writeRPCError(w, nil, -32700, "parse error")
			return
		}
		if len(req.ID) == 0 {
			w.WriteHeader(http.StatusAccepted)
			return
		}
		switch req.Method {
		case "initialize":
			writeRPCResult(w, req.ID, map[string]any{
				"protocolVersion": "2024-11-05",
				"capabilities":    map[string]any{"tools": map[string]any{}},
				"serverInfo":      map[string]any{"name": "mediadesk", "version": "5.1.0"},
			})
		case "ping":
			writeRPCResult(w, req.ID, map[string]any{})
		case "tools/list":
			writeRPCResult(w, req.ID, map[string]any{"tools": toolDefinitions()})
		case "tools/call":
			m.handleToolCall(w, req)
		default:
			writeRPCError(w, req.ID, -32601, "method not found: "+req.Method)
		}
	})
}

func writeRPCResult(w http.ResponseWriter, id json.RawMessage, result any) {
	w.Header().Set("content-type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]any{"jsonrpc": "2.0", "id": id, "result": result})
}

func writeRPCError(w http.ResponseWriter, id json.RawMessage, code int, message string) {
	w.Header().Set("content-type", "application/json")
	if id == nil {
		id = json.RawMessage("null")
	}
	_ = json.NewEncoder(w).Encode(map[string]any{
		"jsonrpc": "2.0", "id": id,
		"error": map[string]any{"code": code, "message": message},
	})
}

func toolResult(text string, isError bool) map[string]any {
	return map[string]any{
		"content": []map[string]any{{"type": "text", "text": text}},
		"isError": isError,
	}
}

func toolDefinitions() []map[string]any {
	schema := func(props map[string]any, required ...string) map[string]any {
		return map[string]any{"type": "object", "properties": props, "required": required}
	}
	str := map[string]any{"type": "string"}
	num := map[string]any{"type": "number"}
	return []map[string]any{
		{"name": "list_references", "description": "列出参考素材条目（可按关键词过滤）", "inputSchema": schema(map[string]any{"keyword": str, "source": str, "limit": num})},
		{"name": "resolve_link", "description": "解析分享链接为结构化内容（里程碑 5 接入解析服务）", "inputSchema": schema(map[string]any{"url": str}, "url")},
		{"name": "list_topics", "description": "列出选题集及其条目数", "inputSchema": schema(map[string]any{})},
		{"name": "get_breakdown", "description": "读取一条参考素材的拆解结果", "inputSchema": schema(map[string]any{"referenceId": str}, "referenceId")},
		{"name": "list_projects", "description": "列出全部项目", "inputSchema": schema(map[string]any{})},
		{"name": "read_script", "description": "读取项目主稿内容", "inputSchema": schema(map[string]any{"projectId": str}, "projectId")},
		{"name": "save_draft_version", "description": "把给定内容保存为项目的一个新版本快照", "inputSchema": schema(map[string]any{"projectId": str, "content": str, "label": str}, "projectId", "content")},
		{"name": "create_card_deck", "description": "为项目创建贴图卡片组（封面页）", "inputSchema": schema(map[string]any{"projectId": str, "themeId": str, "title": str}, "projectId")},
	}
}

type toolCallParams struct {
	Name      string         `json:"name"`
	Arguments map[string]any `json:"arguments"`
}

func (m *Manager) handleToolCall(w http.ResponseWriter, req rpcRequest) {
	var params toolCallParams
	_ = json.Unmarshal(req.Params, &params)
	args := params.Arguments
	if args == nil {
		args = map[string]any{}
	}
	text, isError := m.callTool(params.Name, args)
	writeRPCResult(w, req.ID, toolResult(text, isError))
}

func argStr(args map[string]any, key string) string {
	if v, ok := args[key].(string); ok {
		return v
	}
	return ""
}

func (m *Manager) callTool(name string, args map[string]any) (string, bool) {
	switch name {
	case "list_references":
		limit := 50
		if v, ok := args["limit"].(float64); ok && v > 0 {
			limit = int(v)
		}
		keyword := strings.ToLower(argStr(args, "keyword"))
		source := argStr(args, "source")
		rows, err := m.Store.DB.Query(
			`SELECT id, title, COALESCE(url,''), source FROM references_items ORDER BY created_at DESC LIMIT 500`)
		if err != nil {
			return err.Error(), true
		}
		defer rows.Close()
		items := []map[string]any{}
		for rows.Next() {
			var id, title, url, src string
			if rows.Scan(&id, &title, &url, &src) != nil {
				continue
			}
			if source != "" && src != source {
				continue
			}
			if keyword != "" && !strings.Contains(strings.ToLower(title), keyword) {
				continue
			}
			items = append(items, map[string]any{"id": id, "title": title, "url": url, "source": src})
			if len(items) >= limit {
				break
			}
		}
		return jsonText(items), false
	case "resolve_link":
		return "解析服务未接入（里程碑 5）", true
	case "list_topics":
		rows, err := m.Store.DB.Query(
			`SELECT c.id, c.name, (SELECT COUNT(*) FROM topic_collection_items i WHERE i.collection_id = c.id) FROM topic_collections c ORDER BY c.sort_order, c.created_at`)
		if err != nil {
			return err.Error(), true
		}
		defer rows.Close()
		items := []map[string]any{}
		for rows.Next() {
			var id, name string
			var count int
			if rows.Scan(&id, &name, &count) == nil {
				items = append(items, map[string]any{"id": id, "name": name, "itemCount": count})
			}
		}
		return jsonText(items), false
	case "get_breakdown":
		var raw sql.NullString
		err := m.Store.DB.QueryRow(`SELECT deconstruct_json FROM references_items WHERE id = ?`, argStr(args, "referenceId")).Scan(&raw)
		if err != nil {
			return "参考条目不存在", true
		}
		if !raw.Valid || strings.TrimSpace(raw.String) == "" {
			return "该条目还没有拆解结果", true
		}
		return raw.String, false
	case "list_projects":
		rows, err := m.Store.DB.Query(`SELECT id, title, stage FROM projects ORDER BY updated_at DESC LIMIT 200`)
		if err != nil {
			return err.Error(), true
		}
		defer rows.Close()
		items := []map[string]any{}
		for rows.Next() {
			var id, title, stage string
			if rows.Scan(&id, &title, &stage) == nil {
				items = append(items, map[string]any{"id": id, "title": title, "stage": stage})
			}
		}
		return jsonText(items), false
	case "read_script":
		projectID := argStr(args, "projectId")
		var folderRel string
		if err := m.Store.DB.QueryRow(`SELECT folder_rel_path FROM projects WHERE id = ?`, projectID).Scan(&folderRel); err != nil {
			return "项目不存在", true
		}
		data, err := os.ReadFile(filepath.Join(m.Store.WorkspaceRoot, "projects", filepath.FromSlash(folderRel), "script.md"))
		if err != nil {
			return "", false
		}
		return string(data), false
	case "save_draft_version":
		return m.saveDraftVersion(args)
	case "create_card_deck":
		return m.createCardDeck(args)
	default:
		return "未知工具: " + name, true
	}
}

func jsonText(v any) string {
	data, _ := json.Marshal(v)
	return string(data)
}

func (m *Manager) saveDraftVersion(args map[string]any) (string, bool) {
	projectID := argStr(args, "projectId")
	content := argStr(args, "content")
	label := argStr(args, "label")
	if label == "" {
		label = "MCP 保存"
	}
	var folderRel string
	if err := m.Store.DB.QueryRow(`SELECT folder_rel_path FROM projects WHERE id = ?`, projectID).Scan(&folderRel); err != nil {
		return "项目不存在", true
	}
	dir := filepath.Join(m.Store.WorkspaceRoot, "projects", filepath.FromSlash(folderRel))
	versionsDir := filepath.Join(dir, "versions")
	_ = os.MkdirAll(versionsDir, 0o755)
	entries, _ := os.ReadDir(versionsDir)
	maxIndex := 0
	for _, e := range entries {
		var n int
		if _, err := fmt.Sscanf(e.Name(), "%d_", &n); err == nil && n > maxIndex {
			maxIndex = n
		}
	}
	fileName := fmt.Sprintf("%03d_ai_%s.md", maxIndex+1, sanitizeLabel(label))
	relPath := "versions/" + fileName
	if err := os.WriteFile(filepath.Join(versionsDir, fileName), []byte(content), 0o644); err != nil {
		return err.Error(), true
	}
	now := store.NowISO()
	if _, err := m.Store.DB.Exec(
		`INSERT INTO script_versions (id, project_id, origin, label, rel_path, char_count, created_at) VALUES (?, ?, 'ai', ?, ?, ?, ?)`,
		newMCPID(), projectID, label, relPath, len([]rune(content)), now); err != nil {
		return err.Error(), true
	}
	return jsonText(map[string]any{"relPath": relPath, "label": label, "origin": "ai", "charCount": len([]rune(content)), "createdAt": now}), false
}

func sanitizeLabel(s string) string {
	replacer := strings.NewReplacer("/", "-", "\\", "-", ":", "-", "*", "-", "?", "-", `"`, "-", "<", "-", ">", "-", "|", "-")
	cleaned := strings.TrimSpace(replacer.Replace(s))
	if cleaned == "" {
		return "version"
	}
	r := []rune(cleaned)
	if len(r) > 40 {
		return string(r[:40])
	}
	return cleaned
}

func (m *Manager) createCardDeck(args map[string]any) (string, bool) {
	projectID := argStr(args, "projectId")
	var title string
	if err := m.Store.DB.QueryRow(`SELECT title FROM projects WHERE id = ?`, projectID).Scan(&title); err != nil {
		return "项目不存在", true
	}
	if v := argStr(args, "title"); v != "" {
		title = v
	}
	themeID := argStr(args, "themeId")
	if themeID == "" {
		themeID = "editorial_paper"
	}
	slides := []map[string]any{{
		"index": 1, "kind": "cover", "kicker": "COVER", "heading": title,
		"body": "", "bullets": []string{}, "highlightBox": "", "footnote": "",
	}}
	slidesJSON, _ := json.Marshal(map[string]any{"slides": slides})
	now := store.NowISO()
	id := newMCPID()
	if _, err := m.Store.DB.Exec(
		`INSERT INTO card_decks (id, project_id, account_id, title, deck_type, theme_id, publish_status, cards_json, export_dir_rel_path, created_at, updated_at)
		 VALUES (?, ?, NULL, ?, 'cards', ?, 'draft', ?, NULL, ?, ?)`,
		id, projectID, title, themeID, string(slidesJSON), now, now); err != nil {
		return err.Error(), true
	}
	return jsonText(map[string]any{"id": id, "title": title, "themeId": themeID, "slides": slides}), false
}

func newMCPID() string {
	b := make([]byte, 16)
	_, _ = rand.Read(b)
	b[6] = (b[6] & 0x0f) | 0x40
	b[8] = (b[8] & 0x3f) | 0x80
	return fmt.Sprintf("%x-%x-%x-%x-%x", b[0:4], b[4:6], b[6:8], b[8:10], b[10:16])
}
