package collectors

import (
	"context"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestChromeCdpMainWorldEvaluate(t *testing.T) {
	executable := FindChromeExecutable()
	if executable == "" {
		t.Skip("Google Chrome not found on this machine")
	}
	profileDir := filepath.Join(t.TempDir(), "profile")
	driver := NewChromeCdpDriver(ChromeCdpOptions{
		ProfileDir:     profileDir,
		Port:           ChromePortForKey("cdp-test-" + profileDir),
		Headless:       true,
		ExecutablePath: executable,
	})
	ctx := context.Background()
	page := "data:text/html," +
		"%3Ctitle%3Eprobe-title%3C%2Ftitle%3E%3Cscript%3Ewindow.__probe%3D%7Baweme_id%3A42%7D%3B%3C%2Fscript%3E"
	if err := driver.OpenTarget(ctx, page); err != nil {
		t.Fatalf("open target: %v", err)
	}
	defer func() {
		_ = driver.CloseBrowser(ctx)
		time.Sleep(1500 * time.Millisecond)
	}()
	var title string
	if err := driver.Evaluate(ctx, "document.title", &title); err != nil || title != "probe-title" {
		t.Fatalf("title=%q err=%v", title, err)
	}
	var probeID int
	if err := driver.Evaluate(ctx, "window.__probe.aweme_id", &probeID); err != nil || probeID != 42 {
		t.Fatalf("main-world probe=%d err=%v", probeID, err)
	}
	// extractors injection works in the same main world
	ex := newExecutor(driver)
	raw, err := ex.call(ctx, "readChannelsPage")
	if err != nil {
		t.Fatalf("extractor call: %v", err)
	}
	if len(raw) == 0 {
		t.Fatal("extractor returned empty")
	}
	if _, err := os.Stat(profileDir); err != nil {
		t.Fatalf("profile dir not created: %v", err)
	}
}
