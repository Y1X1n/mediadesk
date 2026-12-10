package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	stdhtml "html"
	"io"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"time"

	"mediadesk-go/internal/ai"
	"mediadesk-go/internal/collectors"
)

// ---------- CDP deep parse (upstream resolver/cdp-parse.ts + cdp-resolver.ts 的 Go 移植) ----------

type cdpItemRaw struct {
	PageURL        string            `json:"pageUrl"`
	Title          string            `json:"title"`
	Author         string            `json:"author"`
	AuthorAvatar   string            `json:"authorAvatar"`
	CoverURL       string            `json:"coverUrl"`
	Description    string            `json:"description"`
	PublishedText  string            `json:"publishedText"`
	MetricsText    string            `json:"metricsText"`
	DurationText   string            `json:"durationText"`
	TranscriptText string            `json:"transcriptText"`
	Comments       []string          `json:"comments"`
	Extra          map[string]string `json:"extra"`
}

var itemSelectors = map[string]map[string][]string{
	"douyin": {
		"title":       {"[data-e2e=\"video-desc\"]", "h1"},
		"author":      {"[data-e2e=\"video-author-name\"]", ".author-name"},
		"avatar":      {"[data-e2e=\"video-author-avatar\"] img", ".author-avatar img", "img"},
		"cover":       {"video[poster]", "meta[property=\"og:image\"]"},
		"description": {"[data-e2e=\"video-desc\"]", ".video-desc"},
		"published":   {"[data-e2e=\"video-publish-time\"]", ".publish-time"},
		"metrics":     {"[data-e2e=\"video-detail\"]", ".video-detail", "body"},
		"comments":    {"[data-e2e=\"comment-item\"]", ".comment-item"},
		"transcript":  {"[class*=\"subtitle\"]", "[data-e2e=\"video-subtitle\"]"},
	},
	"xiaohongshu": {
		"title":       {".title", ".note-title", "h1"},
		"author":      {".author-wrapper .name", ".author .name", ".user-name"},
		"avatar":      {".author-wrapper img", ".avatar img", "img"},
		"cover":       {"meta[property=\"og:image\"]", ".image-container img"},
		"description": {".note-content", ".desc", "#detail-desc"},
		"published":   {".date", ".publish-date", ".bottom-container .date"},
		"metrics":     {".engage-bar", ".interact-container", "body"},
		"comments":    {".comment-item", ".comment-inner", ".comment-list .item"},
		"transcript":  {".note-content", ".desc"},
	},
	"bilibili": {
		"title":       {"h1.video-title", ".video-title", "h1"},
		"author":      {".up-name", ".up-name__text", ".staff-name"},
		"avatar":      {".up-avatar img", ".bili-avatar img", "img"},
		"cover":       {"meta[property=\"og:image\"]", ".video-cover img"},
		"description": {".basic-desc-info", ".video-desc", ".desc-info"},
		"published":   {".video-info .pubdate", ".pubdate", ".video-pubdate"},
		"metrics":     {".video-info", ".video-data", ".number", "body"},
		"comments":    {".reply-item", ".sub-reply-item", ".comment-item"},
		"transcript":  {"[class*=\"subtitle\"]", ".bpx-player-subtitle-panel-text"},
	},
	"wechat": {
		"title":       {"#activity-name", "h1.rich_media_title", "h1"},
		"author":      {"#js_name", ".rich_media_meta_nickname", ".account-name"},
		"avatar":      {"#js_head_img", ".rich_media_meta_avatar img", "img"},
		"cover":       {"meta[property=\"og:image\"]", "#js_content img"},
		"description": {"#js_content", ".rich_media_content"},
		"published":   {"#publish_time", ".rich_media_meta_text"},
		"metrics":     {"#js_content", "body"},
		"comments":    {".comment-item", ".discuss_item"},
		"transcript":  {"#js_content", ".rich_media_content"},
	},
	"youtube": {
		"title":       {"h1 yt-formatted-string", "h1"},
		"author":      {"#owner #channel-name a", "#owner a", ".ytd-channel-name a"},
		"avatar":      {"#avatar img", "#owner img", "img"},
		"cover":       {"meta[property=\"og:image\"]", "video[poster]"},
		"description": {"#description", "#info-contents"},
		"published":   {"#info-strings", ".date"},
		"metrics":     {"#info-contents", "#top-row", "body"},
		"comments":    {"ytd-comment-thread-renderer #content-text", "#content-text"},
		"transcript":  {"ytd-transcript-segment-renderer", ".ytp-caption-segment"},
	},
	"web": {
		"title":       {"meta[property=\"og:title\"]", "h1", "title"},
		"author":      {"meta[name=\"author\"]", ".author", "[rel=\"author\"]"},
		"avatar":      {"img"},
		"cover":       {"meta[property=\"og:image\"]", "article img"},
		"description": {"article", "main", ".article-content", ".post-content", "body"},
		"published":   {"meta[property=\"article:published_time\"]", "time"},
		"metrics":     {"body"},
		"comments":    {},
		"transcript":  {"article", "main", ".article-content", ".post-content"},
	},
}

