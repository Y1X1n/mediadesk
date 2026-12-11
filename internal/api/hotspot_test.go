package api

import (
	"encoding/json"
	"strings"
	"testing"
	"time"

	"mediadesk-go/internal/store"
)

func TestHotspotParsers(t *testing.T) {
	// 知乎：target.url 提取 question 数字串，保精度（雪花级 id 不走 float64）
	zhihu := `{"data":[{"target":{"title":"问题一","url":"https://api.zhihu.com/questions/1234567890123456789","excerpt":"摘要一"},"detail_text":"热度 100 万"},{"target":{"title":"问题二","id":987654321,"excerpt":"摘要二"}}]}`
	entries, err := parseHotspotJSON("zhihu", []byte(zhihu))
	if err != nil {
		t.Fatal(err)
	}
	if len(entries) != 2 || entries[0].URL != "https://www.zhihu.com/question/1234567890123456789" {
		t.Fatalf("zhihu parse: %+v", entries)
	}
	if !strings.Contains(entries[0].Summary, "摘要一") || !strings.Contains(entries[0].Summary, "热度 100 万") {
		t.Fatalf("zhihu summary: %q", entries[0].Summary)
	}

	// 百度：cards[0].content[0].content 两层嵌套，isTop 跳过
	baidu := `{"data":{"cards":[{"content":[{"content":[{"word":"置顶词","isTop":true},{"word":"热搜一","url":"https://example.com/a","desc":"描述一","hotScore":999}]}]}]}}`
	entries, err = parseHotspotJSON("baidu", []byte(baidu))
	if err != nil {
		t.Fatal(err)
	}
	if len(entries) != 1 || entries[0].Title != "热搜一" || entries[0].URL != "https://example.com/a" {
		t.Fatalf("baidu parse: %+v", entries)
	}

	// 微博：is_ad 跳过，链接走 #词# 搜索
	weibo := `{"data":{"realtime":[{"word":"广告词","is_ad":1},{"word":"真实热搜","num":12345,"note":"备注"}]}}`
	entries, err = parseHotspotJSON("weibo", []byte(weibo))
	if err != nil {
		t.Fatal(err)
	}
	if len(entries) != 1 || entries[0].Title != "真实热搜" || !strings.Contains(entries[0].URL, "%23") {
		t.Fatalf("weibo parse: %+v", entries)
	}

	// 36氪：itemId 拼 newsflashes 链接，长摘要截断
	kr36 := `{"data":{"itemList":[{"templateMaterial":{"widgetTitle":"快讯一","itemId":456,"widgetContent":"短讯"}}]}}`
	entries, err = parseHotspotJSON("kr36", []byte(kr36))
	if err != nil {
		t.Fatal(err)
	}
	if len(entries) != 1 || entries[0].URL != "https://36kr.com/newsflashes/456" {
		t.Fatalf("kr36 parse: %+v", entries)
	}

	// B站热门：bvid 兜底链接
	bili := `{"data":{"list":[{"title":"视频一","bvid":"BV1xx411c7mD","desc":"","owner":{"name":"UP主一"},"stat":{"view":777}}]}}`
	entries, err = parseHotspotJSON("bilibili_popular", []byte(bili))
	if err != nil {
		t.Fatal(err)
	}
	if len(entries) != 1 || entries[0].URL != "https://www.bilibili.com/video/BV1xx411c7mD" {
		t.Fatalf("bilibili parse: %+v", entries)
	}

	// GitHub Trending HTML
	html := `<article class="Box-row"><h2><a href="/owner/repo-a">repo-a</a></h2><p>描述 A</p><span>1,234 stars today</span></article><article class="other"><h2><a href="/x/y">y</a></h2></article>`
	entries = parseGithubTrendingHTML(html)
	if len(entries) != 1 || entries[0].Title != "owner/repo-a" || !strings.Contains(entries[0].Summary, "stars today") {
		t.Fatalf("github parse: %+v", entries)
	}
}

func TestHotspotSourcesSeedAndItems(t *testing.T) {
	workspace := t.TempDir()
	userData := t.TempDir()
	st, err := store.Open(workspace)
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	srv := &Server{Store: st, Secrets: store.NewSecrets(userData), UserDataDir: userData, Version: "test"}
	handler := srv.Handler()

	env := call(t, handler, "hotspot.sources")
	if !env.OK {
		t.Fatalf("hotspot.sources: %+v", env.Error)
	}
	var sources []map[string]any
	if err := json.Unmarshal(env.Data, &sources); err != nil {
		t.Fatal(err)
	}
	if len(sources) != 14 {
		t.Fatalf("expected 14 hotspot sources, got %d", len(sources))
	}
	// 幂等：重复调用不重复建行，enabled 状态保留
	firstID, _ := sources[0]["id"].(string)
	env = call(t, handler, "hotspot.setEnabled", map[string]any{"id": firstID, "enabled": false})
	if !env.OK {
		t.Fatalf("hotspot.setEnabled: %+v", env.Error)
	}
	env = call(t, handler, "hotspot.sources")
	if !env.OK {
		t.Fatalf("hotspot.sources#2: %+v", env.Error)
	}
	sources = nil
	_ = json.Unmarshal(env.Data, &sources)
	if len(sources) != 14 {
		t.Fatalf("after re-seed expected 14, got %d", len(sources))
	}
	found := false
	for _, src := range sources {
		if src["id"] == firstID {
			found = true
			if src["enabled"] != false {
				t.Fatalf("enabled did not persist: %v", src["enabled"])
			}
		}
	}
	if !found {
		t.Fatal("toggled source missing after re-seed")
	}

	// items：空库返回空数组；手动塞一条后只按来源返回
	env = call(t, handler, "hotspot.items", map[string]any{"limit": 10})
	if !env.OK {
		t.Fatalf("hotspot.items: %+v", env.Error)
	}
	var items []map[string]any
	_ = json.Unmarshal(env.Data, &items)
	if len(items) != 0 {
		t.Fatalf("expected 0 items, got %d", len(items))
	}
	now := time.Now().UTC().Format("2006-01-02T15:04:05.000Z")
	if _, err := st.DB.Exec(
		`INSERT INTO news_items (id, feed_id, title, url, source_name, summary, category, published_at, fetched_at, is_bookmarked)
		 VALUES ('hs-item-1', ?, '热点标题', 'https://example.com/hot', '知乎热榜', '摘要', 'hotspot-zhihu', ?, ?, 0)`,
		firstID, now, now); err != nil {
		t.Fatal(err)
	}
	env = call(t, handler, "hotspot.items", map[string]any{"sourceKey": "zhihu"})
	if !env.OK {
		t.Fatalf("hotspot.items filtered: %+v", env.Error)
	}
	items = nil
	_ = json.Unmarshal(env.Data, &items)
	if len(items) != 1 || items[0]["title"] != "热点标题" {
		t.Fatalf("filtered items: %+v", items)
	}
	env = call(t, handler, "hotspot.items", map[string]any{"sourceKey": "weibo"})
	items = nil
	_ = json.Unmarshal(env.Data, &items)
	if len(items) != 0 {
		t.Fatalf("weibo filter must exclude zhihu item, got %d", len(items))
	}
}
