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

var compactMultipliers = map[string]int64{
	"万": 10_000, "w": 10_000, "W": 10_000, "亿": 100_000_000, "千": 1_000, "k": 1_000, "K": 1_000,
}

// parseCompactNumber 把「1.2万」「3.4w」「10万+」「1,234」稳定解析为整数；无法解析返回 nil。
func parseCompactNumber(input any) *int64 {
	switch v := input.(type) {
	case float64:
		n := int64(v + 0.5)
		if v < 0 {
			n = int64(v - 0.5)
		}
		return &n
	case int64:
		return &v
	case int:
		n := int64(v)
		return &n
	case string:
		text := strings.TrimSpace(v)
		text = strings.ReplaceAll(text, ",", "")
		text = regexp.MustCompile(`\s+`).ReplaceAllString(text, "")
		if text == "" || regexp.MustCompile(`^[—\-–]+$`).MatchString(text) {
			return nil
		}
		m := regexp.MustCompile(`([\d.]+)\s*([万亿wW千kK]?)`).FindStringSubmatch(text)
		if m == nil {
			return nil
		}
		value, err := strconv.ParseFloat(m[1], 64)
		if err != nil {
			return nil
		}
		multiplier := compactMultipliers[m[2]]
		if multiplier == 0 {
			multiplier = 1
		}
		n := int64(value*float64(multiplier) + 0.5)
		return &n
	}
	return nil
}

func parseBenchmarkRelativeDate(text string, now time.Time) *string {
	text = strings.TrimSpace(text)
	if text == "" {
		return nil
	}
	iso := func(t time.Time) *string {
		s := t.UTC().Format("2006-01-02T15:04:05.000Z")
		return &s
	}
	if strings.Contains(text, "刚刚") {
		return iso(now)
	}
	if m := regexp.MustCompile(`(?i)(\d+)\s*(seconds?|minutes?|hours?|days?|weeks?|months?|years?)\s*ago`).FindStringSubmatch(text); m != nil {
		amount, _ := strconv.Atoi(m[1])
		var delta time.Duration
		switch strings.ToLower(m[2]) {
		case "second", "seconds":
			delta = time.Duration(amount) * time.Second
		case "minute", "minutes":
			delta = time.Duration(amount) * time.Minute
		case "hour", "hours":
			delta = time.Duration(amount) * time.Hour
		case "day", "days":
			delta = time.Duration(amount) * 24 * time.Hour
		case "week", "weeks":
			delta = time.Duration(amount) * 7 * 24 * time.Hour
		case "month", "months":
			delta = time.Duration(amount) * 30 * 24 * time.Hour
		default:
			delta = time.Duration(amount) * 365 * 24 * time.Hour
		}
		return iso(now.Add(-delta))
	}
	if m := regexp.MustCompile(`(\d+)\s*(分钟|小时|天|周|个月)前`).FindStringSubmatch(text); m != nil {
		amount, _ := strconv.Atoi(m[1])
		var delta time.Duration
		switch m[2] {
		case "分钟":
			delta = time.Duration(amount) * time.Minute
		case "小时":
			delta = time.Duration(amount) * time.Hour
		case "天":
			delta = time.Duration(amount) * 24 * time.Hour
		case "周":
			delta = time.Duration(amount) * 7 * 24 * time.Hour
		default:
			delta = time.Duration(amount) * 30 * 24 * time.Hour
		}
		return iso(now.Add(-delta))
	}
	if strings.HasPrefix(text, "昨天") {
		return iso(now.Add(-24 * time.Hour))
	}
	if strings.HasPrefix(text, "前天") {
		return iso(now.Add(-48 * time.Hour))
	}
	if m := regexp.MustCompile(`(\d{4})[-/年](\d{1,2})[-/月](\d{1,2})`).FindStringSubmatch(text); m != nil {
		year, _ := strconv.Atoi(m[1])
		month, _ := strconv.Atoi(m[2])
		day, _ := strconv.Atoi(m[3])
		return iso(time.Date(year, time.Month(month), day, 0, 0, 0, 0, time.UTC))
	}
	if m := regexp.MustCompile(`(\d{1,2})月(\d{1,2})日`).FindStringSubmatch(text); m != nil {
		month, _ := strconv.Atoi(m[1])
		day, _ := strconv.Atoi(m[2])
		utcNow := now.UTC()
		return iso(time.Date(utcNow.Year(), time.Month(month), day, 0, 0, 0, 0, time.UTC))
	}
	return nil
}

