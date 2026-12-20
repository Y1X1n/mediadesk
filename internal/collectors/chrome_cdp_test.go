package collectors

import (
	"context"
	"encoding/base64"
	"encoding/json"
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

func TestReadChannelsPageExtractsCovers(t *testing.T) {
	executable := FindChromeExecutable()
	if executable == "" {
		t.Skip("Google Chrome not found on this machine")
	}
	profileDir := filepath.Join(t.TempDir(), "profile")
	driver := NewChromeCdpDriver(ChromeCdpOptions{
		ProfileDir:     profileDir,
		Port:           ChromePortForKey("cdp-channels-cover-" + profileDir),
		Headless:       true,
		ExecutablePath: executable,
	})
	ctx := context.Background()
	html := `<div class="post-feed-item"><img src="https://example.test/cover-1.jpg">` +
		`<div>视频号作品一</div><div>播放</div><div>1.2万</div><div>点赞</div><div>345</div></div>` +
		`<div class="post-feed-item"><div style="background-image:url('https://example.test/cover-2.jpg')"></div>` +
		`<div>视频号作品二</div></div>`
	page := "data:text/html;charset=utf-8;base64," + base64.StdEncoding.EncodeToString([]byte(html))
	if err := driver.OpenTarget(ctx, page); err != nil {
		t.Fatalf("open target: %v", err)
	}
	defer func() {
		_ = driver.CloseBrowser(ctx)
		time.Sleep(1500 * time.Millisecond)
	}()
	ex := newExecutor(driver)
	raw, err := ex.call(ctx, "readChannelsPage")
	if err != nil {
		t.Fatalf("readChannelsPage: %v", err)
	}
	var snap scrollSnapshot
	if err := json.Unmarshal(raw, &snap); err != nil {
		t.Fatalf("decode: %v (%s)", err, raw)
	}
	if len(snap.Rows) != 2 {
		t.Fatalf("rows = %d: %s", len(snap.Rows), raw)
	}
	first := snap.Rows[0]
	if first.Title != "视频号作品一" || first.Extra["coverUrl"] != "https://example.test/cover-1.jpg" {
		t.Fatalf("first row wrong: %+v", first)
	}
	if first.Views == nil || *first.Views != 12000 || first.Likes == nil || *first.Likes != 345 {
		t.Fatalf("first row metrics wrong: %+v", first)
	}
	second := snap.Rows[1]
	if second.Title != "视频号作品二" || second.Extra["coverUrl"] != "https://example.test/cover-2.jpg" {
		t.Fatalf("second row cover wrong: %+v", second)
	}
}