const itemScriptTemplate = `(() => {
  const cfg = __CFG__;
  const platform = __PLATFORM__;
  const textOf = (el) => (el && (el.innerText || el.textContent)) ? (el.innerText || el.textContent).trim() : '';
  const pickText = (selectors) => {
    for (const selector of selectors) {
      const el = document.querySelector(selector);
      if (el) { const text = textOf(el); if (text) return text; }
    }
    return '';
  };
  const pickAttr = (selectors, attr) => {
    for (const selector of selectors) {
      const el = document.querySelector(selector);
      if (el) {
        const value = attr === 'src' ? (el.currentSrc || el.src) : el.getAttribute(attr);
        if (value) return String(value).trim();
      }
    }
    return '';
  };
  const comments = [];
  const seen = new Set();
  for (const selector of cfg.comments) {
    for (const el of Array.from(document.querySelectorAll(selector))) {
      const text = textOf(el).split('\n').map((line) => line.trim()).filter(Boolean)[0] || '';
      if (text && !seen.has(text)) { seen.add(text); comments.push(text); }
      if (comments.length >= 30) break;
    }
    if (comments.length >= 30) break;
  }
  let title = pickText(cfg.title) || document.title;
  let author = pickText(cfg.author);
  let avatar = pickAttr(cfg.avatar, 'src');
  let cover = pickAttr(cfg.cover, 'content') || pickAttr(cfg.cover, 'poster') || pickAttr(cfg.cover, 'src');
  let description = pickText(cfg.description);
  let publishedText = pickText(cfg.published);
  let metricsText = pickText(cfg.metrics) || textOf(document.body).slice(0, 5000);
  let transcriptText = pickText(cfg.transcript);
  let durationText = pickText(['.duration', '[class*="duration"]', 'meta[property="og:video:duration"]']);
  const extra = {};
  try {
    if (platform === 'douyin') {
      const desc = document.querySelector('[data-e2e="video-desc"]');
      if (desc) title = textOf(desc) || title;
      const digg = document.querySelector('[data-e2e="video-player-digg"]');
      const comment = document.querySelector('[data-e2e="feed-comment-icon"]');
      const collect = document.querySelector('[data-e2e="video-player-collect"]');
      const share = document.querySelector('[data-e2e="video-player-share"]');
      const parts = [];
      if (digg) parts.push('点赞 ' + textOf(digg));
      if (comment) parts.push('评论 ' + textOf(comment));
      if (collect) parts.push('收藏 ' + textOf(collect));
      if (share) parts.push('分享 ' + textOf(share));
      if (parts.length > 0) metricsText = parts.join(' ');
      const renderScript = document.querySelector('script#RENDER_DATA');
      if (renderScript) {
        try {
          const data = JSON.parse(decodeURIComponent(renderScript.textContent || '{}'));
          const aweme = data && data.aweme && data.aweme.detail ? data.aweme.detail : null;
          if (aweme) {
            if (!title && aweme.desc) title = String(aweme.desc);
            if (!author && aweme.author && aweme.author.nickname) author = String(aweme.author.nickname);
            if (!avatar && aweme.author && aweme.author.avatar_thumb && aweme.author.avatar_thumb.url_list && aweme.author.avatar_thumb.url_list[0]) avatar = aweme.author.avatar_thumb.url_list[0];
            const stat = aweme.statistics || {};
            const statParts = [];
            if (stat.digg_count !== undefined) statParts.push('点赞 ' + stat.digg_count);
            if (stat.comment_count !== undefined) statParts.push('评论 ' + stat.comment_count);
            if (stat.collect_count !== undefined) statParts.push('收藏 ' + stat.collect_count);
            if (stat.share_count !== undefined) statParts.push('分享 ' + stat.share_count);
            if (stat.play_count !== undefined) statParts.push('播放 ' + stat.play_count);
            if (statParts.length > 0) metricsText = statParts.join(' ');
          }
        } catch (e) { }
      }
    } else if (platform === 'xiaohongshu') {
      const state = window.__INITIAL_STATE__;
      const noteMap = state && state.note && state.note.noteDetailMap ? state.note.noteDetailMap : null;
      if (noteMap) {
        const keys = Object.keys(noteMap);
        const first = keys.length > 0 ? noteMap[keys[0]] : null;
        const note = first && first.note ? first.note : null;
        if (note) {
          if (note.title) title = String(note.title);
          if (note.desc) description = String(note.desc);
          if (note.user && note.user.nickname) author = String(note.user.nickname);
          if (note.user && note.user.avatar) avatar = String(note.user.avatar);
          const inter = note.interactInfo || {};
          const parts = [];
          if (inter.likedCount !== undefined) parts.push('点赞 ' + inter.likedCount);
          if (inter.collectedCount !== undefined) parts.push('收藏 ' + inter.collectedCount);
          if (inter.commentCount !== undefined) parts.push('评论 ' + inter.commentCount);
          if (inter.shareCount !== undefined) parts.push('分享 ' + inter.shareCount);
          if (parts.length > 0) metricsText = parts.join(' ');
          if (note.imageList && note.imageList[0] && note.imageList[0].urlDefault) cover = String(note.imageList[0].urlDefault);
          if (note.time) publishedText = new Date(Number(note.time)).toISOString().slice(0, 10);
          if (note.desc) transcriptText = String(note.desc);
        }
      }
    } else if (platform === 'youtube') {
      const player = window.ytInitialPlayerResponse;
      const initial = window.ytInitialData;
      if (player && player.videoDetails) {
        const details = player.videoDetails;
        if (details.title) title = String(details.title);
        if (details.author) author = String(details.author);
        if (details.lengthSeconds) durationText = String(details.lengthSeconds);
        if (details.shortDescription) description = String(details.shortDescription);
        if (player.captions && player.captions.playerCaptionsTracklistRenderer) {
          const tracks = player.captions.playerCaptionsTracklistRenderer.captionTracks || [];
          if (tracks.length > 0 && tracks[0].baseUrl) extra['captionUrl'] = String(tracks[0].baseUrl);
        }
      }
      if (initial) {
        const json = JSON.stringify(initial);
        const views = json.match(/"viewCount":\{"simpleText":"([^"]+)"/) || json.match(/"viewCount":"(\d+)"/);
        if (views && views[1]) extra['views'] = views[1];
        const likes = json.match(/"likeCount":"(\d+)"/);
        if (likes && likes[1]) extra['likes'] = likes[1];
      }
    }
  } catch (e) { }
  if (durationText && /^\d+$/.test(durationText)) {
    const total = Number(durationText);
    const mm = Math.floor(total / 60);
    const ss = total % 60;
    durationText = mm + ':' + String(ss).padStart(2, '0');
  }
  return {
    pageUrl: location.href,
    title,
    author,
    authorAvatar: avatar,
    coverUrl: cover,
    description,
    publishedText,
    metricsText,
    durationText,
    transcriptText,
    comments,
    extra,
  };
})()`