func parseBenchmarkDurationLabel(text string) *int64 {
	text = strings.TrimSpace(text)
	if m := regexp.MustCompile(`^(\d{1,2}):(\d{2})(?::(\d{2}))?$`).FindStringSubmatch(text); m != nil {
		first, _ := strconv.Atoi(m[1])
		second, _ := strconv.Atoi(m[2])
		if m[3] == "" {
			v := int64(first*60 + second)
			return &v
		}
		third, _ := strconv.Atoi(m[3])
		v := int64(first*3600 + second*60 + third)
		return &v
	}
	if m := regexp.MustCompile(`(\d+)\s*分(?:钟)?\s*(?:(\d+)\s*秒)?`).FindStringSubmatch(text); m != nil {
		minutes, _ := strconv.Atoi(m[1])
		seconds := 0
		if m[2] != "" {
			seconds, _ = strconv.Atoi(m[2])
		}
		v := int64(minutes*60 + seconds)
		return &v
	}
	return nil
}

func benchmarkLabelNumber(text, label string) *int64 {
	before := regexp.MustCompile(regexp.QuoteMeta(label) + `[:：]?\s*([\d.,]+\s*[万亿wW千kK]?)`).FindStringSubmatch(text)
	if before != nil {
		return parseCompactNumber(before[1])
	}
	after := regexp.MustCompile(`([\d.,]+\s*[万亿wW千kK]?)\s*` + regexp.QuoteMeta(label)).FindStringSubmatch(text)
	if after == nil {
		return nil
	}
	return parseCompactNumber(after[1])
}

func benchmarkUIDFromURL(rawURL, pattern string) *string {
	m := regexp.MustCompile(pattern).FindStringSubmatch(rawURL)
	if m == nil {
		return nil
	}
	return &m[1]
}

func benchmarkIPLocation(statsText string) *string {
	m := regexp.MustCompile(`IP属地[:：]\s*([^\s]+)`).FindStringSubmatch(statsText)
	if m == nil {
		return nil
	}
	return &m[1]
}

func anyRecord(v any) map[string]any {
	if m, ok := v.(map[string]any); ok {
		return m
	}
	return map[string]any{}
}

func anyText(v any) string {
	if s, ok := v.(string); ok {
		return s
	}
	return ""
}

func anyStringPtr(v any) *string {
	if s, ok := v.(string); ok && s != "" {
		return &s
	}
	return nil
}

// ---------- raw page shapes (from extractors benchmark*Raw) ----------

type douyinRawWork struct {
	URL           string  `json:"url"`
	Title         string  `json:"title"`
	LikesText     string  `json:"likesText"`
	CoverURL      *string `json:"coverUrl"`
	PublishedText string  `json:"publishedText"`
}
type douyinRawProfile struct {
	PageURL         string          `json:"pageUrl"`
	Nickname        string          `json:"nickname"`
	Bio             string          `json:"bio"`
	AvatarURL       *string         `json:"avatarUrl"`
	StatsText       string          `json:"statsText"`
	RenderFollowers any             `json:"renderFollowers"`
	RenderLikes     any             `json:"renderLikes"`
	Works           []douyinRawWork `json:"works"`
}

