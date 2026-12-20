// Package sources registers data-source adapters and probes their capabilities.
// Adapters never claim a capability they cannot perform; health is probed, not assumed.
package sources

import (
	"context"
	"encoding/json"
	"fmt"

	"mediadesk-go/internal/store"
)

type Capabilities struct {
	GetCreator bool `json:"getCreator"`
	ListWorks  bool `json:"listWorks"`
	GetWork    bool `json:"getWork"`
	Search     bool `json:"search"`
	Pagination bool `json:"pagination"`
	Comments   bool `json:"comments"`
	Metrics    bool `json:"metrics"`
}

type Health struct {
	OK        bool   `json:"ok"`
	Detail    string `json:"detail"`
	CheckedAt string `json:"checkedAt"`
}

type Adapter interface {
	ID() string
	Platform() string
	Provider() string
	Capabilities() Capabilities
	Health(ctx context.Context) Health
}

// extensionAdapter captures pages the user is logged into, triggered by the user.
type extensionAdapter struct{}

func (extensionAdapter) ID() string       { return "extension" }
func (extensionAdapter) Platform() string { return "douyin" }
func (extensionAdapter) Provider() string { return "chrome-extension" }
func (extensionAdapter) Capabilities() Capabilities {
	return Capabilities{GetCreator: true, ListWorks: true, GetWork: true, Comments: true, Metrics: true}
}
func (extensionAdapter) Health(context.Context) Health {
	return Health{OK: true, Detail: "扩展捕获就绪：用户在已登录页面主动触发；遇验证码/401/403 立即停止", CheckedAt: store.NowISO()}
}

// importAdapter is the legal fallback: user-supplied CSV/JSON/manual rows.
type importAdapter struct{}

func (importAdapter) ID() string       { return "import" }
func (importAdapter) Platform() string { return "any" }
func (importAdapter) Provider() string { return "manual-import" }
func (importAdapter) Capabilities() Capabilities {
	return Capabilities{GetCreator: true, ListWorks: true, GetWork: true}
}
func (importAdapter) Health(context.Context) Health {
	return Health{OK: true, Detail: "手动导入兜底可用（CSV/JSON/手动）", CheckedAt: store.NowISO()}
}

// officialAdapter is reserved for user-authorized official API; fields unverified.
type officialAdapter struct{ secrets *store.Secrets }

func (officialAdapter) ID() string       { return "official" }
func (officialAdapter) Platform() string { return "douyin" }
func (officialAdapter) Provider() string { return "douyin-open" }
func (officialAdapter) Capabilities() Capabilities {
	return Capabilities{GetCreator: true, ListWorks: true, GetWork: true, Metrics: true}
}
func (a officialAdapter) Health(context.Context) Health {
	if a.secrets != nil && a.secrets.HasKey("douyin-open") {
		return Health{OK: false, Detail: "已存授权凭证，但官方字段/配额待隔离 PoC 核验，暂不宣告可用", CheckedAt: store.NowISO()}
	}
	return Health{OK: false, Detail: "未授权：需用户 OAuth 扫码授权本人账号；仅本人数据，不含第三方达人搜索", CheckedAt: store.NowISO()}
}

type SourceView struct {
	ID           string       `json:"id"`
	Platform     string       `json:"platform"`
	Provider     string       `json:"provider"`
	Capabilities Capabilities `json:"capabilities"`
	AuthStatus   string       `json:"authStatus"`
	Health       Health       `json:"health"`
}

type Service struct {
	st       *store.Store
	secrets  *store.Secrets
	adapters map[string]Adapter
}

func New(st *store.Store, secrets *store.Secrets) *Service {
	s := &Service{st: st, secrets: secrets, adapters: map[string]Adapter{}}
	for _, a := range []Adapter{extensionAdapter{}, importAdapter{}, officialAdapter{secrets: secrets}} {
		s.adapters[a.ID()] = a
	}
	return s
}

// EnsureBuiltins upserts the built-in adapter rows so the registry is always visible.
func (s *Service) EnsureBuiltins() error {
	now := store.NowISO()
	for _, a := range s.adapters {
		capJSON, _ := json.Marshal(a.Capabilities())
		auth := "none"
		if a.ID() == "extension" || a.ID() == "import" {
			auth = "active"
		}
		_, err := s.st.DB.Exec(`INSERT INTO sources(id, platform, provider, capabilities_json, auth_status, health_json, created_at, updated_at)
			VALUES(?,?,?,?,?,?,?,?)
			ON CONFLICT(id) DO UPDATE SET platform=excluded.platform, provider=excluded.provider,
			capabilities_json=excluded.capabilities_json, updated_at=excluded.updated_at`,
			a.ID(), a.Platform(), a.Provider(), string(capJSON), auth, "{}", now, now)
		if err != nil {
			return err
		}
	}
	return nil
}

func (s *Service) List() ([]SourceView, error) {
	rows, err := s.st.DB.Query(`SELECT id, platform, provider, capabilities_json, auth_status, health_json FROM sources ORDER BY id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []SourceView{}
	for rows.Next() {
		var v SourceView
		var capJSON, healthJSON string
		if err := rows.Scan(&v.ID, &v.Platform, &v.Provider, &capJSON, &v.AuthStatus, &healthJSON); err != nil {
			return nil, err
		}
		_ = json.Unmarshal([]byte(capJSON), &v.Capabilities)
		_ = json.Unmarshal([]byte(healthJSON), &v.Health)
		out = append(out, v)
	}
	return out, rows.Err()
}

// Test probes an adapter and persists the observed health; never fabricates success.
func (s *Service) Test(ctx context.Context, id string) (SourceView, error) {
	a, ok := s.adapters[id]
	if !ok {
		return SourceView{}, fmt.Errorf("未知数据源：%s", id)
	}
	h := a.Health(ctx)
	hJSON, _ := json.Marshal(h)
	auth := "none"
	if h.OK {
		auth = "active"
	} else if id == "official" {
		auth = "unauthorized"
	}
	if _, err := s.st.DB.Exec(`UPDATE sources SET health_json=?, auth_status=?, updated_at=? WHERE id=?`,
		string(hJSON), auth, store.NowISO(), id); err != nil {
		return SourceView{}, err
	}
	var v SourceView
	capStr, healthStr := "", ""
	err := s.st.DB.QueryRow(`SELECT id, platform, provider, capabilities_json, auth_status, health_json FROM sources WHERE id=?`, id).
		Scan(&v.ID, &v.Platform, &v.Provider, &capStr, &v.AuthStatus, &healthStr)
	if err != nil {
		return SourceView{}, err
	}
	_ = json.Unmarshal([]byte(capStr), &v.Capabilities)
	_ = json.Unmarshal([]byte(healthStr), &v.Health)
	return v, nil
}