func buildItemScript(platform string) string {
	cfg, ok := itemSelectors[platform]
	if !ok {
		cfg = itemSelectors["web"]
		platform = "web"
	}
	cfgJSON, _ := json.Marshal(cfg)
	platformJSON, _ := json.Marshal(platform)
	script := strings.Replace(itemScriptTemplate, "__CFG__", string(cfgJSON), 1)
	script = strings.Replace(script, "__PLATFORM__", string(platformJSON), 1)
	return script
}

func compactMetricNumber(value, unit string) *int64 {
	numStr := strings.ReplaceAll(value, ",", "")
	n, err := strconv.ParseFloat(numStr, 64)
	if err != nil {
		return nil
	}
	multiplier := 1.0
	switch unit {
	case "亿":
		multiplier = 100_000_000
	case "万", "w", "W":
		multiplier = 10_000
	}
	v := int64(n*multiplier + 0.5)
	return &v
}

func labelNumberInText(text string, labels []string) *int64 {
	for _, label := range labels {
		before := regexp.MustCompile(regexp.QuoteMeta(label) + `[:：]?\s*([\d.,]+)\s*([万亿wW]?)`).FindStringSubmatch(text)
		if before != nil {
			if v := compactMetricNumber(before[1], before[2]); v != nil {
				return v
			}
		}
		after := regexp.MustCompile(`([\d.,]+)\s*([万亿wW]?)\s*` + regexp.QuoteMeta(label)).FindStringSubmatch(text)
		if after != nil {
			if v := compactMetricNumber(after[1], after[2]); v != nil {
				return v
			}
		}
	}
	return nil
}