func parseDouyinRaw(raw douyinRawProfile, now time.Time) (CollectedProfile, []CollectedWork) {
	uid := benchmarkUIDFromURL(raw.PageURL, `/user/([^/?#]+)`)
	followers := parseCompactNumber(raw.RenderFollowers)
	if followers == nil {
		followers = benchmarkLabelNumber(raw.StatsText, "粉丝")
	}
	totalLikes := parseCompactNumber(raw.RenderLikes)
	if totalLikes == nil {
		totalLikes = benchmarkLabelNumber(raw.StatsText, "获赞")
	}
	works := []CollectedWork{}
	for _, work := range raw.Works {
		if len(works) >= 30 {
			break
		}
		urlVal := work.URL
		works = append(works, CollectedWork{
			PlatformItemID: benchmarkUIDFromURL(work.URL, `/video/(\d+)`),
			Title:          strings.TrimSpace(work.Title),
			URL:            &urlVal,
			CoverURL:       work.CoverURL,
			PublishedAt:    parseBenchmarkRelativeDate(work.PublishedText, now),
			Likes:          parseCompactNumber(work.LikesText),
		})
	}
	return CollectedProfile{
		Platform: "douyin", UID: uid, Name: strings.TrimSpace(raw.Nickname),
		ProfileURL: raw.PageURL, AvatarURL: raw.AvatarURL, Bio: strings.TrimSpace(raw.Bio),
		IPLocation: benchmarkIPLocation(raw.StatsText), Followers: followers, TotalLikes: totalLikes,
	}, works
}

type xhsRawWork struct {
	URL           string  `json:"url"`
	Title         string  `json:"title"`
	LikesText     string  `json:"likesText"`
	CoverURL      *string `json:"coverUrl"`
	PublishedText string  `json:"publishedText"`
}
type xhsRawProfile struct {
	PageURL    string       `json:"pageUrl"`
	Nickname   string       `json:"nickname"`
	Bio        string       `json:"bio"`
	AvatarURL  *string      `json:"avatarUrl"`
	StatsText  string       `json:"statsText"`
	StateFans  any          `json:"stateFans"`
	StateLiked any          `json:"stateLiked"`
	Works      []xhsRawWork `json:"works"`
}

func parseXhsRaw(raw xhsRawProfile, now time.Time) (CollectedProfile, []CollectedWork) {
	uid := benchmarkUIDFromURL(raw.PageURL, `/user/profile/([^/?#]+)`)
	followers := parseCompactNumber(raw.StateFans)
	if followers == nil {
		followers = benchmarkLabelNumber(raw.StatsText, "粉丝")
	}
	totalLikes := parseCompactNumber(raw.StateLiked)
	if totalLikes == nil {
		totalLikes = benchmarkLabelNumber(raw.StatsText, "获赞与收藏")
	}
	if totalLikes == nil {
		totalLikes = benchmarkLabelNumber(raw.StatsText, "获赞")
	}
	works := []CollectedWork{}
	for _, work := range raw.Works {
		if len(works) >= 30 {
			break
		}
		id := benchmarkUIDFromURL(work.URL, `/explore/([^/?#]+)`)
		if id == nil {
			id = benchmarkUIDFromURL(work.URL, `/discovery/item/([^/?#]+)`)
		}
		urlVal := work.URL
		works = append(works, CollectedWork{
			PlatformItemID: id, Title: strings.TrimSpace(work.Title), URL: &urlVal,
			CoverURL: work.CoverURL, PublishedAt: parseBenchmarkRelativeDate(work.PublishedText, now),
			Likes: parseCompactNumber(work.LikesText),
		})
	}
	return CollectedProfile{
		Platform: "xiaohongshu", UID: uid, Name: strings.TrimSpace(raw.Nickname),
		ProfileURL: raw.PageURL, AvatarURL: raw.AvatarURL, Bio: strings.TrimSpace(raw.Bio),
		IPLocation: benchmarkIPLocation(raw.StatsText), Followers: followers, TotalLikes: totalLikes,
	}, works
}

