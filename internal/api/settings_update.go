package api

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"strconv"
	"strings"
	"time"

	"mediadesk-go/internal/store"
)

type UpdateStatus struct {
	CurrentVersion string  `json:"currentVersion"`
	LatestVersion  *string `json:"latestVersion"`
	Available      bool    `json:"available"`
	CheckedAt      *string `json:"checkedAt"`
	ReleaseURL     *string `json:"releaseUrl"`
}

const updateCheckSettingKey = "update.check"

// versionCore extracts the numeric dotted core of a version string:
// "v5.2.0" -> [5 2 0], "5.1.0-go.0.1" -> [5 1 0].
func versionCore(v string) []int {
	v = strings.TrimSpace(strings.TrimPrefix(strings.TrimSpace(v), "v"))
	if idx := strings.Index(v, "-"); idx >= 0 {
		v = v[:idx]
	}
	if idx := strings.Index(v, "+"); idx >= 0 {
		v = v[:idx]
	}
	parts := strings.Split(v, ".")
	out := []int{}
	for _, part := range parts {
		n, err := strconv.Atoi(strings.TrimSpace(part))
		if err != nil {
			break
		}
		out = append(out, n)
	}
	return out
}

func isNewerVersion(latest, current string) bool {
	a := versionCore(latest)
	b := versionCore(current)
	for i := 0; i < len(a) || i < len(b); i++ {
		var av, bv int
		if i < len(a) {
			av = a[i]
		}
		if i < len(b) {
			bv = b[i]
		}
		if av != bv {
			return av > bv
		}
	}
	return false
}

func (s *Server) storedUpdateStatus() UpdateStatus {
	status := UpdateStatus{CurrentVersion: s.Version}
	var stored map[string]any
	if ok, _ := s.Store.GetSetting(updateCheckSettingKey, &stored); ok && stored != nil {
		if v, ok := stored["latestVersion"].(string); ok && v != "" {
			status.LatestVersion = &v
		}
		if v, ok := stored["releaseUrl"].(string); ok && v != "" {
			status.ReleaseURL = &v
		}
		if v, ok := stored["checkedAt"].(string); ok && v != "" {
			status.CheckedAt = &v
		}
		if status.LatestVersion != nil {
			status.Available = isNewerVersion(*status.LatestVersion, s.Version)
		}
	}
	return status
}

func updateReleasesAPIURL() string {
	if v := strings.TrimSpace(os.Getenv("MEDIADESK_UPDATE_URL")); v != "" {
		return v
	}
	return "https://api.github.com/repos/Y1X1n/mediadesk-go/releases/latest"
}

// CheckForUpdate queries the latest release, persists the outcome, and
// returns the current status. Network/HTTP failures only refresh checkedAt.
func (s *Server) CheckForUpdate(ctx context.Context) UpdateStatus {
	now := store.NowISO()
	status := s.storedUpdateStatus()
	status.CheckedAt = &now
	persist := func() UpdateStatus {
		record := map[string]any{"checkedAt": now}
		if status.LatestVersion != nil {
			record["latestVersion"] = *status.LatestVersion
		}
		if status.ReleaseURL != nil {
			record["releaseUrl"] = *status.ReleaseURL
		}
		_ = s.Store.SetSetting(updateCheckSettingKey, record)
		return status
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, updateReleasesAPIURL(), nil)
	if err != nil {
		return persist()
	}
	req.Header.Set("User-Agent", "mediadesk-go/"+s.Version)
	req.Header.Set("Accept", "application/vnd.github+json")
	client := &http.Client{Timeout: 8 * time.Second, CheckRedirect: func(req *http.Request, via []*http.Request) error {
		if len(via) >= 5 {
			return fmt.Errorf("重定向次数过多")
		}
		if req.URL.Scheme != "https" && !isLoopbackHost(req.URL.Hostname()) {
			return fmt.Errorf("更新检查只允许 https 重定向")
		}
		return nil
	}}
	resp, err := client.Do(req)
	if err != nil {
		return persist()
	}
	defer resp.Body.Close()
	data, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if resp.StatusCode != http.StatusOK {
		return persist()
	}
	var payload struct {
		TagName string `json:"tag_name"`
		HTMLURL string `json:"html_url"`
	}
	if json.Unmarshal(data, &payload) != nil || strings.TrimSpace(payload.TagName) == "" {
		return persist()
	}
	tag := strings.TrimSpace(payload.TagName)
	status.LatestVersion = &tag
	if validReleaseURL(payload.HTMLURL) {
		releaseURL := strings.TrimSpace(payload.HTMLURL)
		status.ReleaseURL = &releaseURL
	}
	status.Available = isNewerVersion(tag, s.Version)
	return persist()
}

// StartUpdateCheck launches a background check unless disabled via env.
// Failure is silent by design (offline-first desktop app).
func (s *Server) StartUpdateCheck() {
	if os.Getenv("MEDIADESK_NO_UPDATE_CHECK") != "" {
		return
	}
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		status := s.CheckForUpdate(ctx)
		if status.Available && status.LatestVersion != nil {
			fmt.Printf("MediaDesk 发现新版本 %s（当前 %s），发布页：%v\n", *status.LatestVersion, status.CurrentVersion, status.ReleaseURL)
		}
	}()
}

func (s *Server) handleSettingsUpdateStatus(w http.ResponseWriter, args []json.RawMessage) {
	writeOK(w, s.storedUpdateStatus())
}

func (s *Server) handleSettingsCheckUpdate(w http.ResponseWriter, args []json.RawMessage) {
	ctx, cancel := context.WithTimeout(context.Background(), 12*time.Second)
	defer cancel()
	writeOK(w, s.CheckForUpdate(ctx))
}

func isLoopbackHost(host string) bool {
	h := strings.ToLower(host)
	return h == "127.0.0.1" || h == "localhost" || h == "::1"
}

// validReleaseURL only accepts https release pages on github.com (or the
// operator-configured override host), so a hostile/compromised endpoint
// cannot steer the banner button to a lookalike download.
func validReleaseURL(raw string) bool {
	parsed, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || parsed.Scheme != "https" || parsed.Host == "" {
		return false
	}
	host := strings.ToLower(parsed.Hostname())
	if host == "github.com" {
		return true
	}
	if override := strings.TrimSpace(os.Getenv("MEDIADESK_UPDATE_URL")); override != "" {
		if ou, err := url.Parse(override); err == nil && strings.EqualFold(ou.Hostname(), host) {
			return true
		}
	}
	return false
}
