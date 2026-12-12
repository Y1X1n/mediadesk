package ai

import (
	"context"
	"crypto/tls"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"regexp"
	"strings"
	"time"
)

const douyinPageLimit = 2 << 20
const douyinRequestLimit = 12 * time.Second

var (
	douyinAuthority   = regexp.MustCompile("(?i)://[^/?#\\s\\p{Z}]+")
	douyinToken       = regexp.MustCompile("(?i)[a-z][a-z0-9+.-]*://[^\\s\\p{Z}，。！？；、\\x22'<>\\[\\]{}]+")
	douyinSharePath   = regexp.MustCompile("^/share/video/([1-9][0-9]{15,19})/?$")
	douyinPath        = regexp.MustCompile("^/video/([1-9][0-9]{15,19})/?$")
	douyinShort       = regexp.MustCompile("^/[A-Za-z0-9_-]{4,64}/?$")
	douyinBoilerplate = regexp.MustCompile("^(?:.*?复制打开抖音[，,。！!\\s]*)?(?:看看)?(?:【[^】]*的作品】)?")
	errDouyinLink     = errors.New("请使用抖音 HTTPS 作品链接（www.douyin.com/video/作品号）或 v.douyin.com 分享短链。")
	errDouyinRedirect = errors.New("抖音跳转目标不在允许的公开作品范围内，已停止解析。")
)

// Route even malformed Douyin lookalikes to the strict reader, never to
// Chrome, a saved resolver provider or a model. Keep normal platforms intact.
func IsDouyinShare(input string) bool {
	if strings.Contains(strings.ToLower(input), "douyin.com") {
		return true
	}
	for _, token := range douyinAuthority.FindAllString(input, -1) {
		if strings.Contains(strings.ToLower(token), "douyin") {
			return true
		}
	}
	return false
}

func IsCanonicalDouyinWork(link, id string) bool {
	return douyinPath.MatchString("/video/"+id) && !strings.Contains(id, "/") && link == "https://www.douyin.com/video/"+id
}

func parseDouyinShare(raw string) map[string]any {
	token := douyinToken.FindString(raw)
	rawURL := strings.TrimRight(token, ".,，。！!、；;）)]」】”\"'")
	hint := ""
	if i := strings.Index(raw, token); i > 0 {
		hint = strings.TrimSpace(douyinBoilerplate.ReplaceAllString(strings.TrimSpace(raw[:i]), ""))
		if strings.Contains(hint, "复制打开抖音") || strings.Contains(hint, "打开抖音搜索") {
			hint = ""
		}
		hint = truncateRunes(hint, 160)
	}
	return map[string]any{
		"rawInput": raw, "url": strPtrOrNil(rawURL), "platform": "douyin",
		"hintTitle": hint, "isShortLink": strings.HasPrefix(strings.ToLower(rawURL), "https://v.douyin.com/"),
	}
}

// Only these two public URL shapes are requested. Drop tracking parameters,
// fragments and tokens; never forward userinfo, ports or alternate schemes.
func douyinTarget(u *url.URL) (*url.URL, string, error) {
	if u == nil || u.Scheme != "https" || u.User != nil || u.Opaque != "" || u.RawPath != "" || u.Host == "" {
		return nil, "", errDouyinLink
	}
	host := strings.ToLower(u.Host)
	target := &url.URL{Scheme: "https", Host: host, Path: u.Path}
	switch host {
	case "v.douyin.com":
		if douyinShort.MatchString(u.Path) {
			return target, "", nil
		}
	case "douyin.com", "www.douyin.com":
		if match := douyinPath.FindStringSubmatch(u.Path); len(match) == 2 {
			return target, match[1], nil
		}
	}
	return nil, "", errDouyinLink
}

// A public short link may point at Douyin's share_url rather than the
// canonical web URL. Consume only its decimal ID. Never connect to the
// intermediate host or forward any share parameters, cookies or headers.
func douyinRedirectTarget(source, location *url.URL) (*url.URL, string, error) {
	if source.Host == "v.douyin.com" && location.Scheme == "https" &&
		strings.EqualFold(location.Host, "www.iesdouyin.com") && location.User == nil &&
		location.Opaque == "" && location.RawPath == "" {
		if match := douyinSharePath.FindStringSubmatch(location.Path); len(match) == 2 {
			return &url.URL{Scheme: "https", Host: "www.douyin.com", Path: "/video/" + match[1]}, match[1], nil
		}
	}
	return douyinTarget(location)
}

var douyinExcludedNetworks = []netip.Prefix{
	netip.MustParsePrefix("0.0.0.0/8"), netip.MustParsePrefix("100.64.0.0/10"),
	netip.MustParsePrefix("192.0.0.0/24"), netip.MustParsePrefix("192.0.2.0/24"),
	netip.MustParsePrefix("198.18.0.0/15"), netip.MustParsePrefix("198.51.100.0/24"),
	netip.MustParsePrefix("203.0.113.0/24"), netip.MustParsePrefix("240.0.0.0/4"),
	netip.MustParsePrefix("2001::/32"), netip.MustParsePrefix("2001:db8::/32"),
	netip.MustParsePrefix("2002::/16"),
}