type bilibiliSpaceRawWork struct {
	Bvid          string  `json:"bvid"`
	Title         string  `json:"title"`
	CoverURL      *string `json:"coverUrl"`
	PublishedText string  `json:"publishedText"`
	ViewsText     string  `json:"viewsText"`
	CommentsText  string  `json:"commentsText"`
	DurationText  string  `json:"durationText"`
}
type bilibiliSpaceRawProfile struct {
	PageURL   string                 `json:"pageUrl"`
	Nickname  string                 `json:"nickname"`
	Bio       string                 `json:"bio"`
	AvatarURL *string                `json:"avatarUrl"`
	StatsText string                 `json:"statsText"`
	Works     []bilibiliSpaceRawWork `json:"works"`
}

func parseBilibiliSpaceRaw(raw bilibiliSpaceRawProfile, now time.Time) (CollectedProfile, []CollectedWork) {
	uid := benchmarkUIDFromURL(raw.PageURL, `space\.bilibili\.com/(\d+)`)
	works := []CollectedWork{}
	for _, work := range raw.Works {
		if len(works) >= 30 {
			break
		}
		var idPtr, urlPtr *string
		if work.Bvid != "" {
			idPtr = &work.Bvid
			u := "https://www.bilibili.com/video/" + work.Bvid
			urlPtr = &u
		} else {
			u := raw.PageURL
			urlPtr = &u
		}
		works = append(works, CollectedWork{
			PlatformItemID: idPtr, Title: strings.TrimSpace(work.Title), URL: urlPtr,
			CoverURL: work.CoverURL, PublishedAt: parseBenchmarkRelativeDate(work.PublishedText, now),
			DurationSec: parseBenchmarkDurationLabel(work.DurationText),
			Views:       parseCompactNumber(work.ViewsText),
			Comments:    parseCompactNumber(work.CommentsText),
		})
	}
	return CollectedProfile{
		Platform: "bilibili", UID: uid, Name: strings.TrimSpace(raw.Nickname),
		ProfileURL: raw.PageURL, AvatarURL: raw.AvatarURL, Bio: strings.TrimSpace(raw.Bio),
		IPLocation: benchmarkIPLocation(raw.StatsText),
		Followers:  benchmarkLabelNumber(raw.StatsText, "粉丝"),
		TotalLikes: benchmarkLabelNumber(raw.StatsText, "获赞"),
	}, works
}

func parseBilibiliCardJSON(jsonRaw any) (CollectedProfile, error) {
	root := anyRecord(jsonRaw)
	data := anyRecord(root["data"])
	card := anyRecord(data["card"])
	name := anyText(card["name"])
	if strings.TrimSpace(name) == "" {
		return CollectedProfile{}, fmt.Errorf("B 站 card 接口未返回博主昵称。")
	}
	var uidStr *string
	var profileURL string
	switch mid := card["mid"].(type) {
	case float64:
		s := strconv.FormatInt(int64(mid), 10)
		uidStr = &s
		profileURL = "https://space.bilibili.com/" + s
	case string:
		if mid != "" {
			uidStr = &mid
			profileURL = "https://space.bilibili.com/" + mid
		}
	}
	if profileURL == "" {
		profileURL = "https://www.bilibili.com/"
	}
	totalLikes := parseCompactNumber(card["likes"])
	if totalLikes == nil {
		totalLikes = parseCompactNumber(data["likes"])
	}
	totalWorks := parseCompactNumber(data["archive_count"])
	if totalWorks == nil {
		totalWorks = parseCompactNumber(card["archive_count"])
	}
	return CollectedProfile{
		Platform: "bilibili", UID: uidStr, Name: strings.TrimSpace(name),
		ProfileURL: profileURL, AvatarURL: anyStringPtr(card["face"]),
		Bio: anyText(card["sign"]), Followers: parseCompactNumber(card["fans"]),
		TotalLikes: totalLikes, TotalWorks: totalWorks,
	}, nil
}

