package ai

import (
	"encoding/json"
	"html"
	"net/url"
	"regexp"
	"strconv"
	"strings"
)

type publicDouyinInfo struct {
	title, description, author, caption string
	duration                            *int64
	metrics                             map[string]any
}

func (info publicDouyinInfo) hasMetadata() bool {
	return info.title != "" || info.description != "" || info.author != "" || info.duration != nil || len(info.metrics) > 0
}

func douyinResult(link, id, hint, pageStatus, reason string, info publicDouyinInfo, captions bool) map[string]any {
	stage := "unresolved"
	if id != "" {
		stage = "located"
		link = "https://www.douyin.com/video/" + id
	}
	if info.hasMetadata() {
		stage = "metadata"
	}
	var transcript, source any
	if captions && info.caption != "" {
		stage = "subtitles"
		transcript, source = info.caption, "douyin_public"
	}
	hints := []string{}
	if reason != "" {
		hints = append(hints, reason)
	}
	if captions && transcript == nil && id != "" {
		hints = append(hints, "未读到公开字幕。作品简介和分享文案不会当作逐字稿。")
	}
	status := "partial"
	if stage == "subtitles" || (stage == "metadata" && !captions) {
		status = "ok"
	}
	metrics := map[string]any{"views": nil, "likes": nil, "collects": nil, "comments": nil, "shares": nil, "fans": nil}
	for k, v := range info.metrics {
		metrics[k] = v
	}
	return map[string]any{
		"platform": "douyin", "kind": "item", "sourceLayer": "douyin_public",
		"canonicalUrl": link, "itemId": strPtrOrNil(id), "title": info.title, "author": info.author,
		"authorId": nil, "authorAvatar": nil, "coverUrl": nil, "audioUrl": nil,
		"durationSec": info.duration, "metrics": metrics, "description": info.description,
		"transcript": transcript, "transcriptSource": source, "status": status, "missingHints": hints,
		"pageStatus": pageStatus, "resolution": stage, "shareTitle": strPtrOrNil(hint),
	}
}

var (
	dyScriptRe  = regexp.MustCompile("(?is)<script\\b([^>]*)>(.*?)</script\\s*>")
	dyMetaRe    = regexp.MustCompile("(?is)<meta\\b[^>]*>")
	dyAttrRe    = regexp.MustCompile("(?i)([a-z_:.-]+)\\s*=\\s*(?:\"([^\"]*)\"|'([^']*)'|([^\\s'\"<>]+))")
	dyGateRe    = regexp.MustCompile("(?i)(安全验证|访问验证|请完成验证|访问过于频繁|验证码验证|登录后查看|请先登录|抖音登录|captcha-container|verifycenter-)")
	dyGenericRe = regexp.MustCompile("(?i)^(抖音(短视频|网页版|官网|视频)?|douyin|抖音-抖音|首页|登录|视频已删除|页面不存在|该作品已删除|出错了)$|记录美好生活|抖音[，,]?是一个|抖音短视频[，,]|上抖音[，,]看")
)

func dyAttrs(tag string) map[string]string {
	attrs := map[string]string{}
	for _, a := range dyAttrRe.FindAllStringSubmatch(tag, 30) {
		attrs[strings.ToLower(a[1])] = strings.TrimSpace(html.UnescapeString(a[2] + a[3] + a[4]))
	}
	return attrs
}

func dyText(s string) string {
	s = strings.TrimSpace(s)
	s = strings.TrimSpace(strings.TrimSuffix(s, " - 抖音"))
	if dyGenericRe.MatchString(s) {
		return ""
	}
	return truncateRunes(s, 2000)
}

func dyField(m map[string]any, keys ...string) string {
	for _, k := range keys {
		if v, ok := m[k].(string); ok && strings.TrimSpace(v) != "" {
			return strings.TrimSpace(v)
		}
		if n, ok := m[k].(json.Number); ok {
			return n.String()
		}
	}
	return ""
}

// Read inline subtitle text only. Track URLs, video/audio and the page's
// scripts are never downloaded or executed.
func dySubtitleText(v any) string {
	var lines []string
	add := func(text string) {
		t := strings.TrimSpace(text)
		if t != "" && !strings.HasPrefix(t, "//") && !strings.Contains(t, "://") {
			lines = append(lines, t)
		}
	}
	switch x := v.(type) {
	case string:
		add(x)
	case []any:
		for _, line := range x {
			if m, ok := line.(map[string]any); ok {
				add(dyField(m, "text", "content", "utterance"))
			}
			if text, ok := line.(string); ok {
				add(text)
			}
		}
	}
	return strings.Join(lines, "\n")
}