func publicDouyinAddress(addr netip.Addr) bool {
	addr = addr.Unmap()
	if !addr.IsGlobalUnicast() || addr.IsPrivate() || (addr.Is6() && addr.As16()[0]&0xe0 != 0x20) {
		return false
	}
	for _, network := range douyinExcludedNetworks {
		if network.Contains(addr) {
			return false
		}
	}
	return true
}

// Resolve once per connection and dial only the checked IPs. TLS still uses
// the official hostname. No proxy, cookie jar, auth header or provider token.
func douyinTransport() *http.Transport {
	return &http.Transport{
		DisableKeepAlives:      true,
		TLSClientConfig:        &tls.Config{MinVersion: tls.VersionTLS12},
		TLSHandshakeTimeout:    5 * time.Second,
		ResponseHeaderTimeout:  6 * time.Second,
		MaxResponseHeaderBytes: 64 << 10,
		DialContext: func(ctx context.Context, network, addr string) (net.Conn, error) {
			host, port, err := net.SplitHostPort(addr)
			if err != nil || port != "443" || (host != "v.douyin.com" && host != "www.douyin.com" && host != "douyin.com" && host != "open.douyin.com") {
				return nil, errDouyinRedirect
			}
			ips, err := net.DefaultResolver.LookupNetIP(ctx, "ip", host)
			if err != nil {
				return nil, err
			}
			for _, ip := range ips {
				if !publicDouyinAddress(ip) {
					return nil, errDouyinRedirect
				}
			}
			dialer := net.Dialer{Timeout: 4 * time.Second}
			for _, ip := range ips {
				conn, err := dialer.DialContext(ctx, network, net.JoinHostPort(ip.String(), port))
				if err == nil {
					return conn, nil
				}
				if ctx.Err() != nil {
					break
				}
			}
			return nil, errors.New("连接抖音公开页失败")
		},
	}
}

