package ai

import (
	"encoding/json"
	"net/url"
	"os"
	"path/filepath"
	"sort"
	"strings"
)

// File-based provider definitions: JSON files under
// <UserData>/provider-defs/*.json merge into the registry between builtins
// and settings customs. Shape:
//
//	{"id":"my-llm","displayName":"My LLM","authType":"api-key",
//	 "defaultBaseUrl":"https://example.com/v1","protocol":"openai-completions",
//	 "models":["model-a","model-b"]}
//
// Safety rails: ids must be [a-zA-Z0-9_-]+ and must not shadow a builtin or
// a settings custom; OAuth flows cannot be declared from files (authType
// api-key or none only); unknown protocols are rejected. Invalid files are
// skipped silently — a broken def must never break provider resolution.
const (
	maxProviderDefFiles = 50
	maxProviderDefBytes = 64 << 10
)

var allowedFileProtocols = map[string]bool{
	"openai-completions": true,
	"anthropic-messages": true,
	"google-generate":    true,
	"codex-responses":    true,
}

type fileProviderDef struct {
	ID             string            `json:"id"`
	DisplayName    string            `json:"displayName"`
	AuthType       string            `json:"authType"`
	DefaultBaseURL string            `json:"defaultBaseUrl"`
	Protocol       string            `json:"protocol"`
	Models         []string          `json:"models"`
	Headers        map[string]string `json:"headers"`
}

func safeProviderDefID(id string) bool {
	if id == "" || len(id) > 64 {
		return false
	}
	for _, r := range id {
		if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') || r == '-' || r == '_' {
			continue
		}
		return false
	}
	return true
}

func parseFileProviderDef(data []byte) (ProviderDef, bool) {
	var raw fileProviderDef
	if json.Unmarshal(data, &raw) != nil {
		return ProviderDef{}, false
	}
	id := strings.TrimSpace(raw.ID)
	if !safeProviderDefID(id) {
		return ProviderDef{}, false
	}
	if _, isBuiltin := builtinDefByID(id); isBuiltin {
		return ProviderDef{}, false
	}
	base := strings.TrimSpace(raw.DefaultBaseURL)
	parsed, err := url.Parse(base)
	if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.Host == "" {
		return ProviderDef{}, false
	}
	authType := strings.TrimSpace(raw.AuthType)
	if authType == "" {
		authType = "api-key"
	}
	if authType != "api-key" && authType != "none" {
		return ProviderDef{}, false
	}
	protocol := strings.TrimSpace(raw.Protocol)
	if protocol == "" {
		protocol = "openai-completions"
	}
	if !allowedFileProtocols[protocol] {
		return ProviderDef{}, false
	}
	name := strings.TrimSpace(raw.DisplayName)
	if name == "" {
		name = id
	}
	models := []ModelDef{}
	for _, m := range raw.Models {
		if m = strings.TrimSpace(m); m != "" {
			models = append(models, chatModel(m))
		}
	}
	return ProviderDef{
		ID: id, DisplayName: name, AuthType: authType,
		DefaultBaseURL: strings.TrimRight(base, "/"), Protocol: protocol,
		Models:  models,
		Headers: raw.Headers,
	}, true
}

// fileProviderDefs returns parsed defs from <UserData>/provider-defs,
// cached by (file count, max mtime). A missing directory yields nil.
func (s *Service) fileProviderDefs() []ProviderDef {
	dir := filepath.Join(s.UserData, "provider-defs")
	entries, err := os.ReadDir(dir)
	if err != nil {
		return nil
	}
	type candidate struct {
		path  string
		mtime int64
	}
	candidates := []candidate{}
	var maxMtime int64
	for _, e := range entries {
		if e.IsDir() || !strings.HasSuffix(strings.ToLower(e.Name()), ".json") {
			continue
		}
		info, ierr := e.Info()
		if ierr != nil {
			continue
		}
		candidates = append(candidates, candidate{filepath.Join(dir, e.Name()), info.ModTime().UnixNano()})
		if info.ModTime().UnixNano() > maxMtime {
			maxMtime = info.ModTime().UnixNano()
		}
	}
	sort.Slice(candidates, func(i, j int) bool { return candidates[i].path < candidates[j].path })
	if len(candidates) > maxProviderDefFiles {
		candidates = candidates[:maxProviderDefFiles]
	}
	cacheKey := int64(len(candidates))<<56 | maxMtime
	s.fileDefsMu.Lock()
	defer s.fileDefsMu.Unlock()
	if s.fileDefsCacheKey == cacheKey && cacheKey != 0 {
		return s.fileDefsCache
	}
	defs := []ProviderDef{}
	seen := map[string]bool{}
	for _, c := range candidates {
		data, rerr := os.ReadFile(c.path)
		if rerr != nil || len(data) > maxProviderDefBytes {
			continue
		}
		def, ok := parseFileProviderDef(data)
		if !ok || seen[def.ID] {
			continue
		}
		seen[def.ID] = true
		defs = append(defs, def)
	}
	s.fileDefsCache = defs
	s.fileDefsCacheKey = cacheKey
	return defs
}
