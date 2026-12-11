package ai

import (
	"context"
	"crypto/rand"
	"database/sql"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"time"

	"mediadesk-go/internal/store"
)

type HostFuncs struct {
	RenderWechat   func(ctx context.Context, projectID, themeID string) (map[string]any, error)
	ExportPlatform func(ctx context.Context, projectID, platform string) (map[string]any, error)
	Transcribe     func(ctx context.Context, assetID string) (any, error)
	ExportJianying func(ctx context.Context, projectID string, copyToDraftRoot bool) (map[string]any, error)
}

type Service struct {
	Store    *store.Store
	Secrets  *store.Secrets
	UserData string
	// OnOAuthEvent forwards subscription OAuth progress events to the
	// renderer bridge (kind "oauth"). Set by the API server wiring.
	OnOAuthEvent func(requestID, providerID string, event map[string]any)
	Host         HostFuncs

	mu               sync.Mutex
	cancels          map[string]context.CancelFunc
	fileDefsMu       sync.Mutex
	fileDefsCacheKey int64
	fileDefsCache    []ProviderDef
	oauthMu          sync.Mutex
	oauthSessions    map[string]*oauthSession
}

func NewService(st *store.Store, secrets *store.Secrets, userData string) *Service {
	return &Service{Store: st, Secrets: secrets, UserData: userData, cancels: map[string]context.CancelFunc{}, oauthSessions: map[string]*oauthSession{}}
}

func (s *Service) RegisterCancel(key string, cancel context.CancelFunc) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.cancels[key] = cancel
}

func (s *Service) UnregisterCancel(key string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	delete(s.cancels, key)
}

func (s *Service) Abort(key string) bool {
	s.mu.Lock()
	cancel, ok := s.cancels[key]
	s.mu.Unlock()
	if ok && cancel != nil {
		cancel()
		return true
	}
	return false
}

// --- project helpers ---

type projectInfo struct {
	ID            string
	Title         string
	Goal          string
	AccountID     *string
	FolderRelPath string
	SourceRefID   *string
	SourceAngleID *string
}

func (s *Service) getProjectInfo(id string) (projectInfo, error) {
	var p projectInfo
	var accountID, sourceRef, sourceAngle sql.NullString
	err := s.Store.DB.QueryRow(
		`SELECT id, title, goal, account_id, folder_rel_path, source_ref_id, source_angle_id
		 FROM projects WHERE id = ?`, id).
		Scan(&p.ID, &p.Title, &p.Goal, &accountID, &p.FolderRelPath, &sourceRef, &sourceAngle)
	if err != nil {
		return p, fmt.Errorf("项目不存在")
	}
	if accountID.Valid {
		p.AccountID = &accountID.String
	}
	if sourceRef.Valid {
		p.SourceRefID = &sourceRef.String
	}
	if sourceAngle.Valid {
		p.SourceAngleID = &sourceAngle.String
	}
	return p, nil
}

func (s *Service) projectDir(folderRel string) (string, error) {
	base := filepath.Join(s.Store.WorkspaceRoot, "projects")
	clean := filepath.Clean(filepath.Join(base, folderRel))
	rel, err := filepath.Rel(base, clean)
	if err != nil || strings.HasPrefix(rel, "..") {
		return "", fmt.Errorf("项目路径不合法")
	}
	return clean, nil
}

func (s *Service) readScript(projectID string) (string, projectInfo, error) {
	p, err := s.getProjectInfo(projectID)
	if err != nil {
		return "", p, err
	}
	dir, err := s.projectDir(p.FolderRelPath)
	if err != nil {
		return "", p, err
	}
	data, err := os.ReadFile(filepath.Join(dir, "script.md"))
	if err != nil {
		if os.IsNotExist(err) {
			return "", p, nil
		}
		return "", p, err
	}
	return string(data), p, nil
}

var versionPrefixRe = regexp.MustCompile(`^(\d{3})_`)

