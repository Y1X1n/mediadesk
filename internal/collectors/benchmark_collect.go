package collectors

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"

	"mediadesk-go/internal/store"
)

// ---------- benchmark page-API collectors (upstream benchmark/collectors.ts + parse.ts port) ----------

const benchmarkMaxItems = 30

type CollectedProfile struct {
	Platform   string
	UID        *string
	Name       string
	ProfileURL string
	AvatarURL  *string
	Bio        string
	IPLocation *string
	Followers  *int64
	TotalLikes *int64
	TotalWorks *int64
}

type CollectedWork struct {
	PlatformItemID *string
	Title          string
	URL            *string
	CoverURL       *string
	PublishedAt    *string
	DurationSec    *int64
	Views          *int64
	Likes          *int64
	Collects       *int64
	Shares         *int64
	Comments       *int64
}

type benchmarkCollectResult struct {
	Profile CollectedProfile
	Works   []CollectedWork
	Source  string
}

// parseCompactNumber delegates to numparse.Compact (kept as a local alias
// for the many benchmark parse call sites in this file).
func expandBenchmarkShortLink(ctx context.Context, rawURL string) string {
	parsed, err := url.Parse(rawURL)
	if err != nil || !benchmarkShortLinkHosts[strings.ToLower(parsed.Hostname())] {
		return rawURL
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, rawURL, nil)
	if err != nil {
		return rawURL
	}
	req.Header.Set("User-Agent", benchmarkBrowserUA)
	client := &http.Client{Timeout: 15 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return rawURL
	}
	defer resp.Body.Close()
	_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 1<<20))
	if resp.Request != nil && resp.Request.URL != nil {
		return resp.Request.URL.String()
	}
	return rawURL
}

