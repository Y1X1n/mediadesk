package collectors

import (
	"context"
	"errors"
	"time"
)

// ErrLoginTimeout means the login tab stayed open for the whole wait window
// without a session cookie appearing.
var ErrLoginTimeout = errors.New("等待登录超时")

const loginPollInterval = 2 * time.Second

// WaitPlatformLogin opens url as a tab in the platform's persistent portal
// Chrome window and polls its cookies until one of sessionKeys is present.
func (s *Service) WaitPlatformLogin(ctx context.Context, platform, url string, timeout time.Duration, sessionKeys []string) (map[string]string, error) {
	s.mu.Lock()
	if s.loginBusy == nil {
		s.loginBusy = map[string]bool{}
	}
	s.loginBusy[platform] = true
	s.mu.Unlock()
	defer func() {
		s.mu.Lock()
		delete(s.loginBusy, platform)
		s.mu.Unlock()
	}()
	if err := s.OpenLoginURL(ctx, platform, url); err != nil {
		return nil, err
	}
	deadline := time.Now().Add(timeout)
	for {
		cookies := s.PlatformLoginCookies(ctx, platform)
		for _, key := range sessionKeys {
			if cookies[key] != "" {
				return cookies, nil
			}
		}
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		if time.Now().After(deadline) {
			return nil, ErrLoginTimeout
		}
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-time.After(loginPollInterval):
		}
	}
}

// OpenLoginURL navigates the shared portal tab for platform to url (the window
// is created once and reused afterwards).
func (s *Service) OpenLoginURL(ctx context.Context, platform, url string) error {
	driver := s.portalDriverFor(platform)
	return driver.OpenTarget(ctx, url)
}

// PlatformLoginCookies returns the cookies the shared portal driver holds for
// the platform's domains; empty when no tab is attached yet.
func (s *Service) PlatformLoginCookies(ctx context.Context, platform string) map[string]string {
	driver := s.portalDriverFor(platform)
	return driver.CookiesForDomains(ctx, PortalDomains[platform])
}