func metricPtrOrExtra(text string, labels []string, extraVal string) any {
	if v := labelNumberInText(text, labels); v != nil {
		return *v
	}
	if extraVal != "" {
		if v := compactMetricNumber(extraVal, ""); v != nil {
			return *v
		}
		// views extra 可能是 "1,234 views" 这类展示串，取首个数字
		m := regexp.MustCompile(`([\d.,]+)`).FindStringSubmatch(extraVal)
		if m != nil {
			if v := compactMetricNumber(m[1], ""); v != nil {
				return *v
			}
		}
	}
	return nil
}

var itemIDPatterns = map[string]*regexp.Regexp{
	"douyin":      regexp.MustCompile(`/video/(\d+)`),
	"xiaohongshu": regexp.MustCompile(`/(?:explore|discovery/item)/([^/?#]+)`),
	"bilibili":    regexp.MustCompile(`/video/(BV[0-9A-Za-z]+|av\d+)`),
	"youtube":     regexp.MustCompile(`[?&]v=([^&#]+)`),
}

func extractCDPItemID(platform, rawURL string) any {
	pattern, ok := itemIDPatterns[platform]
	if !ok {
		return nil
	}
	m := pattern.FindStringSubmatch(rawURL)
	if m == nil {
		return nil
	}
	return m[1]
}

func parseCDPDuration(text string) any {
	text = strings.TrimSpace(text)
	if text == "" {
		return nil
	}
	m := regexp.MustCompile(`^(\d{1,2}):(\d{2})(?::(\d{2}))?$`).FindStringSubmatch(text)
	if m == nil {
		return nil
	}
	first, _ := strconv.Atoi(m[1])
	second, _ := strconv.Atoi(m[2])
	if m[3] == "" {
		return first*60 + second
	}
	third, _ := strconv.Atoi(m[3])
	return first*3600 + second*60 + third
}

func parseCDPPublished(text string) any {
	trimmed := strings.TrimSpace(text)
	if trimmed == "" {
		return nil
	}
	m := regexp.MustCompile(`(\d{4})[-/年](\d{1,2})[-/月](\d{1,2})`).FindStringSubmatch(trimmed)
	if m != nil {
		year, _ := strconv.Atoi(m[1])
		month, _ := strconv.Atoi(m[2])
		day, _ := strconv.Atoi(m[3])
		return time.Date(year, time.Month(month), day, 0, 0, 0, 0, time.UTC).Format("2006-01-02T15:04:05.000Z")
	}
	return nil
}

