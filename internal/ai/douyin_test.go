package ai

import (
	"context"
	"errors"
	"io"
	"net/http"
	"net/netip"
	"net/url"
	"strings"
	"testing"
	"time"
)

const dyTestID = "7123456789123456789"
const dyTestURL = "https://www.douyin.com/video/" + dyTestID
const dyTestShort = "https://v.douyin.com/ab-c_DEF/"
const dyTestEndpoint = douyinTitleEndpoint + dyTestID
const dyTestGeneric = `<meta property="og:title" content="抖音 - 记录美好生活"><meta content="抖音短视频，记录美好生活" property="og:description">`
const dyTestMissing = `{"err_no":0,"data":{}}`
const dyTestOK = `{"err_no":0,"data":{"video_title":"合成标题","iframe_code":"<iframe src='https://example.invalid'></iframe>"}}`

type dyFakeTransport func(*http.Request) (*http.Response, error)

func (f dyFakeTransport) RoundTrip(req *http.Request) (*http.Response, error) { return f(req) }

type dyStep struct {
	target string
	status int
	body   string
}

func simulateDy(t *testing.T, raw string, captions bool, steps ...dyStep) (map[string]any, error) {
	t.Helper()
	calls := 0
	transport := dyFakeTransport(func(req *http.Request) (*http.Response, error) {
		if calls >= len(steps) {
			t.Fatalf("unexpected request: %s", req.URL)
		}
		step := steps[calls]
		calls++
		if req.Method != http.MethodGet || req.URL.String() != step.target || req.Body != nil {
			t.Fatalf("unexpected route %s %s, expected GET %s", req.Method, req.URL, step.target)
		}
		for _, k := range []string{"Referer", "Cookie", "Authorization", "Proxy-Authorization"} {
			if req.Header.Get(k) != "" {
				t.Fatalf("unexpected %s", k)
			}
		}
		if deadline, ok := req.Context().Deadline(); !ok || time.Until(deadline) > douyinRequestLimit {
			t.Fatal("missing deadline")
		}
		if step.status == 0 {
			return nil, errors.New("synthetic network failure")
		}
		h := make(http.Header)
		if step.status >= 300 && step.status < 400 {
			h.Set("Location", step.body)
		}
		return &http.Response{Request: req, StatusCode: step.status, Header: h, ContentLength: -1, Body: io.NopCloser(strings.NewReader(step.body))}, nil
	})
	item, err := resolveDouyin(context.Background(), ParseShare(raw), captions, transport)
	if calls != len(steps) {
		t.Fatalf("got %d requests, expected %d (%v)", calls, len(steps), err)
	}
	return item, err
}

func TestDouyinPublicWork(t *testing.T) {
	data := `{"items":[{"aweme_id":"7123456789123456780","desc":"推荐内容","transcript":"非目标"},{"aweme_id":7123456789123456789,"desc":"真实简介","author":{"nickname":"测试作者"},"video":{"duration":4040,"subtitles":[{"text":"第一行"},{"url":"https://example.invalid/t.vtt"},{"text":"第二行"}]},"statistics":{"digg_count":0,"comment_count":"13"}}]}`
	item, err := simulateDy(t, "0.88 复制打开抖音，看看【合成作者的作品】外部文案 "+dyTestShort+"?trace=removed。", true,
		dyStep{dyTestShort, 302, dyTestURL + "?other=removed#tracking"}, dyStep{dyTestEndpoint, 200, dyTestOK}, dyStep{dyTestURL, 200, `<script id="RENDER_DATA">` + url.PathEscape(data) + `</script>`})
	if err != nil {
		t.Fatal(err)
	}
	expected := map[string]any{"itemId": dyTestID, "canonicalUrl": dyTestURL, "shareTitle": "外部文案", "status": "ok", "resolution": "subtitles", "title": "合成标题", "titleSource": "douyin_open", "description": "真实简介", "author": "测试作者", "transcript": "第一行\n第二行", "sourceLayer": "douyin_public"}
	for k, v := range expected {
		if item[k] != v {
			t.Errorf("%s: %v != %v", k, item[k], v)
		}
	}
	metrics := item["metrics"].(map[string]any)
	if metrics["likes"] != int64(0) || metrics["views"] != nil || metrics["comments"] != int64(13) || *item["durationSec"].(*int64) != 4 {
		t.Fatal(item)
	}
	item, err = simulateDy(t, dyTestURL+"?source=ignored", false, dyStep{dyTestEndpoint, 200, dyTestOK})
	if err != nil || item["title"] != "合成标题" || item["resolution"] != "metadata" || item["pageStatus"] != "not_requested" || item["transcript"] != nil {
		t.Fatal(item, err)
	}
}

