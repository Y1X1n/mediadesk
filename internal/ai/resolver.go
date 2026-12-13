package ai

import (
	"context"
	"crypto/tls"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"
)

var shareURLRe = regexp.MustCompile(`https?://[^\s"'<>\[\]{}]+`)

func detectPlatform(host string) string {
	host = strings.ToLower(host)
	switch {
	case strings.Contains(host, "douyin"):
		return "douyin"
	case strings.Contains(host, "xiaohongshu") || strings.Contains(host, "xhslink"):
		return "xiaohongshu"
	case strings.Contains(host, "bilibili") || strings.Contains(host, "b23.tv"):
		return "bilibili"
	case strings.Contains(host, "youtube") || strings.Contains(host, "youtu.be"):
		return "youtube"
	case strings.Contains(host, "github"):
		return "github"
	case strings.Contains(host, "weixin") || strings.Contains(host, "wechat"):
		return "wechat"
	default:
		return "web"
	}
}

var shortLinkHosts = map[string]bool{
	"v.douyin.com": true, "xhslink.com": true, "b23.tv": true, "youtu.be": true,
}

// ParseShare extracts the first URL from raw share text.
func ParseShare(raw string) map[string]any {
	if IsDouyinShare(raw) {
		return parseDouyinShare(raw)
	}
	match := shareURLRe.FindString(raw)
	platform := "web"
	var parsedURL *url.URL
	if match != "" {
		cleaned := strings.TrimRight(match, ".,，。；;）)]\"'")
		if u, err := url.Parse(cleaned); err == nil && u.Host != "" {
			parsedURL = u
			platform = detectPlatform(u.Host)
			match = cleaned
		}
	}
	hint := ""
	for _, line := range strings.Split(raw, "\n") {
		line = strings.TrimSpace(strings.TrimPrefix(strings.TrimSpace(line), "#"))
		if line != "" && !strings.HasPrefix(line, "http") {
			hint = truncateRunes(line, 80)
			break
		}
	}
	if hint == "" && parsedURL != nil {
		parts := strings.Split(strings.Trim(parsedURL.Path, "/"), "/")
		if len(parts) > 0 {
			hint = parts[len(parts)-1]
		}
	}
	isShort := false
	if parsedURL != nil && shortLinkHosts[strings.ToLower(parsedURL.Hostname())] {
		isShort = true
	}
	var urlValue any
	if match != "" {
		urlValue = match
	}
	return map[string]any{
		"rawInput": raw, "url": urlValue, "platform": platform,
		"hintTitle": hint, "isShortLink": isShort,
	}
}

type resolverSettings struct {
	Provider           string
	BaseURL            string
	ItemEndpointURL    string
	CreatorEndpointURL string
	Token              string
}

func (s *Service) resolverSettings() resolverSettings {
	var cfg map[string]any
	_ = s.Store // settings are read via the store below
	out := resolverSettings{Provider: "off", BaseURL: "https://api.tikhub.io"}
	if ok, _ := s.getSettingRaw("resolver.config", &cfg); ok && cfg != nil {
		if v, ok := cfg["provider"].(string); ok {
			out.Provider = v
		}
		if v, ok := cfg["baseUrl"].(string); ok && v != "" {
			out.BaseURL = v
		}
		if v, ok := cfg["itemEndpointUrl"].(string); ok {
			out.ItemEndpointURL = v
		}
		if v, ok := cfg["creatorEndpointUrl"].(string); ok {
			out.CreatorEndpointURL = v
		}
	}
	out.Token = s.Secrets.KeyOf("resolver-token")
	return out
}

func (s *Service) getSettingRaw(key string, out any) (bool, error) {
	return s.Store.GetSetting(key, out)
}

func validatePublicURL(rawURL string) error {
	u, err := url.Parse(rawURL)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
		return fmt.Errorf("链接不合法")
	}
	host := u.Hostname()
	if host == "localhost" || strings.HasSuffix(host, ".local") {
		return fmt.Errorf("不允许访问本机地址")
	}
	if ip := net.ParseIP(host); ip != nil {
		if ip.IsLoopback() || ip.IsPrivate() || ip.IsLinkLocalUnicast() || ip.IsUnspecified() {
			return fmt.Errorf("不允许访问内网地址")
		}
	}
	return nil
}