func sanitizeSegmentAI(value, fallback string) string {
	var b strings.Builder
	lastDash := false
	for _, r := range value {
		switch {
		case r >= 'a' && r <= 'z', r >= 'A' && r <= 'Z', r >= '0' && r <= '9', r > 127:
			b.WriteRune(r)
			lastDash = false
		default:
			if !lastDash && b.Len() > 0 {
				b.WriteByte('-')
				lastDash = true
			}
		}
	}
	cleaned := strings.Trim(b.String(), "-.")
	runes := []rune(cleaned)
	if len(runes) > 48 {
		cleaned = string(runes[:48])
	}
	if cleaned == "" {
		return fallback
	}
	return cleaned
}

func jsLength(s string) int {
	// UTF-16 code unit count, matching JavaScript String.length.
	n := 0
	for _, r := range s {
		if r > 0xFFFF {
			n += 2
		} else {
			n++
		}
	}
	return n
}

// SaveVersionOnly writes a version snapshot file and DB row (no main-script change
// unless the caller also overwrites script.md via SaveScriptMain).
func (s *Service) SaveVersionOnly(projectID, content, origin, label string) (map[string]any, error) {
	p, err := s.getProjectInfo(projectID)
	if err != nil {
		return nil, err
	}
	dir, err := s.projectDir(p.FolderRelPath)
	if err != nil {
		return nil, err
	}
	versionsDir := filepath.Join(dir, "versions")
	if err := os.MkdirAll(versionsDir, 0o755); err != nil {
		return nil, err
	}
	entries, _ := os.ReadDir(versionsDir)
	maxIndex := 0
	for _, e := range entries {
		if m := versionPrefixRe.FindStringSubmatch(e.Name()); m != nil {
			var n int
			_, _ = fmt.Sscan(m[1], &n)
			if n > maxIndex {
				maxIndex = n
			}
		}
	}
	fileName := fmt.Sprintf("%03d_%s_%s.md", maxIndex+1, origin, sanitizeSegmentAI(label, "version"))
	absPath := filepath.Join(versionsDir, fileName)
	tmp := absPath + ".tmp"
	if err := os.WriteFile(tmp, []byte(content), 0o644); err != nil {
		return nil, err
	}
	if err := os.Rename(tmp, absPath); err != nil {
		return nil, err
	}
	createdAt := store.NowISO()
	if info, err := os.Stat(absPath); err == nil {
		createdAt = info.ModTime().UTC().Format("2006-01-02T15:04:05.000Z")
	}
	relPath := "versions/" + fileName
	charCount := jsLength(content)
	if _, err := s.Store.DB.Exec(
		`INSERT INTO script_versions (id, project_id, origin, label, rel_path, char_count, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
		newUUID(), projectID, origin, label, relPath, charCount, createdAt); err != nil {
		return nil, err
	}
	return map[string]any{
		"relPath": relPath, "label": label, "origin": origin,
		"charCount": charCount, "createdAt": createdAt,
	}, nil
}

func newUUID() string {
	b := make([]byte, 16)
	fillRandomBytes(b)
	b[6] = (b[6] & 0x0f) | 0x40
	b[8] = (b[8] & 0x3f) | 0x80
	return fmt.Sprintf("%x-%x-%x-%x-%x", b[0:4], b[4:6], b[6:8], b[8:10], b[10:16])
}

// SaveScriptMain overwrites script.md without versioning (used by tools that
// explicitly save a version first via SaveVersionOnly).
func (s *Service) SaveScriptMain(projectID, content string) error {
	p, err := s.getProjectInfo(projectID)
	if err != nil {
		return err
	}
	dir, err := s.projectDir(p.FolderRelPath)
	if err != nil {
		return err
	}
	path := filepath.Join(dir, "script.md")
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, []byte(content), 0o644); err != nil {
		return err
	}
	if err := os.Rename(tmp, path); err != nil {
		return err
	}
	_, _ = s.Store.DB.Exec(
		`UPDATE projects SET script_updated_at = ?, updated_at = ? WHERE id = ?`,
		store.NowISO(), store.NowISO(), projectID)
	return nil
}

func truncateRunes(s string, max int) string {
	r := []rune(s)
	if len(r) > max {
		return string(r[:max])
	}
	return s
}

// ResolveImageModel picks the configured image selection or the first
// provider that declares image generation (custom providers without a
// capability declaration keep the legacy behavior: their model list doubles
// as the image list).
func (s *Service) ResolveImageModel() (ResolvedModel, error) {
	imageModelsOf := func(p ProviderConfig) []string {
		if len(p.ImageModels) > 0 {
			return p.ImageModels
		}
		if _, isBuiltin := builtinDefByID(p.ID); !isBuiltin {
			return p.Models
		}
		return nil
	}
	defaultOf := func(p ProviderConfig, imgs []string) string {
		for _, id := range imgs {
			if id == p.ImageDefaultModel {
				return id
			}
		}
		if p.ImageDefaultModel != "" {
			return p.ImageDefaultModel
		}
		return imgs[0]
	}
	entries := s.allProviders()
	cfg := s.modelsConfig()
	if sel, ok := cfg["image"].(map[string]any); ok && sel != nil {
		pid, _ := sel["provider"].(string)
		mid, _ := sel["id"].(string)
		for _, p := range entries {
			if p.ID != pid {
				continue
			}
			imgs := imageModelsOf(p)
			if len(imgs) == 0 {
				break
			}
			model := defaultOf(p, imgs)
			for _, id := range imgs {
				if id == mid {
					model = id
					break
				}
			}
			return ResolvedModel{Provider: p, ModelID: model, APIKey: s.Secrets.KeyOf(pid)}, nil
		}
	}
	for _, p := range entries {
		imgs := imageModelsOf(p)
		if len(imgs) == 0 {
			continue
		}
		key := s.Secrets.KeyOf(p.ID)
		if strings.TrimSpace(key) == "" {
			continue
		}
		return ResolvedModel{Provider: p, ModelID: defaultOf(p, imgs), APIKey: key}, nil
	}
	return ResolvedModel{}, fmt.Errorf("尚未配置封面与配图模型，请先在设置页配置生图模型，或添加 OpenAI 兼容生图端点。")
}

// TestProvider performs a minimal real completion and reports latency.
func (s *Service) TestProvider(ctx context.Context, providerID, modelID string) (map[string]any, error) {
	var resolved ResolvedModel
	if strings.TrimSpace(providerID) != "" {
		p, found := s.providerByID(providerID)
		if !found {
			return nil, fmt.Errorf("未知供应商：%s", providerID)
		}
		mid := modelID
		if mid == "" && len(p.Models) > 0 {
			mid = p.Models[0]
		}
		if mid == "" {
			return nil, fmt.Errorf("供应商 %s 没有可用模型，请先填写自定义模型列表。", providerID)
		}
		key, authType, accountID := s.providerCredential(providerID)
		if strings.TrimSpace(key) == "" {
			return nil, fmt.Errorf("供应商 %s 尚未配置 API Key 或 OAuth 登录。", providerID)
		}
		resolved = ResolvedModel{Provider: p, ModelID: mid, APIKey: key, AuthType: authType, AccountID: accountID}
	} else {
		r, err := s.Resolve("chat")
		if err != nil {
			return nil, err
		}
		resolved = r
	}
	start := time.Now()
	msg, _, err := s.Complete(ctx, resolved, chatRequest{
		Messages:  []Message{{Role: "user", Content: "回复 OK"}},
		MaxTokens: 8,
	})
	if err != nil {
		return nil, err
	}
	sample := strings.TrimSpace(msg.Content)
	if len(sample) > 100 {
		sample = sample[:100]
	}
	return map[string]any{
		"ok": true, "latencyMs": time.Since(start).Milliseconds(),
		"model": resolved.ModelID, "sample": sample,
	}, nil
}

func fillRandomBytes(b []byte) { _, _ = rand.Read(b) }