func dyWorkInfo(item map[string]any) publicDouyinInfo {
	author, _ := item["author"].(map[string]any)
	video, _ := item["video"].(map[string]any)
	stats, _ := item["statistics"].(map[string]any)
	if stats == nil {
		stats, _ = item["stats"].(map[string]any)
	}
	info := publicDouyinInfo{
		title: dyText(dyField(item, "title", "desc", "name")), description: dyText(dyField(item, "desc", "description")),
		author: truncateRunes(dyField(author, "nickname", "name"), 120), metrics: map[string]any{},
	}
	if info.author == "" {
		info.author = truncateRunes(dyField(item, "authorName", "author"), 120)
	}
	for key, aliases := range map[string][]string{
		"views": {"play_count", "playCount"}, "likes": {"digg_count", "diggCount"},
		"comments": {"comment_count", "commentCount"}, "shares": {"share_count", "shareCount"},
		"collects": {"collect_count", "collectCount"},
	} {
		if n, err := strconv.ParseInt(dyField(stats, aliases...), 10, 64); err == nil && n >= 0 && n <= 9007199254740991 {
			info.metrics[key] = n
		}
	}
	if ms, err := strconv.ParseInt(dyField(video, "duration"), 10, 64); err == nil && ms > 0 && ms <= 86400000 {
		secs := (ms + 500) / 1000
		info.duration = &secs
	}
	for _, m := range []map[string]any{item, video} {
		for _, key := range []string{"transcript", "subtitleText", "subtitle_text", "captionsText", "subtitles", "captions"} {
			if text := dySubtitleText(m[key]); text != "" {
				info.caption = text
				return info
			}
		}
	}
	return info
}

// A page may also embed recommendations. Only trust an object whose exact
// decimal ID (never a float) matches the public work URL.
func dyFindWork(value any, id string, depth int, budget *int) map[string]any {
	if depth > 14 || *budget <= 0 {
		return nil
	}
	*budget--
	switch node := value.(type) {
	case map[string]any:
		key := dyField(node, "aweme_id", "awemeId", "itemId", "item_id")
		if key == "" && (node["video"] != nil || node["@type"] == "VideoObject") {
			key = dyField(node, "id")
		}
		if key == "" && node["@type"] == "VideoObject" {
			u, _ := url.Parse(dyField(node, "url", "@id"))
			_, key, _ = douyinTarget(u)
		}
		if key == id {
			return node
		}
		for _, child := range node {
			if found := dyFindWork(child, id, depth+1, budget); found != nil {
				return found
			}
		}
	case []any:
		for _, child := range node {
			if found := dyFindWork(child, id, depth+1, budget); found != nil {
				return found
			}
		}
	}
	return nil
}

func parsePublicDouyin(text, id string) (publicDouyinInfo, string, string) {
	var info publicDouyinInfo
	meta := map[string]string{}
	markup := dyScriptRe.ReplaceAllString(text, "")
	if dyGateRe.MatchString(markup) {
		return info, "restricted", "抖音要求登录或验证，已停止读取。"
	}
	for _, tag := range dyMetaRe.FindAllString(markup, 80) {
		attrs := dyAttrs(tag)
		k := attrs["property"]
		if k == "" {
			k = attrs["name"]
		}
		meta[strings.ToLower(k)] = attrs["content"]
	}
	if link := meta["og:url"]; link != "" {
		if u, err := url.Parse(link); err == nil {
			if _, other, err := douyinTarget(u); err == nil && other != "" && other != id {
				return info, "mismatch", "页面作品号与链接不一致，未采用页面内容。"
			}
		}
	}

	scripts := dyScriptRe.FindAllStringSubmatch(text, 64)
	if strings.HasPrefix(text, "{") {
		scripts = [][]string{{"", "", text}}
	}
	budget := 12000
	for _, m := range scripts {
		payload := strings.TrimSpace(m[2])
		if strings.EqualFold(dyAttrs(m[1])["id"], "RENDER_DATA") && strings.HasPrefix(payload, "%") {
			payload, _ = url.PathUnescape(payload)
		}
		if strings.HasPrefix(payload, "window._ROUTER_DATA") {
			_, payload, _ = strings.Cut(payload, "=")
			payload = strings.TrimSpace(payload)
		}
		if !strings.HasPrefix(payload, "{") && !strings.HasPrefix(payload, "[") {
			continue
		}
		var node any
		dec := json.NewDecoder(strings.NewReader(payload))
		dec.UseNumber()
		if dec.Decode(&node) != nil {
			continue
		}
		if envelope, ok := node.(map[string]any); ok && strings.HasPrefix(text, "{") {
			for _, key := range []string{"status_code", "err_no", "error_code"} {
				if _, exists := envelope[key]; exists && dyField(envelope, key) != "0" {
					return info, "unavailable", "抖音返回了业务错误，未采用响应中的作品内容。"
				}
			}
		}
		if item := dyFindWork(node, id, 0, &budget); item != nil {
			info = dyWorkInfo(item)
			break
		}
	}
	if info.title == "" {
		info.title = dyText(meta["og:title"])
	}
	if info.description == "" {
		info.description = dyText(meta["og:description"])
	}
	if !info.hasMetadata() && info.caption == "" {
		return info, "generic", "已定位作品，但公开页没有提供可核实的作品信息。"
	}
	return info, "public", ""
}