// safeHTTPClientForPublicURL builds a client whose dialer resolves the host
// once, rejects private/loopback/link-local addresses, and pins the dial to a
// validated IP (defeats DNS-rebinding between check and connect). Redirects
// are limited and re-validated. Used for untrusted share-link fetching.
func safeHTTPClientForPublicURL(timeout time.Duration) *http.Client {
	dialer := &net.Dialer{Timeout: 10 * time.Second}
	validateIPs := func(host string) ([]net.IP, error) {
		ips, err := net.DefaultResolver.LookupIP(context.Background(), "ip", host)
		if err != nil {
			return nil, err
		}
		for _, ip := range ips {
			if ip.IsLoopback() || ip.IsPrivate() || ip.IsLinkLocalUnicast() || ip.IsLinkLocalMulticast() || ip.IsUnspecified() {
				return nil, fmt.Errorf("拒绝访问内网地址：%s", host)
			}
		}
		return ips, nil
	}
	transport := &http.Transport{
		DialContext: func(ctx context.Context, network, addr string) (net.Conn, error) {
			host, port, err := net.SplitHostPort(addr)
			if err != nil {
				return nil, err
			}
			ips, err := validateIPs(host)
			if err != nil {
				return nil, err
			}
			var lastErr error
			for _, ip := range ips {
				conn, err := dialer.DialContext(ctx, network, net.JoinHostPort(ip.String(), port))
				if err == nil {
					return conn, nil
				}
				lastErr = err
			}
			return nil, lastErr
		},
		DialTLSContext: func(ctx context.Context, network, addr string) (net.Conn, error) {
			host, port, err := net.SplitHostPort(addr)
			if err != nil {
				return nil, err
			}
			ips, err := validateIPs(host)
			if err != nil {
				return nil, err
			}
			var lastErr error
			for _, ip := range ips {
				tlsConf := &tls.Config{ServerName: host, MinVersion: tls.VersionTLS12}
				conn, err := tls.DialWithDialer(dialer, network, net.JoinHostPort(ip.String(), port), tlsConf)
				if err == nil {
					return conn, nil
				}
				lastErr = err
			}
			return nil, lastErr
		},
	}
	return &http.Client{
		Timeout:   timeout,
		Transport: transport,
		CheckRedirect: func(req *http.Request, via []*http.Request) error {
			if len(via) >= 5 {
				return fmt.Errorf("重定向次数过多")
			}
			return validatePublicURL(req.URL.String())
		},
	}
}

// limitedRedirectClient keeps user-configured provider endpoints reachable
// (including local ones) while capping redirect chains.
func limitedRedirectClient(timeout time.Duration) *http.Client {
	return &http.Client{
		Timeout: timeout,
		CheckRedirect: func(req *http.Request, via []*http.Request) error {
			if len(via) >= 5 {
				return fmt.Errorf("重定向次数过多")
			}
			return nil
		},
	}
}

func findStringDeep(obj any, keys ...string) string {
	switch v := obj.(type) {
	case map[string]any:
		for _, k := range keys {
			if s, ok := v[k].(string); ok && s != "" {
				return s
			}
		}
		for _, child := range v {
			if s := findStringDeep(child, keys...); s != "" {
				return s
			}
		}
	case []any:
		for _, child := range v {
			if s := findStringDeep(child, keys...); s != "" {
				return s
			}
		}
	}
	return ""
}

func findNumberDeep(obj any, keys ...string) *int64 {
	switch v := obj.(type) {
	case map[string]any:
		for _, k := range keys {
			if f, ok := v[k].(float64); ok {
				n := int64(f)
				return &n
			}
			if s, ok := v[k].(string); ok {
				if n, err := parsePlainInt(s); err == nil {
					return &n
				}
			}
		}
		for _, child := range v {
			if n := findNumberDeep(child, keys...); n != nil {
				return n
			}
		}
	case []any:
		for _, child := range v {
			if n := findNumberDeep(child, keys...); n != nil {
				return n
			}
		}
	}
	return nil
}

func parsePlainInt(s string) (int64, error) {
	var n int64
	_, err := fmt.Sscan(strings.TrimSpace(s), &n)
	return n, err
}

