// Package api implements the local HTTP API consumed by the renderer through
// the bridge shim (POST /api/call with a method name). Response envelopes
// mirror the previous IPC contract: {ok, data} or {ok:false, error:{code,message}}.
//
// File layout (one package, split by domain):
//   - api.go: server core, envelope helpers, argument parsing, Handler/handleCall
//   - dispatch.go: the RPC method table
//   - types.go: shared DTOs; settings.go/accounts.go/channels.go: those domains
//   - remaining files are domain handlers (projects/news/radar/topics/creators/
//     analytics/portal/publish/media/cards/ai/frameworks/benchmark/research/
//     hotspot/materials/episode reviews)
package api

import (
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"regexp"
	"strings"
	"sync"
	"time"

	"mediadesk-go/internal/ai"
	"mediadesk-go/internal/analytics"
	"mediadesk-go/internal/collectors"
	"mediadesk-go/internal/edit"
	"mediadesk-go/internal/editorial"
	"mediadesk-go/internal/jobs"
	"mediadesk-go/internal/sources"
	"mediadesk-go/internal/store"
	"mediadesk-go/internal/watcher"
)

type Server struct {
	deskOnce      sync.Once
	desk          *editorial.Service
	frameworkRuns frameworkSessions

	Store             *store.Store
	Secrets           *store.Secrets
	UserDataDir       string
	Version           string
	Collector         *collectors.Service
	Analytics         *analytics.Service
	Sources           *sources.Service
	Jobs              *jobs.Service
	MCPChange         func(enabled bool, port int)
	MCPStatus         func() (bool, int)
	AI                *ai.Service
	Edit              *edit.Manager
	hubMu             sync.Mutex
	hubSubs           map[chan []byte]bool
	editMu            sync.Mutex
	directorMu        sync.Mutex
	feedRuns          sync.Map
	feedPool          feedPool
	directorRuns      sync.Map
	scriptMu          sync.Mutex // Short disk commits only. Never held over a model request.
	scriptGenerations map[string]string
	watcherMu         sync.Mutex
	dropWatcher       *watcher.Watcher
	douyinLoginFn     func(timeout time.Duration) (map[string]string, error)
}

// TimelineManager exposes the shared timeline/render service so the MCP
// server uses the same job registry as the HTTP API (renderStatus/cancelRender
// can see MCP-triggered renders and concurrent timeline writes share one lock).
func (s *Server) TimelineManager() *edit.Manager {
	return s.editManager()
}

// editManager lazily initializes the shared timeline/render service and wires
// render progress into the existing WebSocket event hub.
func (s *Server) editManager() *edit.Manager {
	s.editMu.Lock()
	defer s.editMu.Unlock()
	if s.Edit == nil {
		s.Edit = edit.NewManager(s.Store)
		s.Edit.Progress = func(job edit.RenderJob) {
			s.Broadcast("media-render", job)
		}
	}
	return s.Edit
}

type callRequest struct {
	Method string            `json:"method"`
	Args   []json.RawMessage `json:"args"`
}

type apiError struct {
	Code    string `json:"code"`
	Message string `json:"message"`
}

func writeOK(w http.ResponseWriter, data any) {
	w.Header().Set("content-type", "application/json; charset=utf-8")
	_ = json.NewEncoder(w).Encode(map[string]any{"ok": true, "data": data})
}

var secretParamRe = regexp.MustCompile(`(?i)(key|access_token|access|refresh_token|refresh|token|secret)["']?\s*[:=]\s*["']?([^&\s"',}]+)`)
var bearerTokenRe = regexp.MustCompile(`(?i)Bearer\s+\S+`)

func (s *Server) sanitizeSecrets(text string) string {
	out := bearerTokenRe.ReplaceAllString(text, "Bearer ***")
	out = secretParamRe.ReplaceAllString(out, "$1=***")
	if s.Secrets != nil {
		for _, entry := range s.Secrets.Load() {
			for _, value := range entry {
				if str, ok := value.(string); ok && len(str) > 3 {
					out = strings.ReplaceAll(out, str, "***")
				}
			}
		}
	}
	if cfg, err := collectors.EnsureBridgeConfig(s.UserDataDir); err == nil && cfg.Token != "" {
		out = strings.ReplaceAll(out, cfg.Token, "***")
	}
	return out
}

