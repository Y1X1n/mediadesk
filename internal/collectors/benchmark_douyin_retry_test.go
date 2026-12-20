package collectors

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"path/filepath"
	"testing"
	"time"
)

func TestCollectDouyinBenchmarkRetriesServiceError(t *testing.T) {
	executable := FindChromeExecutable()
	if executable == "" {
		t.Skip("Google Chrome not found on this machine")
	}
	profileDir := filepath.Join(t.TempDir(), "profile")
	driver := NewChromeCdpDriver(ChromeCdpOptions{
		ProfileDir:     profileDir,
		Port:           ChromePortForKey("cdp-douyin-bench-" + profileDir),
		Headless:       true,
		ExecutablePath: executable,
	})
	ctx := context.Background()
	html := `<!doctype html><html><body>
<div id="app">
  <h1 data-e2e="user-title">测试对标博主</h1>
  <div data-e2e="user-desc">AI 工具测评</div>
  <div data-e2e="user-info"><div>粉丝 2.3万</div><div>获赞 12.5万</div></div>
  <div id="list">服务异常，重新<span id="refresh">刷新</span>拉取数据</div>
</div>
<script>
document.getElementById('refresh').addEventListener('click', () => {
  document.getElementById('list').innerHTML =
    '<div data-e2e="user-post-item"><a href="https://www.douyin.com/video/7300000000000000001"><img src="https://example.test/c1.jpg"><p>对标作品一：AI 剪辑</p></a><span data-e2e="video-like-count">1.2万</span><span>2天前</span></div>' +
    '<div data-e2e="user-post-item"><a href="https://www.douyin.com/video/7300000000000000002"><img src="https://example.test/c2.jpg"><p>对标作品二：批量出图</p></a><span data-e2e="video-like-count">345</span><span>11月30日</span></div>' +
    '<div data-e2e="user-post-item"><a href="https://www.douyin.com/video/7300000000000000003"><img src="https://example.test/c3.jpg"><div>置顶</div><div>13.2万</div><div>真正的作品标题：置顶和点赞数不能当标题</div></a><span data-e2e="video-like-count">13.2万</span></div>';
});
</script></body></html>`
	page := "data:text/html;charset=utf-8;base64," + base64.StdEncoding.EncodeToString([]byte(html))
	if err := driver.OpenTarget(ctx, page); err != nil {
		t.Fatalf("open target: %v", err)
	}
	defer func() {
		_ = driver.CloseBrowser(ctx)
		time.Sleep(1500 * time.Millisecond)
	}()
	result, err := collectDouyinBenchmark(ctx, driver, page, 30)
	if err != nil {
		t.Fatalf("collectDouyinBenchmark: %v", err)
	}
	if len(result.Works) != 3 {
		t.Fatalf("works = %d: %+v", len(result.Works), result.Works)
	}
	first := result.Works[0]
	if first.Title != "对标作品一：AI 剪辑" || first.Likes == nil || *first.Likes != 12000 {
		t.Fatalf("first work wrong: %+v", first)
	}
	if first.CoverURL == nil || *first.CoverURL != "https://example.test/c1.jpg" {
		t.Fatalf("first cover wrong: %+v", first.CoverURL)
	}
	if first.PlatformItemID == nil || *first.PlatformItemID != "7300000000000000001" || first.PublishedAt == nil {
		t.Fatalf("first identity/date wrong: %+v", first)
	}
	second := result.Works[1]
	if second.Title != "对标作品二：批量出图" || second.Likes == nil || *second.Likes != 345 {
		t.Fatalf("second work wrong: %+v", second)
	}
	if result.Profile.Followers == nil || *result.Profile.Followers != 23000 {
		t.Fatalf("profile followers wrong: %+v", result.Profile.Followers)
	}
	// Badge / like-count text must never win over the real title.
	third := result.Works[2]
	if third.Title != "真正的作品标题：置顶和点赞数不能当标题" || third.Likes == nil || *third.Likes != 132000 {
		t.Fatalf("noise-line title picked wrong: %+v", third)
	}
}

func TestBenchmarkDouyinRawIgnoresStrayVideoLinks(t *testing.T) {
	executable := FindChromeExecutable()
	if executable == "" {
		t.Skip("Google Chrome not found on this machine")
	}
	profileDir := filepath.Join(t.TempDir(), "profile")
	driver := NewChromeCdpDriver(ChromeCdpOptions{
		ProfileDir:     profileDir,
		Port:           ChromePortForKey("cdp-douyin-stray-" + profileDir),
		Headless:       true,
		ExecutablePath: executable,
	})
	ctx := context.Background()
	html := `<!doctype html><html><body>
<div data-e2e="user-title">测试对标博主</div>
<nav><a href="https://www.douyin.com/video/7000000000000000001">推荐视频一</a><a href="https://www.douyin.com/video/7000000000000000002">推荐视频二</a></nav>
<div id="list">服务异常，重新刷新拉取数据</div>
</body></html>`
	page := "data:text/html;charset=utf-8;base64," + base64.StdEncoding.EncodeToString([]byte(html))
	if err := driver.OpenTarget(ctx, page); err != nil {
		t.Fatalf("open target: %v", err)
	}
	defer func() {
		_ = driver.CloseBrowser(ctx)
		time.Sleep(1500 * time.Millisecond)
	}()
	ex := newExecutor(driver)
	raw, err := ex.call(ctx, "benchmarkDouyinRaw")
	if err != nil {
		t.Fatalf("benchmarkDouyinRaw: %v", err)
	}
	var parsed struct {
		Works []struct {
			Title string `json:"title"`
		} `json:"works"`
	}
	if err := json.Unmarshal(raw, &parsed); err != nil {
		t.Fatalf("decode: %v", err)
	}
	if len(parsed.Works) != 0 {
		t.Fatalf("stray navigation links must not become works: %+v", parsed.Works)
	}
}
