package api

import (
	"errors"
	"fmt"
	"io"
	"mediadesk-go/internal/store"
	"net/http"
	"strings"
	"testing"
	"time"
)

type connectStub func(*http.Request) (*http.Response, error)

func (fn connectStub) RoundTrip(r *http.Request) (*http.Response, error) { return fn(r) }
func channelStub(t *testing.T, fn func(*http.Request) (string, error)) {
	t.Helper()
	prior := http.DefaultTransport
	oldCache := globalWechatTokenCache
	globalWechatTokenCache = &wechatTokenCache{}
	http.DefaultTransport = connectStub(func(r *http.Request) (*http.Response, error) {
		body, err := fn(r)
		if err != nil {
			return nil, err
		}
		return &http.Response{StatusCode: 200, Header: http.Header{}, Body: io.NopCloser(strings.NewReader(body)), Request: r}, nil
	})
	t.Cleanup(func() { http.DefaultTransport = prior; globalWechatTokenCache = oldCache })
}

func TestChannelConnectNoFalseLocalState(t *testing.T) {
	h, _ := newTestServer(t)
	const method = "publish.saveWechatConfig"
	save := func(id, secret string) bool {
		return call(t, h, method, map[string]any{"appId": id, "appSecret": secret}).OK
	}
	if save("", "") || save("wx1111111111111111", "") {
		t.Error("empty config accepted")
	}
	if !save("wx1111111111111111", "mock") || !save("wx1111111111111111", "") {
		t.Fatal("same id should reuse configured secret")
	}
	if save("wx2222222222222222", "") {
		t.Error("same secret could be used for another id")
	}
	got := mustData(t, call(t, h, "publish.wechatInfo"))
	if got["secretConfigured"] != true || got["appIdMasked"] != "wx1111****1111" {
		t.Error("incomplete input overwrote a complete config")
	}
}
func TestChannelConnectCredentialIsolation(t *testing.T) {
	requests := 0
	channelStub(t, func(r *http.Request) (string, error) {
		requests++
		if r.URL.Query().Get("secret") == "offline-secret" {
			return "", errors.New("offline")
		}
		return fmt.Sprintf("{\"access_token\":\"fake-%d\",\"expires_in\":7200}", requests), nil
	})
	s := &Server{}
	for i, v := range []struct {
		id, key string
		want    string
	}{{"A", "mock1", "fake-1"}, {"A", "mock1", "fake-1"}, {"B", "mock1", "fake-2"}, {"B", "mock2", "fake-3"}} {
		got, err := s.wechatAccessToken(v.id, v.key, globalWechatTokenCache)
		if err != nil || got != v.want {
			t.Errorf("credential mix-up at call %d", i)
		}
	}
	if _, err := s.wechatAccessToken("A", "offline-secret", nil); err == nil || strings.Contains(err.Error(), "offline-secret") {
		t.Error("credential leaked in request error or error swallowed")
	}
}
func TestChannelConnectCumulativeAndSwitch(t *testing.T) {
	h, _ := newTestServer(t)
	date := store.LocalDateString(time.Now().In(time.FixedZone("CST", 8*3600)).AddDate(0, 0, -1))
	missing := false
	channelStub(t, func(r *http.Request) (string, error) {
		switch r.URL.Path {
		case "/cgi-bin/token":
			if r.URL.Query().Get("secret") == "invalid" {
				return "{\"errcode\":40013,\"errmsg\":\"do not echo\"}", nil
			}
			return fmt.Sprintf("{\"access_token\":\"mock-%s\",\"expires_in\":7200}", r.URL.Query().Get("appid")), nil
		case "/datacube/getusercumulate":
			if missing {
				return "{\"list\":[{\"new_user\":12}]}", nil
			}
			count := 599
			if strings.HasSuffix(r.URL.Query().Get("access_token"), "2222") {
				count = 0
			}
			return fmt.Sprintf("{\"list\":[{\"ref_date\":\"%s\",\"cumulate_user\":%d}]}", date, count), nil
		default:
			return "", errors.New("unexpected request")
		}
	})
	a := map[string]any{"handleName": "合成一", "appId": "wx1111111111111111", "appSecret": "invalid"}
	if bad := call(t, h, "analytics.connectWechat", a); bad.OK || bad.Error == nil || strings.Contains(bad.Error.Message, "do not echo") {
		t.Error("unexpected failure response")
	}
	if got := call(t, h, "analytics.listChannels"); string(got.Data) != "[]" {
		t.Fatal("request failure created a channel")
	}
	if info := mustData(t, call(t, h, "publish.wechatInfo")); info["secretConfigured"] != false {
		t.Error("request failure replaced saved credentials")
	}
	a["appSecret"] = "test"
	saved := mustData(t, call(t, h, "analytics.connectWechat", a))
	account := saved["account"].(map[string]any)
	id := account["id"].(string)
	if account["authMode"] != "official_api" || account["followers"] != float64(599) || saved["snapshot"].(map[string]any)["statDate"] != date {
		t.Error("wrong date/count")
	}
	a["handleName"] = "另一个档案"
	if call(t, h, "analytics.connectWechat", a).OK {
		t.Error("silent rename through new account entry")
	}
	a["handleName"] = "合成一"
	again := mustData(t, call(t, h, "analytics.connectWechat", a))
	if again["account"].(map[string]any)["id"] != id {
		t.Error("duplicate account on retry")
	}
	mustData(t, call(t, h, "analytics.recordSnapshot", map[string]any{"channelAccountId": id, "followers": 640}))
	updated := mustData(t, call(t, h, "analytics.syncOfficial", id))
	if updated["account"].(map[string]any)["followers"] != float64(640) || updated["snapshot"].(map[string]any)["followers"] != float64(599) {
		t.Error("history replaced today or accumulation drifted")
	}
	missing = true
	if call(t, h, "analytics.syncOfficial", id).OK {
		t.Error("missing total treated as success")
	}
	missing = false
	b := map[string]any{"handleName": "合成二", "appId": "wx2222222222222222", "appSecret": "test"}
	if call(t, h, "analytics.connectWechat", b).OK {
		t.Error("overwrote other account without confirmation")
	}
	b["replaceConfig"] = true
	b["id"] = id
	if call(t, h, "analytics.connectWechat", b).OK {
		t.Error("reused another channel's history")
	}
	delete(b, "id")
	second := mustData(t, call(t, h, "analytics.connectWechat", b))["account"].(map[string]any)
	if second["id"] == id || second["followers"] != float64(0) {
		t.Error("zero or channel identity lost")
	}
	if call(t, h, "analytics.syncOfficial", id).OK {
		t.Error("sync used somebody else's stored credential")
	}
	mustData(t, call(t, h, "analytics.upsertChannel", map[string]any{"id": second["id"], "authMode": "manual"}))
	if call(t, h, "analytics.syncOfficial", second["id"]).OK {
		t.Error("disconnected channel still syncs")
	}
}
func TestChannelConnectProfileInput(t *testing.T) {
	if parseBilibiliUID("https://space.bilibili.com/8899/?from=123") != "8899" || parseBilibiliUID("https://example.invalid/8899") != "" || parseBilibiliUID("oops123") != "" {
		t.Error("profile id parser did not distinguish URLs")
	}
	h, _ := newTestServer(t)
	channelStub(t, func(r *http.Request) (string, error) {
		if r.URL.Query().Get("mid") == "8899" {
			return "{\"code\":0,\"data\":{\"card\":{\"name\":\"合成三\",\"fans\":0}}}", nil
		}
		return "{}", nil
	})
	if !call(t, h, "analytics.inspectProfile", map[string]any{"platform": "bilibili", "platformUid": "https://space.bilibili.com/8899"}).OK {
		t.Error("documented URL input rejected")
	}
	if call(t, h, "analytics.inspectProfile", map[string]any{"platform": "bilibili", "platformUid": "8877"}).OK {
		t.Error("empty data counted as success")
	}
}
