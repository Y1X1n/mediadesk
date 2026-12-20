package collectors

import (
	"encoding/json"
	"fmt"
	"regexp"
	"strconv"
	"strings"
	"time"

	"mediadesk-go/internal/numparse"
)

func parseCompactNumber(input any) *int64 {
	return numparse.Compact(input)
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
	return numparse.LabelNumber(text, label)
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