func (s *Server) writeErr(w http.ResponseWriter, code, message string) {
	w.Header().Set("content-type", "application/json; charset=utf-8")
	_ = json.NewEncoder(w).Encode(map[string]any{
		"ok":    false,
		"error": apiError{Code: code, Message: s.sanitizeSecrets(message)},
	})
}

func (s *Server) unsupported(w http.ResponseWriter, method string) {
	s.writeErr(w, "ERR_UNSUPPORTED", fmt.Sprintf("方法 %s 将在后续里程碑接入", method))
}

func (s *Server) Handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("/api/health", func(w http.ResponseWriter, r *http.Request) {
		writeOK(w, map[string]any{
			"version":       s.Version,
			"schemaVersion": s.Store.SchemaVersion,
			"workspaceRoot": s.Store.WorkspaceRoot,
		})
	})
	mux.HandleFunc("/api/call", s.handleCall)
	mux.HandleFunc("/media-covers/", s.handleMediaCovers)
	mux.HandleFunc("/project-media/", s.handleProjectMedia)
	mux.HandleFunc("/playbook-assets/", s.handlePlaybookAssetFile)
	mux.HandleFunc("/api/events", s.handleEvents)
	return mux
}

func (s *Server) handleCall(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "仅支持 POST")
		return
	}
	body, err := io.ReadAll(io.LimitReader(r.Body, 10<<20))
	if err != nil {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "请求体读取失败")
		return
	}
	var req callRequest
	if err := json.Unmarshal(body, &req); err != nil {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "请求 JSON 无效")
		return
	}
	s.dispatch(r.Context(), w, req.Method, req.Args)
}

// ---------- argument helpers ----------

func argObject(args []json.RawMessage, i int) map[string]any {
	if i >= len(args) {
		return map[string]any{}
	}
	var obj map[string]any
	if err := json.Unmarshal(args[i], &obj); err != nil || obj == nil {
		return map[string]any{}
	}
	return obj
}

func strField(obj map[string]any, key string) string {
	if v, ok := obj[key].(string); ok {
		return v
	}
	return ""
}

func strFieldPtr(obj map[string]any, key string) any {
	if v, ok := obj[key]; ok {
		return v
	}
	return nil
}

func intFieldPtr(obj map[string]any, key string) any {
	if v, ok := obj[key]; ok {
		return v
	}
	return nil
}

func newUUID() string {
	b := make([]byte, 16)
	_, _ = rand.Read(b)
	b[6] = (b[6] & 0x0f) | 0x40
	b[8] = (b[8] & 0x3f) | 0x80
	return fmt.Sprintf("%s-%s-%s-%s-%s",
		hex.EncodeToString(b[0:4]), hex.EncodeToString(b[4:6]),
		hex.EncodeToString(b[6:8]), hex.EncodeToString(b[8:10]),
		hex.EncodeToString(b[10:16]))
}

func slugify(name string) string {
	var b strings.Builder
	lastDash := false
	for _, r := range strings.ToLower(name) {
		switch {
		case r >= 'a' && r <= 'z', r >= '0' && r <= '9':
			b.WriteRune(r)
			lastDash = false
		default:
			if !lastDash && b.Len() > 0 {
				b.WriteByte('-')
				lastDash = true
			}
		}
	}
	slug := strings.Trim(b.String(), "-")
	if slug == "" {
		slug = "account"
	}
	return slug
}

func parseJSONStringArray(raw string) []string {
	var out []string
	if err := json.Unmarshal([]byte(raw), &out); err != nil || out == nil {
		return []string{}
	}
	return out
}

func marshalStringArray(values []string) string {
	if values == nil {
		values = []string{}
	}
	data, _ := json.Marshal(values)
	return string(data)
}

func strSliceField(obj map[string]any, key string) []string {
	raw, ok := obj[key].([]any)
	if !ok {
		return []string{}
	}
	out := []string{}
	for _, v := range raw {
		if s, ok := v.(string); ok {
			out = append(out, s)
		}
	}
	return out
}

func scanNullableString(v sql.NullString) *string {
	if !v.Valid {
		return nil
	}
	s := v.String
	return &s
}

func scanNullableInt(v sql.NullInt64) *int64 {
	if !v.Valid {
		return nil
	}
	n := v.Int64
	return &n
}