func normalizeCDPItem(raw cdpItemRaw, platform, fallbackURL, hintTitle string) map[string]any {
	canonical := raw.PageURL
	if canonical == "" {
		canonical = fallbackURL
	}
	extra := raw.Extra
	if extra == nil {
		extra = map[string]string{}
	}
	metrics := map[string]any{
		"views":    metricPtrOrExtra(raw.MetricsText, []string{"播放", "观看", "播放量", "views"}, extra["views"]),
		"likes":    metricPtrOrExtra(raw.MetricsText, []string{"点赞", "赞", "likes"}, extra["likes"]),
		"collects": metricPtrOrExtra(raw.MetricsText, []string{"收藏", "collects"}, ""),
		"comments": metricPtrOrExtra(raw.MetricsText, []string{"评论", "comments"}, ""),
		"shares":   metricPtrOrExtra(raw.MetricsText, []string{"分享", "转发", "shares"}, ""),
		"fans":     metricPtrOrExtra(raw.MetricsText, []string{"粉丝", "fans"}, ""),
	}
	transcriptRaw := strings.TrimSpace(raw.TranscriptText)
	threshold := 40
	if platform == "wechat" || platform == "xiaohongshu" {
		threshold = 20
	}
	var transcript any
	var transcriptSource any
	if len([]rune(transcriptRaw)) > threshold {
		transcript = transcriptRaw
		if platform == "wechat" || platform == "xiaohongshu" {
			transcriptSource = "article_body"
		} else {
			transcriptSource = "official_subtitle"
		}
	}
	missingHints := []string{}
	if metrics["views"] == nil {
		missingHints = append(missingHints, "未读取到播放量")
	}
	if metrics["likes"] == nil {
		missingHints = append(missingHints, "未读取到点赞数")
	}
	if strings.TrimSpace(raw.Author) == "" {
		missingHints = append(missingHints, "未读取到作者")
	}
	title := strings.TrimSpace(raw.Title)
	if title == "" {
		title = hintTitle
	}
	if title == "" {
		title = "未能解析的作品"
	}
	status := "partial"
	if raw.Title != "" && (raw.Author != "" || metrics["likes"] != nil) {
		// 上游用原始 title 非空判定（未含 hintTitle 回退）；此处与之保持一致的近似：
		if strings.TrimSpace(raw.Title) != "" {
			status = "ok"
		}
	}
	var cover any
	if strings.TrimSpace(raw.CoverURL) != "" {
		cover = raw.CoverURL
	}
	var avatar any
	if strings.TrimSpace(raw.AuthorAvatar) != "" {
		avatar = raw.AuthorAvatar
	}
	item := map[string]any{
		"platform": platform, "kind": "item", "canonicalUrl": canonical,
		"itemId": extractCDPItemID(platform, canonical), "title": title,
		"author": strings.TrimSpace(raw.Author), "authorId": nil, "authorAvatar": avatar,
		"coverUrl": cover, "durationSec": parseCDPDuration(raw.DurationText),
		"metrics":     metrics,
		"description": strings.TrimSpace(raw.Description),
		"publishedAt": parseCDPPublished(raw.PublishedText),
		"transcript":  transcript, "transcriptSource": transcriptSource, "audioUrl": nil,
		"status": status, "missingHints": missingHints, "sourceLayer": "chromium",
	}
	if len(raw.Comments) > 0 {
		comments := raw.Comments
		if len(comments) > 30 {
			comments = comments[:30]
		}
		item["comments"] = comments
	}
	return item
}

// resolveViaCDP opens the share URL in the dedicated research Chrome, runs
// the deep-parse script, and returns the normalized item plus caption URL.
func (s *Server) resolveViaCDP(ctx context.Context, targetURL, platform, hintTitle string) (map[string]any, string, error) {
	if err := ai.ValidatePublicURL(targetURL); err != nil && platform != "xiaohongshu" {
		// 小红书短链等可能先 302 到登录域，Validate 只查原始 URL 的 host；
		// 原始 host 合法时继续，CDP 内跳转由页面自身决定。
		return nil, "", err
	}
	driver := s.researchDriver()
	defer closeResearchDriver(ctx, driver)
	if err := driver.OpenTarget(ctx, targetURL); err != nil {
		return nil, "", err
	}
	if err := collectors.CheckHumanGate(ctx, driver); err != nil {
		return nil, "", err
	}
	deadline := time.Now().Add(10 * time.Second)
	for time.Now().Before(deadline) {
		value, err := driver.EvaluateValue(ctx, `(() => { const t = document.body ? document.body.innerText.trim() : ''; return document.title.length > 0 || t.length > 200; })()`)
		if err == nil && value == true {
			break
		}
		driver.Sleep(500)
	}
	rawValue, err := driver.EvaluateValue(ctx, buildItemScript(platform))
	if err != nil {
		return nil, "", err
	}
	data, _ := json.Marshal(rawValue)
	var raw cdpItemRaw
	if err := json.Unmarshal(data, &raw); err != nil {
		return nil, "", err
	}
	finalPlatform := platform
	finalURL := raw.PageURL
	if finalURL == "" {
		finalURL = targetURL
	}
	if fromHost := platformOfResearchURL(finalURL); fromHost != "web" {
		if _, known := itemSelectors[fromHost]; known {
			finalPlatform = fromHost
		}
	}
	item := normalizeCDPItem(raw, finalPlatform, finalURL, hintTitle)
	captionURL := ""
	if raw.Extra != nil {
		captionURL = raw.Extra["captionUrl"]
	}
	return item, captionURL, nil
}