func resolveDouyin(ctx context.Context, parsed map[string]any, withCaptions bool, transport http.RoundTripper) (map[string]any, error) {
	input, _ := parsed["rawInput"].(string)
	if len(input) > 32768 || strings.Count(input, "://") > 1 {
		return nil, errors.New("请一次只粘贴一条抖音分享链接。")
	}
	rawURL, _ := parsed["url"].(string)
	if len(rawURL) > 8192 {
		return nil, errDouyinLink
	}
	first, err := url.Parse(rawURL)
	if err != nil {
		return nil, errDouyinLink
	}
	target, workID, err := douyinTarget(first)
	if err != nil {
		return nil, err
	}
	hint, _ := parsed["hintTitle"].(string)
	ctx, cancel := context.WithTimeout(ctx, douyinRequestLimit)
	defer cancel()
	// Follow verified redirects manually so every request starts with fresh
	// headers and a clean URL, even after a short link with tracking data.
	client := &http.Client{
		Transport:     transport,
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}
	officialTitle, officialStatus := "", ""
	complete := func(status, reason string, info publicDouyinInfo) (map[string]any, error) {
		titleSource := ""
		if officialTitle != "" {
			info.title = officialTitle
			titleSource = "douyin_open"
			if status == "generic" {
				reason = "已取得抖音官方标题，公开作品页未提供更多内容。"
			}
		} else if info.title != "" {
			titleSource = "douyin_page"
		}
		item := douyinResult(target.String(), workID, hint, status, reason, info, withCaptions)
		item["titleSource"] = strPtrOrNil(titleSource)
		item["titleStatus"] = strPtrOrNil(officialStatus)
		return item, nil
	}
	unavailable := func(status, reason string) (map[string]any, error) {
		return complete(status, reason, publicDouyinInfo{})
	}
	for hop := 0; hop <= 3; hop++ {
		if workID != "" && officialStatus == "" {
			officialTitle, officialStatus = officialDouyinTitle(ctx, client, workID)
			switch officialStatus {
			case "nonpublic":
				return unavailable("restricted", "抖音标记为非公开作品，已停止读取。")
			case "restricted", "rejected":
				return unavailable("restricted", "抖音开放平台未允许读取，已停止请求。")
			case "oversized":
				return unavailable("oversized", "抖音开放平台响应超过读取上限。")
			case "ok":
				if !withCaptions {
					return unavailable("not_requested", "")
				}
			}
		}
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, target.String(), nil)
		if err != nil {
			return nil, errDouyinLink
		}
		req.Header.Set("Accept", "text/html,application/xhtml+xml,application/json")
		req.Header.Set("User-Agent", "MediaDesk/1.0 (public link preview)")
		resp, err := client.Do(req)
		if err != nil {
			if errors.Is(err, errDouyinRedirect) {
				return nil, errDouyinRedirect
			}
			return unavailable("network", "未能连接抖音公开页，请稍后重试。")
		}
		switch resp.StatusCode {
		case 301, 302, 303, 307, 308:
			// Inspect the raw destination before net/url can normalize dot
			// segments into an entirely different short code.
			location, locErr := url.Parse(resp.Header.Get("Location"))
			resp.Body.Close()
			if locErr != nil || hop == 3 || location == nil {
				return nil, errDouyinRedirect
			}
			if location.Scheme == "" && location.Host == "" && strings.HasPrefix(location.Path, "/") {
				location.Scheme, location.Host = target.Scheme, target.Host
			}
			next, nextID, err := douyinRedirectTarget(target, location)
			if err != nil || (workID != "" && workID != nextID) {
				if location.User == nil && location.Scheme == "https" && location.Host == "www.douyin.com" &&
					(strings.HasPrefix(location.Path, "/login") || strings.HasPrefix(location.Path, "/verify")) {
					return unavailable("restricted", "抖音要求登录或验证，已停止读取。")
				}
				return nil, errDouyinRedirect
			}
			target, workID = next, nextID
			continue
		case 401, 403, 429, 451:
			resp.Body.Close()
			return unavailable("restricted", "抖音要求验证或限制访问，已停止读取。")
		}
		defer resp.Body.Close()
		if resp.StatusCode < 200 || resp.StatusCode >= 300 {
			return unavailable("unavailable", fmt.Sprintf("抖音公开页暂不可用（HTTP %d）。", resp.StatusCode))
		}
		if resp.ContentLength > douyinPageLimit {
			return unavailable("oversized", "公开页超出 2 MB 读取上限，已停止解析。")
		}
		data, err := io.ReadAll(io.LimitReader(resp.Body, douyinPageLimit+1))
		if err != nil {
			return unavailable("network", "抖音页面未完整返回，未采用不完整的内容。")
		}
		if len(data) > douyinPageLimit {
			return unavailable("oversized", "公开页超出 2 MB 读取上限，已停止解析。")
		}
		text := strings.TrimSpace(string(data))
		if text == "" {
			return unavailable("empty", "公开页未返回内容。")
		}
		if workID == "" {
			return unavailable("unresolved", "短链未指向可识别的作品。请粘贴浏览器中的完整作品链接。")
		}
		info, status, reason := parsePublicDouyin(text, workID)
		return complete(status, reason, info)
	}
	return nil, errDouyinRedirect
}

// The documented unauthenticated VideoID endpoint provides a title only.
// Ignore iframe_code entirely; never embed the player or follow redirects.
const douyinTitleEndpoint = "https://open.douyin.com/api/douyin/v1/video/get_iframe_by_video?video_id="
const douyinTitleLimit = 64 << 10

func officialDouyinTitle(ctx context.Context, client *http.Client, id string) (string, string) {
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, douyinTitleEndpoint+id, nil)
	if err != nil {
		return "", "invalid"
	}
	req.Header.Set("Accept", "application/json")
	req.Header.Set("User-Agent", "MediaDesk/1.0 (public link preview)")
	resp, err := client.Do(req)
	if err != nil {
		if errors.Is(err, errDouyinRedirect) {
			return "", "restricted"
		}
		return "", "network"
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 300 && resp.StatusCode < 500 {
		return "", "restricted"
	}
	if resp.StatusCode != http.StatusOK {
		return "", "unavailable"
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, douyinTitleLimit+1))
	if err != nil {
		return "", "network"
	}
	if len(body) > douyinTitleLimit {
		return "", "oversized"
	}
	// The failure payload is not required to have the success schema.
	// Process its business status first, without touching any nested data.
	var result struct {
		Code json.RawMessage `json:"err_no"`
		Data json.RawMessage `json:"data"`
	}
	if json.Unmarshal(body, &result) != nil || result.Code == nil {
		if dyGateRe.Match(body) {
			return "", "restricted"
		}
		return "", "invalid"
	}
	var code json.Number
	if json.Unmarshal(result.Code, &code) != nil {
		return "", "rejected"
	}
	if code.String() == "28003004" {
		return "", "nonpublic"
	}
	if code.String() != "0" {
		return "", "rejected"
	}
	var data struct {
		Title string `json:"video_title"`
	}
	if len(result.Data) > 0 && json.Unmarshal(result.Data, &data) != nil {
		return "", "invalid"
	}
	title := dyText(data.Title)
	if title == "" || strings.ContainsAny(title, "<>\x00") || len([]rune(title)) > 500 || dyGateRe.MatchString(title) {
		return "", "missing"
	}
	return title, "ok"
}
