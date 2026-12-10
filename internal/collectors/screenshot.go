package collectors

import (
	"context"
	"encoding/base64"
	"fmt"
	"os"
	"path/filepath"
	"time"
)

// ScreenshotHTML renders a full HTML document in a headless dedicated Chrome
// at the exact viewport size and returns PNG bytes. Used for card export.
func (s *Service) ScreenshotHTML(ctx context.Context, html string, width, height int) ([]byte, error) {
	return s.ScreenshotHTMLScaled(ctx, html, width, height, 1)
}

// ScreenshotHTMLScaled is ScreenshotHTML with an explicit device scale factor.
func (s *Service) ScreenshotHTMLScaled(ctx context.Context, html string, width, height int, scale float64) ([]byte, error) {
	profileKey := CollectionKey(s.Store.WorkspaceRoot, "card-export", "shared")
	driver := NewChromeCdpDriver(ChromeCdpOptions{
		ProfileDir: filepath.Join(s.UserData, "chrome-profiles", profileKey),
		Port:       ChromePortForKey(profileKey),
		Headless:   true,
	})
	defer func() {
		_ = driver.CloseBrowser(ctx)
	}()
	tmpDir := filepath.Join(s.UserData, "card-export-tmp")
	if err := os.MkdirAll(tmpDir, 0o755); err != nil {
		return nil, err
	}
	htmlPath := filepath.Join(tmpDir, "page.html")
	if err := os.WriteFile(htmlPath, []byte(html), 0o644); err != nil {
		return nil, err
	}
	defer os.Remove(htmlPath)
	if err := driver.OpenTarget(ctx, "file://"+htmlPath); err != nil {
		return nil, err
	}
	if _, err := driver.Call(ctx, "Emulation.setDeviceMetricsOverride", map[string]any{
		"width": width, "height": height, "deviceScaleFactor": scale, "mobile": false,
	}); err != nil {
		return nil, err
	}
	time.Sleep(350 * time.Millisecond)
	result, err := driver.Call(ctx, "Page.captureScreenshot", map[string]any{
		"format": "png", "captureBeyondViewport": false,
	})
	if err != nil {
		return nil, err
	}
	dataStr, _ := result["data"].(string)
	if dataStr == "" {
		return nil, fmt.Errorf("截图未返回数据")
	}
	return base64.StdEncoding.DecodeString(dataStr)
}