func TestDouyinPageOutcomes(t *testing.T) {
	for _, c := range []struct {
		name                              string
		code                              int
		body, page, stage, title, caption string
	}{
		{"generic", 200, dyTestGeneric, "generic", "located", "", ""},
		{"missing", 200, "  ", "empty", "located", "", ""},
		{"oversized", 200, strings.Repeat("a", douyinPageLimit+1), "oversized", "located", "", ""},
		{"restricted", 200, "请完成验证 <meta property='og:title' content='标题'>", "restricted", "located", "", ""},
		{"httpRestricted", 429, "no", "restricted", "located", "", ""},
		{"network", 0, "", "network", "located", "", ""},
		{"notFound", 404, "", "unavailable", "located", "", ""},
		{"failedBusiness", 200, `{"status_code":7,"data":{"aweme_id":"` + dyTestID + `","desc":"不可用","transcript":"不可用"}}`, "unavailable", "located", "", ""},
		{"failedBusinessString", 200, `{"err_no":"9","aweme_id":"` + dyTestID + `","transcript":"不可用"}`, "unavailable", "located", "", ""},
		{"otherBusiness", 200, `{"error_code":1,"aweme_id":"` + dyTestID + `","desc":"不可用"}`, "unavailable", "located", "", ""},
		{"unrelated", 200, `<script>{"status_code":3}</script><meta content="页面 &amp; 标题 - 抖音" property="og:title">`, "public", "metadata", "页面 & 标题", ""},
		{"recommendation", 200, `{"aweme_id":7123456789123456780,"desc":"其他视频"}`, "generic", "located", "", ""},
		{"mismatch", 200, `<meta property='og:url' content='https://www.douyin.com/video/7123456789123456780'><meta property="og:title" content="错配">`, "mismatch", "located", "", ""},
		{"captionsOnly", 200, `{"status_code":0,"aweme_id":"` + dyTestID + `","transcript":"仅字幕"}`, "public", "subtitles", "", "仅字幕"},
		{"metricsOnly", 200, `<script>window._ROUTER_DATA = {"awemeId":"` + dyTestID + `","statistics":{"digg_count":0}};</script>`, "public", "metadata", "", ""},
		{"jsonLD", 200, `<script type="application/ld+json">{"@type":"VideoObject","url":"` + dyTestURL + `","name":"合成测试"}</script>`, "public", "metadata", "合成测试", ""},
	} {
		t.Run(c.name, func(t *testing.T) {
			item, err := simulateDy(t, "未核实 "+dyTestURL, true, dyStep{dyTestEndpoint, 200, dyTestMissing}, dyStep{dyTestURL, c.code, c.body})
			if err != nil || item["pageStatus"] != c.page || item["resolution"] != c.stage || item["title"] != c.title || item["itemId"] != dyTestID || item["shareTitle"] != "未核实" || item["transcript"] != strPtrOrNil(c.caption) {
				t.Fatal(item, err)
			}
		})
	}
}

func TestDouyinOfficialTitle(t *testing.T) {
	for _, c := range []struct {
		name                string
		code                int
		body, status, stage string
		allowPage           bool
	}{
		{"official", 200, dyTestOK, "ok", "metadata", true},
		{"nonpublic", 200, `{"err_no":28003004,"data":{"video_title":"非公开"}}`, "nonpublic", "located", false},
		{"nonpublicString", 200, `{"err_no":"28003004","data":{"video_title":42}}`, "nonpublic", "located", false},
		{"nonzeroMalformedData", 200, `{"err_no":28001007,"data":[]}`, "rejected", "located", false},
		{"invalidStatus", 200, `{"err_no":false,"data":{"video_title":"不可用"}}`, "rejected", "located", false},
		{"nonzero", 200, `{"err_no":28001007,"data":{"video_title":"业务失败"}}`, "rejected", "located", false},
		{"noCode", 200, `{"data":{"video_title":"不可用"}}`, "invalid", "located", true},
		{"empty", 200, dyTestMissing, "missing", "located", true},
		{"generic", 200, `{"err_no":0,"data":{"video_title":"记录美好生活"}}`, "missing", "located", true},
		{"badTitle", 200, `{"err_no":0,"data":{"video_title":"<iframe>"}}`, "missing", "located", true},
		{"missingFields", 200, `{"err_no":0,"data":{"video_title":123}}`, "invalid", "located", true},
		{"gate", 200, "请完成验证", "restricted", "located", false},
		{"oversized", 200, strings.Repeat("a", douyinTitleLimit+1), "oversized", "located", false},
		{"restricted", 403, "", "restricted", "located", false},
		{"rateLimit", 429, "", "restricted", "located", false},
		{"network", 0, "", "network", "located", true},
		{"failed", 503, "", "unavailable", "located", true},
		{"redirect", 302, "https://example.invalid/", "restricted", "located", false},
	} {
		t.Run(c.name, func(t *testing.T) {
			steps := []dyStep{{dyTestEndpoint, c.code, c.body}}
			if c.allowPage {
				steps = append(steps, dyStep{dyTestURL, 200, dyTestGeneric})
			}
			item, err := simulateDy(t, dyTestURL, true, steps...)
			if err != nil || item["itemId"] != dyTestID || item["titleStatus"] != c.status || item["resolution"] != c.stage || item["transcript"] != nil || item["status"] != "partial" || (item["title"] != "") != (c.status == "ok") {
				t.Fatal(item, err)
			}
		})
	}
}

