package collectors

import (
	"context"
	"fmt"
	"path/filepath"
)

// profilePlatform resolves which platform's shared login profile a driver
// uses. Every role that needs a logged-in browser (portal login tabs, doctor
// checks, channel sync, benchmark page collection) reuses the single
// portal:<platform> profile, so one login serves all of them and no throwaway
// Chrome profiles are created per task.
func (s *Service) profilePlatform(mode, id string) string {
	switch mode {
	case "portal":
		return id
	case "research":
		return ""
	case "benchmark":
		var platform string
		if s.Store != nil && s.Store.DB != nil {
			_ = s.Store.DB.QueryRow(`SELECT platform FROM tracked_creators WHERE id = ?`, id).Scan(&platform)
		}
		return platform
	default:
		return mode
	}
}

func (s *Service) driverKeyFor(mode, id string) string {
	if platform := s.profilePlatform(mode, id); platform != "" {
		return "portal|" + platform
	}
	return lockKey(s.Store.WorkspaceRoot, mode, id)
}

func (s *Service) profileKeyFor(mode, id string) string {
	if platform := s.profilePlatform(mode, id); platform != "" {
		return CollectionKey(s.Store.WorkspaceRoot, "portal", platform)
	}
	return CollectionKey(s.Store.WorkspaceRoot, mode, id)
}

func (s *Service) driverFor(mode, id string) *ChromeCdpDriver {
	key := s.driverKeyFor(mode, id)
	s.mu.Lock()
	defer s.mu.Unlock()
	if d, ok := s.drivers[key]; ok {
		return d
	}
	profileKey := s.profileKeyFor(mode, id)
	driver := NewChromeCdpDriver(ChromeCdpOptions{
		ProfileDir: filepath.Join(s.UserData, "chrome-profiles", profileKey),
		Port:       ChromePortForKey(profileKey),
	})
	s.drivers[key] = driver
	return driver
}

// portalDriverIfLive returns the shared portal driver only when its Chrome is
// already running (in this process, or left running from an earlier one), so
// background work never pops a new Chrome window on its own.
func (s *Service) portalDriverIfLive(platform string) *ChromeCdpDriver {
	if platform == "" {
		return nil
	}
	key := s.driverKeyFor("portal", platform)
	s.mu.Lock()
	driver, ok := s.drivers[key]
	busy := s.loginBusy[platform]
	s.mu.Unlock()
	if busy {
		// A login tab is being used right now: background work must not
		// navigate it away from the login page.
		return nil
	}
	if ok {
		return driver
	}
	port := ChromePortForKey(s.profileKeyFor("portal", platform))
	if fetchVersion(fmt.Sprintf("http://127.0.0.1:%d/json/version", port)) == nil {
		return nil
	}
	return s.driverFor("portal", platform)
}

func (s *Service) portalDriverFor(platform string) *ChromeCdpDriver {
	return s.driverFor("portal", platform)
}

// OpenTargetFor opens (or navigates) the dedicated Chrome tab for a target.
func (s *Service) OpenTargetFor(ctx context.Context, target Target) error {
	driver := s.driverFor(target.Mode, target.ID)
	return driver.OpenTarget(ctx, target.URL)
}

// OpenPortal opens the official backend in the shared portal Chrome profile.
func (s *Service) OpenPortal(ctx context.Context, platform, url string) error {
	driver := s.portalDriverFor(platform)
	return driver.OpenTarget(ctx, url)
}

// PortalSessionStatus reports per-platform login presence without reading values.
func (s *Service) PortalSessionStatus(ctx context.Context) map[string]bool {
	out := map[string]bool{}
	s.mu.Lock()
	driversCopy := map[string]*ChromeCdpDriver{}
	for k, v := range s.drivers {
		driversCopy[k] = v
	}
	s.mu.Unlock()
	for platform := range PortalURLs {
		key := s.driverKeyFor("portal", platform)
		driver, ok := driversCopy[key]
		if !ok {
			out[platform] = false
			continue
		}
		out[platform] = driver.HasCookiesForDomains(ctx, PortalDomains[platform])
	}
	return out
}

// platformSessionCookieKeys are the cookie names that mean "logged in" for a
// platform; presence of cookies alone (ttwid etc.) is not enough.
var platformSessionCookieKeys = map[string][]string{
	"douyin":      {"sessionid", "sessionid_ss"},
	"channels":    {"sessionid", "wxuin"},
	"wechat":      {"slave_sid", "slave_user"},
	"xiaohongshu": {"web_session", "access-token-creator.xiaohongshu.com"},
	"bilibili":    {"SESSDATA", "bili_jct"},
	"youtube":     {"SID", "SSID", "LOGIN_INFO"},
	"x":           {"auth_token", "ct0"},
	"tiktok":      {"sessionid", "sessionid_ss"},
}

// HasPlatformSession reports whether cookies contain a session cookie for the
// platform (unknown platforms fall back to "any cookie for the domains").
func HasPlatformSession(platform string, cookies map[string]string) bool {
	keys := platformSessionCookieKeys[platform]
	if len(keys) == 0 {
		return len(cookies) > 0
	}
	for _, key := range keys {
		if cookies[key] != "" {
			return true
		}
	}
	return false
}
