package corpus

import (
	"net/url"
	"strings"
)

const (
	Channels = "channels"
	Douyin   = "douyin"
	TikTok   = "tiktok"
	X        = "x"
)

func IsPlatform(id string) bool {
	switch id {
	case Channels, Douyin, TikTok, X:
		return true
	}
	return false
}

func PlatformOf(raw string) string {
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || u.User != nil || u.Hostname() == "" || (u.Scheme != "https" && u.Scheme != "http") {
		return ""
	}
	if u.Port() != "" && (u.Scheme != "https" || u.Port() != "443") && (u.Scheme != "http" || u.Port() != "80") {
		return ""
	}
	host := strings.TrimSuffix(strings.ToLower(u.Hostname()), ".")
	is := func(domain string) bool { return host == domain || strings.HasSuffix(host, "."+domain) }
	switch {
	case is("channels.weixin.qq.com"), host == "weixin.qq.com" && (strings.HasPrefix(u.Path, "/sph/") || strings.HasPrefix(u.Path, "/channels/")):
		return Channels
	case is("douyin.com"), is("iesdouyin.com"):
		return Douyin
	case is("tiktok.com"):
		return TikTok
	case is("x.com"), is("twitter.com"):
		return X
	}
	return ""
}

func Key(raw string) string {
	u, err := url.Parse(raw)
	if err != nil {
		return raw
	}
	host := strings.TrimPrefix(strings.ToLower(u.Hostname()), "www.")
	if host == "twitter.com" {
		host = "x.com"
	}
	// Preserve functional share tokens while ignoring common tracking fields.
	q := u.Query()
	for k := range q {
		if strings.HasPrefix(strings.ToLower(k), "utm_") || k == "t" && host == "x.com" || k == "s" && host == "x.com" {
			q.Del(k)
		}
	}
	return host + strings.TrimSuffix(u.EscapedPath(), "/") + "?" + q.Encode()
}