func TestDouyinStrictRoutes(t *testing.T) {
	for _, raw := range []string{"http://v.douyin.com/abcd/", "https://v.douyin.com.evil.invalid/file", "https://douyin.com:443/video/" + dyTestID, "https://u:p@www.douyin.com/video/" + dyTestID, "https://douyin.com@127.0.0.1/private", "https://open.douyin.com/file", "https://www.douyin.com/video/123", "https://www.douyin.com/video/%37" + dyTestID[1:], "https://www.douyin.com/user/abc", "www.douyin.com/video/" + dyTestID, "https://example.invalid/a，" + dyTestURL, "https://example.invalid/a　" + dyTestShort, "https://example.invalid/x?url=" + dyTestShort, dyTestURL + "，https://example.invalid/a", dyTestShort + dyTestURL} {
		if !IsDouyinShare(raw) {
			t.Errorf("not routed: %s", raw)
		}
		if _, err := simulateDy(t, raw, true); err == nil {
			t.Errorf("must reject %s", raw)
		}
	}
	for _, link := range []string{"http://www.douyin.com/video/" + dyTestID, "https://www.douyin.com:9443/video/" + dyTestID, "https://attacker.invalid/", "//127.0.0.1/", "https://[::1]/v", "https://douyin.com@attacker.invalid/x", "https://v.douyin.com/../path/", "https://open.douyin.com/api/", "/verify/code", "https://www.douyin.com/user/123"} {
		if _, err := simulateDy(t, dyTestShort, true, dyStep{dyTestShort, 302, link}); err == nil {
			t.Errorf("accepted redirect %s", link)
		}
	}
	if _, err := simulateDy(t, dyTestURL, true, dyStep{dyTestEndpoint, 200, dyTestOK}, dyStep{dyTestURL, 302, "https://www.douyin.com/video/7123456789123456781"}); err == nil {
		t.Fatal("changed work")
	}
	loop := dyStep{dyTestShort, 302, dyTestShort}
	if _, err := simulateDy(t, dyTestShort, true, loop, loop, loop, loop); err == nil {
		t.Fatal("redirect loop")
	}
	item, err := simulateDy(t, dyTestShort, true, dyStep{dyTestShort, 302, "https://www.douyin.com/login"})
	if err != nil || item["resolution"] != "unresolved" || item["pageStatus"] != "restricted" {
		t.Fatal(item, err)
	}
	if IsDouyinShare("https://b23.tv/abcdef") || ParseShare("https://youtu.be/abcdef")["platform"] != "youtube" {
		t.Fatal("other platform changed")
	}
}

func TestDouyinAddressPolicy(t *testing.T) {
	for _, ip := range []string{"0.0.0.0", "127.0.0.1", "10.0.0.8", "169.254.169.254", "100.64.0.1", "192.168.1.9", "224.0.0.1", "172.17.0.2", "198.18.1.5", "192.0.2.2", "::1", "::ffff:127.0.0.1", "fc00::1", "fe80::1", "64:ff9b::7f00:1", "2001:db8::1", "2002:7f00:1::1"} {
		if publicDouyinAddress(netip.MustParseAddr(ip)) {
			t.Errorf("accepted %s", ip)
		}
	}
	for _, ip := range []string{"1.1.1.1", "2606:4700:4700::1111"} {
		if !publicDouyinAddress(netip.MustParseAddr(ip)) {
			t.Errorf("rejected public %s", ip)
		}
	}
}

func TestDouyinOfficialShareRedirect(t *testing.T) {
	const share = "https://www.iesdouyin.com/share/video/" + dyTestID
	for _, location := range []string{share, share + "/?tracking=not-forwarded#fragment"} {
		item, err := simulateDy(t, dyTestShort, true, dyStep{dyTestShort, 302, location}, dyStep{dyTestEndpoint, 200, dyTestOK}, dyStep{dyTestURL, 200, dyTestGeneric})
		if err != nil || item["canonicalUrl"] != dyTestURL || item["itemId"] != dyTestID || item["title"] != "合成标题" || item["resolution"] != "metadata" || item["transcript"] != nil {
			t.Fatal(item, err)
		}
	}
	for _, location := range []string{
		"https://www.iesdouyin.com/share/user/" + dyTestID,
		"https://www.iesdouyin.com/share/video/abc",
		"https://www.iesdouyin.com/share/video/%37" + dyTestID[1:],
		"http://www.iesdouyin.com/share/video/" + dyTestID,
		"https://www.iesdouyin.com.invalid/share/video/" + dyTestID,
		"https://iesdouyin.com/share/video/" + dyTestID,
		"https://www.iesdouyin.com:443/share/video/" + dyTestID,
		"https://u:p@www.iesdouyin.com/share/video/" + dyTestID,
		share + "/other", share + "/../" + dyTestID,
	} {
		if _, err := simulateDy(t, dyTestShort, true, dyStep{dyTestShort, 302, location}); err == nil {
			t.Fatalf("unsafe first hop: %s", location)
		}
	}
}