func (s *Service) fetchProviderJSON(ctx context.Context, endpoint, rawURL, token string) (any, error) {
	if err := validatePublicURL(rawURL); err != nil {
		return nil, err
	}
	target := endpoint
	if strings.Contains(target, "{url}") {
		target = strings.ReplaceAll(target, "{url}", url.QueryEscape(rawURL))
	} else {
		sep := "?"
		if strings.Contains(target, "?") {
			sep = "&"
		}
		target = target + sep + "url=" + url.QueryEscape(rawURL)
	}
	req, reqErr := http.NewRequestWithContext(ctx, http.MethodGet, target, nil)
	if reqErr != nil {
		return nil, reqErr
	}
	if token != "" {
		req.Header.Set("authorization", "Bearer "+token)
	}
	client := limitedRedirectClient(30 * time.Second)
	resp, err := client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	data, _ := io.ReadAll(io.LimitReader(resp.Body, 3<<20))
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, fmt.Errorf("解析服务请求失败：HTTP %d", resp.StatusCode)
	}
	var parsed any
	if err := json.Unmarshal(data, &parsed); err != nil {
		return nil, fmt.Errorf("解析服务返回了非 JSON 响应")
	}
	return parsed, nil
}

var (
	ogTitleRe  = regexp.MustCompile(`(?is)<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']`)
	ogDescRe   = regexp.MustCompile(`(?is)<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']+)["']`)
	ogImageRe  = regexp.MustCompile(`(?is)<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']`)
	titleTagRe = regexp.MustCompile(`(?is)<title[^>]*>([\s\S]*?)</title>`)
)

func extractItemID(rawURL, platform string) *string {
	patterns := map[string]string{
		"douyin":      `/video/(\d+)`,
		"bilibili":    `/(BV[\w]+)`,
		"xiaohongshu": `/explore/([\w]+)`,
		"youtube":     `(?:v=|youtu\.be/)([\w-]+)`,
	}
	pattern := patterns[platform]
	if pattern == "" {
		return nil
	}
	m := regexp.MustCompile(pattern).FindStringSubmatch(rawURL)
	if len(m) < 2 {
		return nil
	}
	s := m[1]
	return &s
}

// ResolveShare handles Douyin before reading settings or tokens. Other
// platforms retain their configured provider and Open Graph fallback.
func (s *Service) ResolveShare(ctx context.Context, rawInput string, extractTranscript bool) (map[string]any, error) {
	parsed := ParseShare(rawInput)
	if parsed["platform"] == "douyin" {
		return resolveDouyin(ctx, parsed, extractTranscript, douyinTransport())
	}
	rawURL, _ := parsed["url"].(string)
	if rawURL == "" {
		return nil, fmt.Errorf("未在输入中找到链接")
	}
	if err := validatePublicURL(rawURL); err != nil {
		return nil, err
	}
	platform, _ := parsed["platform"].(string)
	settings := s.resolverSettings()
	emptyMetrics := map[string]any{
		"views": nil, "likes": nil, "collects": nil, "comments": nil, "shares": nil, "fans": nil,
	}
	if (settings.Provider == "tikhub" || settings.Provider == "custom") && settings.ItemEndpointURL != "" && settings.Token != "" {
		data, err := s.fetchProviderJSON(ctx, settings.ItemEndpointURL, rawURL, settings.Token)
		if err == nil {
			transcriptText := findStringDeep(data, "transcript", "subtitleText", "captionsText")
			missingHints := []string{}
			if extractTranscript && transcriptText == "" {
				missingHints = append(missingHints, "未提取到转写文本（解析服务未返回字幕轨）")
			}
			var transcriptVal any
			var transcriptSourceVal any
			if transcriptText != "" {
				transcriptVal = transcriptText
				transcriptSourceVal = settings.Provider
			}
			title := findStringDeep(data, "title", "name", "desc")
			if title == "" {
				title, _ = parsed["hintTitle"].(string)
			}
			return map[string]any{
				"platform": platform, "kind": "item", "canonicalUrl": rawURL,
				"itemId": extractItemID(rawURL, platform), "title": title,
				"author":   findStringDeep(data, "author", "nickname", "userName", "name"),
				"authorId": nil, "authorAvatar": nil,
				"coverUrl":    strPtrOrNil(findStringDeep(data, "coverUrl", "cover", "image", "thumbnail")),
				"durationSec": findNumberDeep(data, "durationSec", "duration"),
				"metrics": map[string]any{
					"views":    findNumberDeep(data, "viewCount", "playCount", "views", "play"),
					"likes":    findNumberDeep(data, "likeCount", "diggCount", "likes", "digg"),
					"collects": findNumberDeep(data, "collectCount", "collects", "favorites"),
					"comments": findNumberDeep(data, "commentCount", "comments", "comment"),
					"shares":   findNumberDeep(data, "shareCount", "shares", "share"),
					"fans":     findNumberDeep(data, "fans", "followerCount"),
				},
				"description": findStringDeep(data, "description", "desc", "content"),
				"transcript":  transcriptVal, "transcriptSource": transcriptSourceVal, "audioUrl": nil,
				"status": "ok", "missingHints": missingHints, "sourceLayer": settings.Provider,
			}, nil
		}
	}
	// OG fallback
	client := safeHTTPClientForPublicURL(20 * time.Second)
	resp, err := client.Get(rawURL)
	if err != nil {
		return nil, fmt.Errorf("页面抓取失败：%v", err)
	}
	defer resp.Body.Close()
	data, _ := io.ReadAll(io.LimitReader(resp.Body, 3<<20))
	html := string(data)
	title := metaContent(ogTitleRe, html)
	if title == "" {
		if m := titleTagRe.FindStringSubmatch(html); len(m) > 1 {
			title = strings.TrimSpace(m[1])
		}
	}
	if title == "" {
		title, _ = parsed["hintTitle"].(string)
	}
	finalURL := rawURL
	if resp.Request != nil && resp.Request.URL != nil {
		finalURL = resp.Request.URL.String()
	}
	ogMissingHints := []string{"未配置解析服务，仅取得页面公开元信息"}
	if extractTranscript {
		ogMissingHints = append(ogMissingHints, "未提取到转写文本（需解析服务返回字幕轨）")
	}
	return map[string]any{
		"platform": platform, "kind": "item", "canonicalUrl": finalURL,
		"itemId": extractItemID(finalURL, platform), "title": title,
		"author": "", "authorId": nil, "authorAvatar": nil,
		"coverUrl":    strPtrOrNil(metaContent(ogImageRe, html)),
		"durationSec": nil, "metrics": emptyMetrics,
		"description": metaContent(ogDescRe, html),
		"transcript":  nil, "transcriptSource": nil, "audioUrl": nil,
		"status": "partial", "missingHints": ogMissingHints, "sourceLayer": "og",
	}, nil
}