func fetchCaptionTranscript(ctx context.Context, captionURL string) (string, error) {
	if err := ai.ValidatePublicURL(captionURL); err != nil {
		return "", err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, captionURL, nil)
	if err != nil {
		return "", err
	}
	req.Header.Set("User-Agent", researchUserAgent)
	resp, err := ai.SafeHTTPClientForPublicURL(20 * time.Second).Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	data, err := io.ReadAll(io.LimitReader(resp.Body, 5<<20))
	if err != nil {
		return "", err
	}
	text := regexp.MustCompile(`(?s)<[^>]+>`).ReplaceAllString(string(data), " ")
	text = stdhtml.UnescapeString(text)
	text = regexp.MustCompile(`\s+`).ReplaceAllString(text, " ")
	return strings.TrimSpace(text), nil
}

var errResolverGate = errors.New("needs_human_action")

// handleResolverResolveFacade wraps the existing official/OG resolver with
// the CDP deep-parse layer (upstream CdpResolverService.resolve semantics):
// bilibili/youtube try official first; others try CDP first; CDP failure
// falls back to the base resolver with a missing hint; human gate aborts.
func (s *Server) handleResolverResolveWithCDP(w http.ResponseWriter, args []json.RawMessage) {
	if !s.aiOrErr(w) {
		return
	}
	obj := argObject(args, 0)
	rawInput := firstArgString(args, obj, "rawInput")
	extractTranscript := obj["extractTranscript"] == true
	if len(args) > 1 {
		var b bool
		if json.Unmarshal(args[1], &b) == nil {
			extractTranscript = b
		}
	}
	ctx, cancel := context.WithTimeout(context.Background(), 180*time.Second)
	defer cancel()

	parsed := ai.ParseShare(rawInput)
	targetURL, _ := parsed["url"].(string)
	if targetURL == "" {
		result, err := s.AI.ResolveShare(ctx, rawInput, extractTranscript)
		if err != nil {
			s.writeErr(w, "ERR_PROVIDER_REQUEST", err.Error())
			return
		}
		writeOK(w, result)
		return
	}
	platform, _ := parsed["platform"].(string)
	if fromHost := platformOfResearchURL(targetURL); fromHost != "web" {
		platform = fromHost
	}
	hintTitle, _ := parsed["hintTitle"].(string)

	enrich := func(item map[string]any, captionURL string) {
		if !extractTranscript || captionURL == "" || item["transcript"] != nil {
			return
		}
		if text, err := fetchCaptionTranscript(ctx, captionURL); err == nil && strings.TrimSpace(text) != "" {
			item["transcript"] = text
			item["transcriptSource"] = "official_subtitle"
			if hints, ok := item["missingHints"].([]string); ok {
				filtered := []string{}
				for _, hint := range hints {
					if !strings.Contains(hint, "转写") && !strings.Contains(hint, "字幕") {
						filtered = append(filtered, hint)
					}
				}
				item["missingHints"] = filtered
			}
		}
	}

	if platform == "bilibili" || platform == "youtube" {
		official, err := s.AI.ResolveShare(ctx, rawInput, extractTranscript)
		if err == nil && official != nil {
			metrics, _ := official["metrics"].(map[string]any)
			author, _ := official["author"].(string)
			if (metrics != nil && metrics["likes"] != nil) || strings.TrimSpace(author) != "" {
				writeOK(w, official)
				return
			}
		}
	}

	item, captionURL, err := s.resolveViaCDP(ctx, targetURL, platform, hintTitle)
	if err != nil {
		var gateErr *collectors.HumanGateError
		if errors.As(err, &gateErr) {
			s.writeErr(w, "ERR_NEEDS_HUMAN_ACTION", gateErr.Reason+"。请在专用 Chrome 窗口完成登录或验证后重试。")
			return
		}
		fallback, ferr := s.AI.ResolveShare(ctx, rawInput, extractTranscript)
		if ferr != nil {
			s.writeErr(w, "ERR_PROVIDER_REQUEST", ferr.Error())
			return
		}
		hints := []string{fmt.Sprintf("专用 Chromium 真实渲染失败：%s", err.Error())}
		if existing, ok := fallback["missingHints"].([]string); ok {
			hints = append(hints, existing...)
		}
		fallback["missingHints"] = hints
		writeOK(w, fallback)
		return
	}
	enrich(item, captionURL)
	writeOK(w, item)
}