func parseBilibiliWorksJSON(jsonRaw any) []CollectedWork {
	root := anyRecord(jsonRaw)
	data := anyRecord(root["data"])
	list := anyRecord(data["list"])
	vlist, _ := list["vlist"].([]any)
	works := []CollectedWork{}
	for _, item := range vlist {
		if len(works) >= 30 {
			break
		}
		record := anyRecord(item)
		bvid := anyStringPtr(record["bvid"])
		title := anyText(record["title"])
		if title == "" {
			title = "未命名作品"
		}
		var urlPtr *string
		if bvid != nil {
			u := "https://www.bilibili.com/video/" + *bvid
			urlPtr = &u
		}
		var published *string
		if created, ok := record["created"].(float64); ok {
			s := time.Unix(int64(created), 0).UTC().Format("2006-01-02T15:04:05.000Z")
			published = &s
		}
		works = append(works, CollectedWork{
			PlatformItemID: bvid, Title: title, URL: urlPtr,
			CoverURL: anyStringPtr(record["pic"]), PublishedAt: published,
			DurationSec: parseBenchmarkDurationLabel(fmt.Sprint(record["length"])),
			Views:       parseCompactNumber(record["play"]),
			Comments:    parseCompactNumber(record["comment"]),
		})
	}
	return works
}

// ---------- YouTube ytInitialData ----------

func textRunsOf(v any) string {
	record := anyRecord(v)
	if s, ok := record["simpleText"].(string); ok {
		return strings.TrimSpace(s)
	}
	runs, _ := record["runs"].([]any)
	parts := []string{}
	for _, run := range runs {
		parts = append(parts, anyText(anyRecord(run)["text"]))
	}
	return strings.TrimSpace(strings.Join(parts, ""))
}

func deepFindRecord(v any, predicate func(map[string]any) bool, depth int) map[string]any {
	if depth > 12 || v == nil {
		return nil
	}
	switch node := v.(type) {
	case []any:
		for _, item := range node {
			if found := deepFindRecord(item, predicate, depth+1); found != nil {
				return found
			}
		}
	case map[string]any:
		if predicate(node) {
			return node
		}
		for _, child := range node {
			if found := deepFindRecord(child, predicate, depth+1); found != nil {
				return found
			}
		}
	}
	return nil
}

type youtubeInitialParsed struct {
	ChannelID   *string
	Name        string
	AvatarURL   *string
	Bio         string
	Subscribers *int64
	Works       []CollectedWork
}