func metaContent(re *regexp.Regexp, html string) string {
	m := re.FindStringSubmatch(html)
	if len(m) < 2 {
		return ""
	}
	return strings.TrimSpace(m[1])
}

func strPtrOrNil(s string) any {
	if s == "" {
		return nil
	}
	return s
}

func (s *Service) ResolveCreator(ctx context.Context, rawInput string) (map[string]any, error) {
	parsed := ParseShare(rawInput)
	if parsed["platform"] == "douyin" {
		return nil, fmt.Errorf("抖音仅直连解析公开作品链接，博主主页请手动建档。")
	}
	rawURL, _ := parsed["url"].(string)
	if rawURL == "" {
		return nil, fmt.Errorf("未在输入中找到链接")
	}
	if err := validatePublicURL(rawURL); err != nil {
		return nil, err
	}
	platform, _ := parsed["platform"].(string)
	settings := s.resolverSettings()
	if (settings.Provider == "tikhub" || settings.Provider == "custom") && settings.CreatorEndpointURL != "" && settings.Token != "" {
		data, err := s.fetchProviderJSON(ctx, settings.CreatorEndpointURL, rawURL, settings.Token)
		if err == nil {
			name := findStringDeep(data, "name", "nickname", "handleName")
			if name == "" {
				name, _ = parsed["hintTitle"].(string)
			}
			return map[string]any{
				"platform": platform, "kind": "creator", "canonicalUrl": rawURL,
				"uid":  strPtrOrNil(findStringDeep(data, "uid", "id", "secUid")),
				"name": name, "avatarUrl": strPtrOrNil(findStringDeep(data, "avatarUrl", "avatar")),
				"bio":        findStringDeep(data, "bio", "signature", "description"),
				"ipLocation": nil, "tags": []string{},
				"metrics": map[string]any{
					"followers":  findNumberDeep(data, "followerCount", "followers", "fans"),
					"totalLikes": findNumberDeep(data, "totalLiked", "likeCount", "totalLikes"),
					"totalWorks": findNumberDeep(data, "workCount", "totalWorks", "awemeCount"),
				},
				"status": "ok", "missingHints": []string{}, "sourceLayer": settings.Provider,
			}, nil
		}
	}
	item, err := s.ResolveShare(ctx, rawInput, false)
	if err != nil {
		return nil, err
	}
	title, _ := item["title"].(string)
	return map[string]any{
		"platform": platform, "kind": "creator", "canonicalUrl": rawURL,
		"uid": nil, "name": title, "avatarUrl": nil, "bio": "",
		"ipLocation": nil, "tags": []string{},
		"metrics": map[string]any{"followers": nil, "totalLikes": nil, "totalWorks": nil},
		"status":  "partial", "missingHints": []string{"未配置解析服务，仅取得页面公开标题"}, "sourceLayer": "og",
	}, nil
}