func fetchBenchmarkJSON(ctx context.Context, url string) (any, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", benchmarkBrowserUA)
	req.Header.Set("Referer", "https://www.bilibili.com/")
	req.Header.Set("Accept", "application/json, text/plain, */*")
	client := &http.Client{Timeout: 20 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	data, err := io.ReadAll(io.LimitReader(resp.Body, 5<<20))
	if err != nil {
		return nil, err
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, fmt.Errorf("公开接口返回 HTTP %d：%s", resp.StatusCode, url)
	}
	var out any
	if err := json.Unmarshal(data, &out); err != nil {
		return nil, err
	}
	// B站信封：HTTP 200 但 code != 0（如 -799 限频）同样视为接口失败，触发上层兜底。
	if record := anyRecord(out); len(record) > 0 {
		if code, ok := record["code"].(float64); ok && code != 0 {
			msg := anyText(record["message"])
			if msg == "" {
				msg = "接口返回错误码"
			}
			return nil, fmt.Errorf("公开接口返回错误（code %d）：%s", int(code), msg)
		}
	}
	return out, nil
}

func limitBenchmarkWorks(works []CollectedWork, maxItems int) []CollectedWork {
	if maxItems <= 0 {
		maxItems = benchmarkMaxItems
	}
	if maxItems > 100 {
		maxItems = 100
	}
	out := []CollectedWork{}
	for _, work := range works {
		if strings.TrimSpace(work.Title) == "" {
			continue
		}
		out = append(out, work)
		if len(out) >= maxItems {
			break
		}
	}
	return out
}

func waitForSelectorCount(ctx context.Context, driver *ChromeCdpDriver, selector string, timeout time.Duration) bool {
	deadline := time.Now().Add(timeout)
	expr := fmt.Sprintf("document.querySelectorAll(%s).length", strconv.Quote(selector))
	for time.Now().Before(deadline) {
		value, err := driver.EvaluateValue(ctx, expr)
		if err == nil {
			if n, ok := value.(float64); ok && n > 0 {
				return true
			}
		}
		driver.Sleep(300)
	}
	return false
}

// gateAfterWait re-checks the human gate right before reading the page:
// login walls/captchas often appear only after the initial shell loads.
func gateAfterWait(ctx context.Context, ex *executor) error {
	if err := checkHumanGate(ctx, ex); err != nil {
		return err
	}
	return nil
}

func scrollBenchmark(ctx context.Context, ex *executor, times int) {
	for i := 0; i < times; i++ {
		_, _ = ex.call(ctx, "scrollWorkList")
		ex.driver.Sleep(500)
	}
}

func collectBilibiliSpaceViaCDP(ctx context.Context, ex *executor, profileURL string, uid *string, maxItems int) (benchmarkCollectResult, error) {
	target := profileURL
	if !strings.Contains(target, "space.bilibili.com") {
		uidStr := ""
		if uid != nil {
			uidStr = *uid
		}
		target = "https://space.bilibili.com/" + uidStr + "/video"
	}
	ex2 := newExecutor(ex.driver)
	if err := ex.driver.OpenTarget(ctx, target); err != nil {
		return benchmarkCollectResult{}, err
	}
	ex2.invalidate()
	if err := checkHumanGate(ctx, ex2); err != nil {
		return benchmarkCollectResult{}, err
	}
	found := waitForSelectorCount(ctx, ex.driver, `a[href*="/video/BV"]`, 12*time.Second)
	if err := gateAfterWait(ctx, ex2); err != nil {
		return benchmarkCollectResult{}, err
	}
	if !found {
		return benchmarkCollectResult{}, fmt.Errorf("等待 B 站投稿列表超时（页面可能需要登录或触发验证）。")
	}
	ex2.invalidate()
	rawMsg, err := ex2.call(ctx, "benchmarkBilibiliSpaceRaw")
	if err != nil {
		return benchmarkCollectResult{}, err
	}
	var raw bilibiliSpaceRawProfile
	if err := json.Unmarshal(rawMsg, &raw); err != nil {
		return benchmarkCollectResult{}, err
	}
	profile, works := parseBilibiliSpaceRaw(raw, time.Now())
	if raw.PageURL != "" {
		profile.ProfileURL = raw.PageURL
	}
	return benchmarkCollectResult{Profile: profile, Works: limitBenchmarkWorks(works, maxItems), Source: "chromium"}, nil
}

func collectBilibiliBenchmark(ctx context.Context, ex *executor, inputUID *string, profileURL string, maxItems int) (benchmarkCollectResult, error) {
	uid := inputUID
	if uid == nil {
		uid = benchmarkUIDFromURL(profileURL, `space\.bilibili\.com/(\d+)`)
	}
	if uid == nil {
		uid = benchmarkUIDFromURL(profileURL, `mid=(\d+)`)
	}
	if uid == nil {
		return benchmarkCollectResult{}, fmt.Errorf("B 站对标号缺少 UID，无法采集。")
	}
	cardRaw, err := fetchBenchmarkJSON(ctx, "https://api.bilibili.com/x/web-interface/card?mid="+url.QueryEscape(*uid))
	if err != nil {
		return collectBilibiliSpaceViaCDP(ctx, ex, profileURL, uid, maxItems)
	}
	profile, err := parseBilibiliCardJSON(cardRaw)
	if err != nil {
		return collectBilibiliSpaceViaCDP(ctx, ex, profileURL, uid, maxItems)
	}
	works := []CollectedWork{}
	var listErr error
	if listRaw, ferr := fetchBenchmarkJSON(ctx, "https://api.bilibili.com/x/space/arc/search?mid="+url.QueryEscape(*uid)+"&ps=30&pn=1"); ferr == nil {
		works = parseBilibiliWorksJSON(listRaw)
	} else {
		listErr = ferr
	}
	if len(works) == 0 {
		space, serr := collectBilibiliSpaceViaCDP(ctx, ex, profileURL, uid, maxItems)
		if serr != nil {
			if listErr != nil {
				return benchmarkCollectResult{}, fmt.Errorf("B 站作品列表接口失败（%v），且主页渲染兜底失败：%w", listErr, serr)
			}
			return benchmarkCollectResult{}, serr
		}
		works = space.Works
	}
	return benchmarkCollectResult{Profile: profile, Works: limitBenchmarkWorks(works, maxItems), Source: "bilibili-api"}, nil
}

// douyinPostSelector only matches real post cards / links inside the profile's
// post list. A bare a[href*="/video/"] also matches unrelated links on the
// page (首页推荐、导航), which used to yield junk rows when the list failed.
const douyinPostSelector = `[data-e2e="user-post-item"], [data-e2e="user-post-list"] a[href*="/video/"]`

func douyinBodyText(ctx context.Context, driver *ChromeCdpDriver) string {
	value, err := driver.EvaluateValue(ctx, "document.body ? document.body.innerText : ''")
	if err != nil {
		return ""
	}
	text, _ := value.(string)
	return text
}

// clickDouyinRefresh presses the profile page's inline "刷新" link in the
// 「服务异常，重新刷新拉取数据」 prompt; reloads the tab when none is found.
func clickDouyinRefresh(ctx context.Context, driver *ChromeCdpDriver) {
	clicked, _ := driver.EvaluateValue(ctx, `(() => {
		const leaves = Array.from(document.querySelectorAll('*')).filter((el) => el.children.length === 0);
		const el = leaves.find((n) => /^(刷新|重新刷新|刷新拉取数据|重新加载)$/.test((n.textContent || '').trim()))
			|| leaves.find((n) => /刷新拉取数据/.test((n.textContent || '').trim()));
		if (!el) return false;
		el.click();
		return true;
	})()`)
	if ok, _ := clicked.(bool); !ok {
		_ = driver.Reload(ctx)
	}
}

func collectDouyinBenchmark(ctx context.Context, driver *ChromeCdpDriver, profileURL string, maxItems int) (benchmarkCollectResult, error) {
	ex := newExecutor(driver)
	if err := driver.OpenTarget(ctx, profileURL); err != nil {
		return benchmarkCollectResult{}, err
	}
	ex.invalidate()
	if err := checkHumanGate(ctx, ex); err != nil {
		return benchmarkCollectResult{}, err
	}
	found := false
	lastText := ""
	for attempt := 0; attempt < 4 && !found; attempt++ {
		if text := douyinBodyText(ctx, driver); strings.Contains(text, "服务异常") || strings.Contains(text, "重新刷新") {
			// Douyin often answers the first profile render with this prompt;
			// clicking its 刷新 link (then reloading) usually loads the list.
			if attempt == 0 {
				clickDouyinRefresh(ctx, driver)
			} else {
				_ = driver.Reload(ctx)
			}
			driver.Sleep(1200)
		}
		found = waitForSelectorCount(ctx, driver, douyinPostSelector, 8*time.Second)
		if found {
			break
		}
		if err := gateAfterWait(ctx, ex); err != nil {
			return benchmarkCollectResult{}, err
		}
		lastText = douyinBodyText(ctx, driver)
		if strings.Contains(lastText, "登录后查看") || strings.Contains(lastText, "扫码登录") || strings.Contains(lastText, "请先登录") {
			return benchmarkCollectResult{}, fmt.Errorf("抖音主页要求登录：请在这个 MediaDesk Chrome 窗口打开 https://www.douyin.com/ 扫码登录，或在 系统 → 抖音采集工具 点「扫码登录抖音」后再点「同步作品」。")
		}
	}
	if !found {
		if strings.Contains(lastText, "服务异常") || strings.Contains(lastText, "重新刷新") {
			return benchmarkCollectResult{}, fmt.Errorf("抖音主页提示「服务异常，重新刷新拉取数据」（通常是未登录抖音或被风控）：请在该 Chrome 窗口登录抖音，或在 系统 → 抖音采集工具 点「扫码登录抖音」后再同步。")
		}
		return benchmarkCollectResult{}, fmt.Errorf("等待抖音作品列表超时（页面可能需要登录或触发验证），已留窗口供人工处理。")
	}
	scrollBenchmark(ctx, ex, 3)
	ex.invalidate()
	rawMsg, err := ex.call(ctx, "benchmarkDouyinRaw")
	if err != nil {
		return benchmarkCollectResult{}, err
	}
	var raw douyinRawProfile
	if err := json.Unmarshal(rawMsg, &raw); err != nil {
		return benchmarkCollectResult{}, err
	}
	profile, works := parseDouyinRaw(raw, time.Now())
	if raw.PageURL != "" {
		profile.ProfileURL = raw.PageURL
	}
	if len(works) == 0 {
		return benchmarkCollectResult{}, fmt.Errorf("没有从主页解析到作品：请确认打开的 Chrome 窗口里主页能正常显示作品列表后再试。")
	}
	return benchmarkCollectResult{Profile: profile, Works: limitBenchmarkWorks(works, maxItems), Source: "chromium"}, nil
}

func collectXhsBenchmark(ctx context.Context, driver *ChromeCdpDriver, profileURL string, maxItems int) (benchmarkCollectResult, error) {
	ex := newExecutor(driver)
	if err := driver.OpenTarget(ctx, profileURL); err != nil {
		return benchmarkCollectResult{}, err
	}
	ex.invalidate()
	if err := checkHumanGate(ctx, ex); err != nil {
		return benchmarkCollectResult{}, err
	}
	found := waitForSelectorCount(ctx, driver, `a[href*="/explore/"], a[href*="/discovery/item/"]`, 15*time.Second)
	if err := gateAfterWait(ctx, ex); err != nil {
		return benchmarkCollectResult{}, err
	}
	if !found {
		return benchmarkCollectResult{}, fmt.Errorf("等待小红书作品列表超时（页面可能需要登录或触发验证），已留窗口供人工处理。")
	}
	scrollBenchmark(ctx, ex, 2)
	ex.invalidate()
	rawMsg, err := ex.call(ctx, "benchmarkXhsRaw")
	if err != nil {
		return benchmarkCollectResult{}, err
	}
	var raw xhsRawProfile
	if err := json.Unmarshal(rawMsg, &raw); err != nil {
		return benchmarkCollectResult{}, err
	}
	profile, works := parseXhsRaw(raw, time.Now())
	if raw.PageURL != "" {
		profile.ProfileURL = raw.PageURL
	}
	return benchmarkCollectResult{Profile: profile, Works: limitBenchmarkWorks(works, maxItems), Source: "chromium"}, nil
}

func collectYoutubeBenchmark(ctx context.Context, driver *ChromeCdpDriver, inputUID *string, profileURL string, maxItems int) (benchmarkCollectResult, error) {
	videosURL := profileURL
	if !regexp.MustCompile(`/videos(?:[?#]|$)`).MatchString(profileURL) {
		videosURL = strings.TrimRight(profileURL, "/") + "/videos"
	}
	ex := newExecutor(driver)
	if err := driver.OpenTarget(ctx, videosURL); err != nil {
		return benchmarkCollectResult{}, err
	}
	ex.invalidate()
	if err := checkHumanGate(ctx, ex); err != nil {
		return benchmarkCollectResult{}, err
	}
	initialJSON := ""
	deadline := time.Now().Add(20 * time.Second)
	for time.Now().Before(deadline) {
		value, err := driver.EvaluateValue(ctx, `(() => { const data = window.ytInitialData; if (!data) return null; return JSON.stringify(data).slice(0, 3000000); })()`)
		if err == nil {
			if str, ok := value.(string); ok && len(str) > 200 {
				initialJSON = str
				break
			}
		}
		driver.Sleep(1000)
	}
	if initialJSON == "" {
		return benchmarkCollectResult{}, fmt.Errorf("20 秒内未读取到 YouTube ytInitialData（频道页可能未加载完成）。")
	}
	scrollBenchmark(ctx, ex, 2)
	if value, err := driver.EvaluateValue(ctx, `(() => { const data = window.ytInitialData; return data ? JSON.stringify(data) : ''; })()`); err == nil {
		if str, ok := value.(string); ok && len(str) > 200 {
			initialJSON = str
		}
	}
	parsed := parseYoutubeInitialData(initialJSON, time.Now())
	uid := parsed.ChannelID
	if uid == nil {
		uid = inputUID
	}
	name := parsed.Name
	pageURL := videosURL
	if v, err := driver.EvaluateValue(ctx, "location.href"); err == nil {
		if str, ok := v.(string); ok && str != "" {
			pageURL = str
		}
	}
	if name == "" {
		name = pageURL
	}
	profileURLResult := pageURL
	if parsed.ChannelID != nil {
		profileURLResult = "https://www.youtube.com/channel/" + *parsed.ChannelID
	}
	var totalWorks *int64
	if len(parsed.Works) > 0 {
		n := int64(len(parsed.Works))
		totalWorks = &n
	}
	profile := CollectedProfile{
		Platform: "youtube", UID: uid, Name: name, ProfileURL: profileURLResult,
		AvatarURL: parsed.AvatarURL, Bio: parsed.Bio, Followers: parsed.Subscribers, TotalWorks: totalWorks,
	}
	return benchmarkCollectResult{Profile: profile, Works: limitBenchmarkWorks(parsed.Works, maxItems), Source: "chromium"}, nil
}

func collectedWorksToRows(works []CollectedWork) []map[string]any {
	rows := []map[string]any{}
	seen := map[string]bool{}
	for _, work := range works {
		key := ""
		if work.PlatformItemID != nil {
			key = "id:" + *work.PlatformItemID
		} else if work.URL != nil {
			key = "url:" + *work.URL + "|" + work.Title
		} else {
			key = "title:" + work.Title
		}
		if seen[key] {
			continue
		}
		seen[key] = true
		extra := map[string]any{}
		if work.CoverURL != nil && *work.CoverURL != "" {
			extra["coverUrl"] = *work.CoverURL
		}
		if work.DurationSec != nil {
			extra["durationSec"] = *work.DurationSec
		}
		row := map[string]any{
			"title":       truncateRunes(work.Title, 500),
			"url":         strPtrOrNilAny(work.URL),
			"publishedAt": strPtrOrNilAny(work.PublishedAt),
			"views":       int64PtrOrNilAny(work.Views),
			"likes":       int64PtrOrNilAny(work.Likes),
			"comments":    int64PtrOrNilAny(work.Comments),
			"favorites":   int64PtrOrNilAny(work.Collects),
			"shares":      int64PtrOrNilAny(work.Shares),
			"extra":       extra,
		}
		if work.PlatformItemID != nil {
			row["id"] = *work.PlatformItemID
		}
		rows = append(rows, row)
	}
	return rows
}

func strPtrOrNilAny(v *string) any {
	if v == nil {
		return nil
	}
	return *v
}

func int64PtrOrNilAny(v *int64) any {
	if v == nil {
		return nil
	}
	return *v
}

// CollectBenchmarkCreator collects a tracked creator's public profile + works
// via page-API/CDP collectors and persists them (upstream BenchmarkService.syncViaCdp).
func (s *Service) CollectBenchmarkCreator(ctx context.Context, creatorID string) (synced, inserted int, source string, err error) {
	var platform string
	var uid, profileURLNS sql.NullString
	err = s.Store.DB.QueryRow(
		`SELECT platform, uid, profile_url FROM tracked_creators WHERE id = ? AND `+store.CreatorCanCollect, creatorID).
		Scan(&platform, &uid, &profileURLNS)
	profileURL := ""
	if profileURLNS.Valid {
		profileURL = profileURLNS.String
	}
	if err != nil {
		return 0, 0, "", fmt.Errorf("博主不存在")
	}
	if strings.TrimSpace(profileURL) == "" {
		return 0, 0, "", fmt.Errorf("该对标号缺少主页链接，无法采集。")
	}
	var uidPtr *string
	if uid.Valid && strings.TrimSpace(uid.String) != "" {
		uidPtr = &uid.String
	}
	expanded := expandBenchmarkShortLink(ctx, profileURL)
	if !regexp.MustCompile(`youtube\.com|youtu\.be|douyin\.com|xiaohongshu\.com|xhslink\.com|bilibili\.com|b23\.tv`).MatchString(expanded) && platform != "bilibili" && platform != "douyin" && platform != "xiaohongshu" && platform != "youtube" {
		return 0, 0, "", fmt.Errorf("平台「%s」暂不支持公开主页采集；请使用 CSV 导入或手动补录。", platform)
	}

	key := lockKey(s.Store.WorkspaceRoot, "benchmark", creatorID)
	if !s.tryLock(key) {
		return 0, 0, "", fmt.Errorf("该账号正在采集，请稍后再试")
	}
	defer s.unlock(key)

	var result benchmarkCollectResult
	switch platform {
	case "bilibili":
		driver := s.driverFor("benchmark", creatorID)
		ex := newExecutor(driver)
		result, err = collectBilibiliBenchmark(ctx, ex, uidPtr, expanded, benchmarkMaxItems)
	case "douyin":
		result, err = collectDouyinBenchmark(ctx, s.driverFor("benchmark", creatorID), expanded, benchmarkMaxItems)
	case "xiaohongshu", "xhs":
		result, err = collectXhsBenchmark(ctx, s.driverFor("benchmark", creatorID), expanded, benchmarkMaxItems)
	case "youtube":
		result, err = collectYoutubeBenchmark(ctx, s.driverFor("benchmark", creatorID), uidPtr, expanded, benchmarkMaxItems)
	default:
		return 0, 0, "", fmt.Errorf("平台「%s」暂不支持公开主页采集；请使用 CSV 导入或手动补录。", platform)
	}
	if err != nil {
		return 0, 0, "", err
	}
	if len(result.Works) == 0 && result.Profile.Name == "" {
		return 0, 0, "", fmt.Errorf("没有采集到该博主的公开信息（页面可能未登录或结构变化），本次未保存。")
	}
	rows := collectedWorksToRows(result.Works)
	count, ins, _, err := s.Analytics.ImportCollectedCreatorWorks(creatorID, rows, result.Profile.Followers, time.Now())
	if err != nil {
		return 0, 0, "", err
	}
	now := store.NowISO()
	bio := result.Profile.Bio
	if _, err := s.Store.DB.Exec(
		`UPDATE tracked_creators SET
		   name = CASE WHEN ? <> '' THEN ? ELSE name END,
		   uid = COALESCE(?, uid),
		   profile_url = ?,
		   avatar_url = COALESCE(?, avatar_url),
		   bio = CASE WHEN ? <> '' THEN ? ELSE bio END,
		   ip_location = COALESCE(?, ip_location),
		   followers = COALESCE(?, followers),
		   total_likes = COALESCE(?, total_likes),
		   total_works = COALESCE(?, total_works),
		   last_synced_at = ?, updated_at = ?
		 WHERE id = ?`,
		result.Profile.Name, result.Profile.Name,
		ptrStringVal(result.Profile.UID),
		result.Profile.ProfileURL,
		ptrStringVal(result.Profile.AvatarURL),
		bio, bio,
		ptrStringVal(result.Profile.IPLocation),
		ptrInt64Val(result.Profile.Followers),
		ptrInt64Val(result.Profile.TotalLikes),
		ptrInt64Val(result.Profile.TotalWorks),
		now, now, creatorID); err != nil {
		return 0, 0, "", err
	}
	return count, ins, result.Source, nil
}

func ptrStringVal(v *string) any {
	if v == nil {
		return nil
	}
	return *v
}

func ptrInt64Val(v *int64) any {
	if v == nil {
		return nil
	}
	return *v
}