// parseYoutubeInitialData 零 API Key：从频道页 ytInitialData 提取订阅数、简介、频道 ID 与近 30 条视频。
func parseYoutubeInitialData(initialDataJSON string, now time.Time) youtubeInitialParsed {
	var root map[string]any
	if err := json.Unmarshal([]byte(initialDataJSON), &root); err != nil {
		return youtubeInitialParsed{}
	}
	metadata := anyRecord(root["metadata"])
	renderer := anyRecord(metadata["channelMetadataRenderer"])
	name := textRunsOf(renderer["title"])
	if name == "" {
		name = anyText(renderer["title"])
	}
	bio := textRunsOf(renderer["description"])
	if bio == "" {
		bio = anyText(renderer["description"])
	}
	avatar := anyRecord(renderer["avatar"])
	thumbs, _ := avatar["thumbnails"].([]any)
	var avatarURL *string
	if len(thumbs) > 0 {
		avatarURL = anyStringPtr(anyRecord(thumbs[len(thumbs)-1])["url"])
	}
	channelURL := anyText(renderer["channelUrl"])
	var channelID *string
	if m := regexp.MustCompile(`channel/([A-Za-z0-9_-]+)`).FindStringSubmatch(channelURL); m != nil {
		channelID = &m[1]
	}
	foundSubscriber := deepFindRecord(root, func(record map[string]any) bool {
		content, ok := record["content"].(string)
		return ok && regexp.MustCompile(`subscribers|位订阅者`).MatchString(content)
	}, 0)
	subscriberText := textRunsOf(foundSubscriber)
	if subscriberText == "" && foundSubscriber != nil {
		subscriberText = anyText(foundSubscriber["content"])
	}
	var subscribers *int64
	if m := regexp.MustCompile(`(?i)([\d.,]+\s*[万KM]?)\s*(?:subscribers|位订阅者)`).FindStringSubmatch(subscriberText); m != nil {
		subscribers = parseCompactNumber(m[1])
	}
	works := []CollectedWork{}
	seen := map[string]bool{}
	var visit func(v any)
	visit = func(v any) {
		switch node := v.(type) {
		case []any:
			for _, item := range node {
				visit(item)
			}
		case map[string]any:
			if rendererRaw, ok := node["richItemRenderer"]; ok {
				content := anyRecord(anyRecord(rendererRaw)["content"])
				// 新版频道页：lockupViewModel（contentId + lockupMetadataViewModel.title.content）
				if lockup := anyRecord(content["lockupViewModel"]); len(lockup) > 0 {
					videoID := anyText(lockup["contentId"])
					meta := anyRecord(anyRecord(lockup["metadata"])["lockupMetadataViewModel"])
					title := anyText(anyRecord(meta["title"])["content"])
					if title == "" {
						title = textRunsOf(meta["title"])
					}
					if videoID != "" && title != "" && !seen[videoID] {
						seen[videoID] = true
						thumbSources, _ := anyRecord(anyRecord(anyRecord(lockup["contentImage"])["thumbnailViewModel"])["image"])["sources"].([]any)
						var cover *string
						if len(thumbSources) > 0 {
							cover = anyStringPtr(anyRecord(thumbSources[len(thumbSources)-1])["url"])
						}
						u := "https://www.youtube.com/watch?v=" + videoID
						vid := videoID
						works = append(works, CollectedWork{
							PlatformItemID: &vid, Title: title, URL: &u, CoverURL: cover,
						})
					}
				}
				video := anyRecord(content["videoRenderer"])
				videoID := anyText(video["videoId"])
				title := textRunsOf(video["title"])
				if videoID != "" && title != "" && !seen[videoID] {
					seen[videoID] = true
					thumbList, _ := anyRecord(video["thumbnail"])["thumbnails"].([]any)
					var cover *string
					if len(thumbList) > 0 {
						cover = anyStringPtr(anyRecord(thumbList[len(thumbList)-1])["url"])
					}
					var published *string
					if pt, ok := video["publishedTimeText"].(string); ok {
						published = parseBenchmarkRelativeDate(pt, now)
					}
					u := "https://www.youtube.com/watch?v=" + videoID
					vid := videoID
					works = append(works, CollectedWork{
						PlatformItemID: &vid, Title: title, URL: &u, CoverURL: cover,
						PublishedAt: published, Views: parseCompactNumber(textRunsOf(video["viewCountText"])),
					})
				}
			}
			for _, child := range node {
				visit(child)
			}
		}
	}
	visit(root)
	if len(works) > 30 {
		works = works[:30]
	}
	return youtubeInitialParsed{
		ChannelID: channelID, Name: name, AvatarURL: avatarURL, Bio: bio,
		Subscribers: subscribers, Works: works,
	}
}

// ---------- short link expansion + bilibili public APIs ----------

var benchmarkShortLinkHosts = map[string]bool{
	"v.douyin.com": true, "xhslink.com": true, "b23.tv": true, "youtu.be": true,
}

const benchmarkBrowserUA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36"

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

func collectDouyinBenchmark(ctx context.Context, driver *ChromeCdpDriver, profileURL string, maxItems int) (benchmarkCollectResult, error) {
	ex := newExecutor(driver)
	if err := driver.OpenTarget(ctx, profileURL); err != nil {
		return benchmarkCollectResult{}, err
	}
	ex.invalidate()
	if err := checkHumanGate(ctx, ex); err != nil {
		return benchmarkCollectResult{}, err
	}
	found := waitForSelectorCount(ctx, driver, `[data-e2e="user-post-item"], a[href*="/video/"]`, 15*time.Second)
	if err := gateAfterWait(ctx, ex); err != nil {
		return benchmarkCollectResult{}, err
	}
	if !found {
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
		`SELECT platform, uid, profile_url FROM tracked_creators WHERE id = ?`, creatorID).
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