// SearchHot queries the DeepSeek tools search endpoint when configured.
func (s *Service) SearchHot(ctx context.Context, query string, count int) ([]map[string]any, error) {
	query = strings.TrimSpace(query)
	if query == "" {
		return nil, fmt.Errorf("搜索关键词不能为空")
	}
	if len([]rune(query)) > 100 {
		return nil, fmt.Errorf("搜索关键词不能超过 100 个字符")
	}
	var cfg map[string]any
	enabled := false
	baseURL := "https://api.deepseek.com"
	if ok, _ := s.getSettingRaw("tools.deepseek", &cfg); ok && cfg != nil {
		enabled, _ = cfg["enabled"].(bool)
		if v, ok := cfg["baseUrl"].(string); ok && v != "" {
			baseURL = v
		}
	}
	key := s.Secrets.KeyOf("deepseek")
	if !enabled || strings.TrimSpace(baseURL) == "" {
		return nil, fmt.Errorf("DeepSeek 工具能力未启用，请先在设置页启用并填写 Base URL 与 DeepSeek API Key")
	}
	if strings.TrimSpace(key) == "" {
		return nil, fmt.Errorf("DeepSeek 工具能力需要复用 DeepSeek 卡片的 API Key，请先在设置页配置。")
	}
	if count < 1 {
		count = 10
	}
	if count > 50 {
		count = 50
	}
	endpoint := strings.TrimRight(baseURL, "/") + "/v1/tools/search"
	var lastErr error
	for attempt := 0; attempt < 2; attempt++ {
		body, _ := json.Marshal(map[string]any{"query": query, "count": count, "need_content": false})
		req, reqErr := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, strings.NewReader(string(body)))
		if reqErr != nil {
			return nil, reqErr
		}
		req.Header.Set("content-type", "application/json")
		req.Header.Set("authorization", "Bearer "+key)
		client := &http.Client{Timeout: 30 * time.Second}
		resp, err := client.Do(req)
		if err != nil {
			lastErr = err
			continue
		}
		data, _ := io.ReadAll(io.LimitReader(resp.Body, 3<<20))
		resp.Body.Close()
		if resp.StatusCode == 429 || resp.StatusCode >= 500 {
			lastErr = fmt.Errorf("HTTP %d", resp.StatusCode)
			continue
		}
		if resp.StatusCode < 200 || resp.StatusCode >= 300 {
			return nil, fmt.Errorf("DeepSeek 工具请求失败：HTTP %d", resp.StatusCode)
		}
		var parsed struct {
			Results []map[string]any `json:"results"`
		}
		if json.Unmarshal(data, &parsed) != nil {
			return nil, fmt.Errorf("DeepSeek 工具返回了非 JSON 响应")
		}
		items := []map[string]any{}
		for _, raw := range parsed.Results {
			title := strFieldAny(raw, "title")
			link := strFieldAny(raw, "url")
			if strings.TrimSpace(title) == "" || !strings.HasPrefix(link, "http") {
				continue
			}
			items = append(items, map[string]any{
				"title": title, "url": link,
				"snippet": strFieldAny(raw, "snippet"), "summary": strFieldAny(raw, "summary"),
				"siteName": strPtrOrNil(strFieldAny(raw, "siteName")), "date": strPtrOrNil(strFieldAny(raw, "date")),
			})
		}
		return items, nil
	}
	if lastErr != nil {
		return nil, fmt.Errorf("DeepSeek 工具请求失败：%v", lastErr)
	}
	return []map[string]any{}, nil
}

// ValidatePublicURL is the exported SSRF validation used for untrusted URLs
// fetched outside this package (e.g. research page fetching).
func ValidatePublicURL(rawURL string) error { return validatePublicURL(rawURL) }

// SafeHTTPClientForPublicURL is the exported pinned-dial client that rejects
// private/loopback/link-local addresses (DNS-rebinding safe).
func SafeHTTPClientForPublicURL(timeout time.Duration) *http.Client {
	return safeHTTPClientForPublicURL(timeout)
}
