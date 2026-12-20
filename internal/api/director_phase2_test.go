package api

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"mediadesk-go/internal/store"
)

func TestDirectorLocatesTimestampWithoutTreatingMetadataAsEvidence(t *testing.T) {
	s := dashboardFixture(t)
	h := s.Handler()
	body := "\ufeffWEBVTT\r\n\r\nNOTE 自测原稿\r\n这句不算证据\r\n\r\n00:04.200 --> 00:06.000 position:5%\r\n第一句在这里开始。\r\n\r\n00:06.000 --> 00:08.150\r\n第二句推进后面内容。\r\n"
	cases := []struct {
		text, quote string
		start, end  float64
	}{
		{body, "第一句在这里开始。 第二句推进", 4200, 8150},
		{"1\n00:00:12,030 --> 00:00:14,200\n拍摄前先验证这一点。\n\n", "前先验证这一点", 12030, 14200},
	}
	for _, c := range cases {
		out := mustData(t, call(t, h, "director.locate", map[string]any{"text": c.text, "quote": c.quote}))
		if out["startMs"] != c.start || out["endMs"] != c.end || out["count"] != float64(1) {
			t.Fatal(out)
		}
	}
	plain := mustData(t, call(t, h, "director.locate", map[string]any{"text": "没有时间但这句话真的存在。", "quote": "这句话真的存在"}))
	if plain["count"] != float64(1) || plain["startMs"] != nil {
		t.Fatal(plain)
	}
	duplicate := mustData(t, call(t, h, "director.locate", map[string]any{"text": "同一句话出现两次。同一句话出现两次。", "quote": "同一句话出现两次"}))
	if duplicate["count"] != float64(2) || duplicate["startMs"] != nil {
		t.Fatal(duplicate)
	}
	for _, input := range []map[string]any{
		{"text": body, "quote": "00:04.200"},
		{"text": body, "quote": "这句不算证据"},
		{"text": "1\n00:00:06,300 --> 00:00:01,002\n内容真实出现了", "quote": "内容真实出现了"},
	} {
		if call(t, h, "director.locate", input).OK {
			t.Fatalf("invalid evidence passed: %v", input)
		}
	}
}

func TestDirectorFourPlatformsAndEligibleBenchmarkMedian(t *testing.T) {
	s := dashboardFixture(t)
	h := s.Handler()
	now := time.Now().UTC()
	old := now.Add(-10 * 24 * time.Hour).Format(time.RFC3339)
	for _, pair := range [][2]string{{"maker", "douyin"}, {"hidden", "douyin"}, {"other", "youtube"}} {
		_, err := s.Store.DB.Exec(`INSERT INTO tracked_creators(id,platform,name,created_at,updated_at) VALUES(?,?,?,?,?)`, pair[0], pair[1], pair[0], old, old)
		if err != nil {
			t.Fatal(err)
		}
	}
	for i, views := range []int{800, 900, 1000, 1100, 1200} {
		_, err := s.Store.DB.Exec(`INSERT INTO creator_works(id,creator_id,title,views,published_at,created_at,updated_at) VALUES(?,'maker','旧作品',?,?,?,?)`, string(rune('a'+i)), views, old, old, old)
		if err != nil {
			t.Fatal(err)
		}
	}
	for _, fixture := range []struct {
		id, creator, url string
		views            int
	}{
		{"fast", "maker", "https://www.douyin.com/video/900010", 5000},
		{"hidden-work", "hidden", "https://www.douyin.com/video/900011", 90000},
		{"foreign", "other", "https://www.youtube.com/watch?v=excluded", 99999},
	} {
		_, err := s.Store.DB.Exec(`INSERT INTO creator_works(id,creator_id,title,url,views,published_at,created_at,updated_at,transcript)
		     VALUES(?,?,'沙发收音对照',?,?,?,?,?,?)`, fixture.id, fixture.creator, fixture.url, fixture.views, now.Format(time.RFC3339), old, old, "这是跟踪作品自己保存的逐字稿，长度足够支持独立核对，不从其它素材条目拼接正文。")
		if err != nil {
			t.Fatal(err)
		}
	}
	mustData(t, call(t, h, "creators.setHidden", map[string]any{"id": "hidden", "hidden": true}))
	for _, link := range []string{"https://www.douyin.com/video/900010?utm_source=local", "https://weixin.qq.com/sph/localsample", "https://www.tiktok.com/@account/video/2", "https://x.com/studio/status/3", "https://x.com.evil.invalid/4", "https://mp.weixin.qq.com/s/test"} {
		_, _, err := s.upsertParsedRef(parsedRef{Source: "manual", Title: "沙发收音对照", URL: &link, ContentText: "这是补录的可引用逐字稿，不是标题。"})
		if err != nil {
			t.Fatal(err)
		}
	}
	out := call(t, h, "director.candidates", map[string]any{"keyword": "收音"})
	var got []directorCandidate
	if !out.OK || json.Unmarshal(out.Data, &got) != nil || len(got) != 4 {
		t.Fatalf("bad candidates: %s %+v", out.Data, out.Error)
	}
	if got[0].ID != "work:fast" || got[0].Multiple == nil || *got[0].Multiple != 5 || got[0].Baseline == nil || *got[0].Baseline != 1000 || got[0].Samples != 5 || got[0].Text == "" {
		t.Fatalf("incorrect baseline/merge: %+v", got[0])
	}
	if out = call(t, h, "director.candidates", map[string]any{"platform": "youtube"}); out.OK {
		t.Fatal("unsupported platform accepted")
	}
	doc := directorFixture()
	doc.References[0].URL = "https://www.youtube.com/watch?v=excluded"
	project := createProjectViaAPI(t, h, "编导平台校验")
	id := project["id"].(string)
	if call(t, h, "director.save", id, doc, "save").OK {
		t.Fatal("new unrelated source can be saved")
	}
	raw, _ := json.Marshal(doc)
	if _, err := s.Store.DB.Exec("INSERT INTO settings(key,value_json,updated_at) VALUES (?,?,?)", "director.sop."+id, raw, store.NowISO()); err != nil {
		t.Fatal(err)
	}
	doc.References[0].Why = "允许维护历史资料的备注"
	if !call(t, h, "director.save", id, doc, "save").OK {
		t.Fatal("historical link was stranded")
	}
}

func TestDirectorComparesIdeasBeforeChoosingAngle(t *testing.T) {
	var seen atomic.Bool
	httpModel := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		raw, _ := io.ReadAll(r.Body)
		seen.Store(true)
		if !strings.Contains(string(raw), "合成受众") {
			t.Error("model did not get user context")
		}
		if strings.Contains(string(raw), "机密门店主稿") {
			t.Error("pitch request leaked unrelated draft")
		}
		pitch := func(angle string) map[string]string {
			return map[string]string{"angle": angle, "hook": "先从观众遇到的麻烦讲起", "why": "让新手能验证这个问题", "proof": "补一份实拍记录", "risk": "实拍不成立就不要下结论", "keyword": "录音"}
		}
		body, _ := json.Marshal(map[string]any{"ideas": []any{pitch("比较两种收音距离"), pitch("复盘一次拍摄事故"), pitch("解释房间回声为什么大")}})
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(map[string]any{"choices": []any{map[string]any{"message": map[string]string{"content": string(body)}}}})
	}))
	defer httpModel.Close()
	// Reuse the same isolated provider scaffolding as the original evidence test.
	h, _ := newTestServer(t)
	setupDirectorFixtureModel(t, h, httpModel.URL)
	p := createProjectViaAPI(t, h, "比较拍法")
	id := p["id"].(string)
	doc := newDirector()
	doc.Topic = directorTopic{Question: "如何在家录音", Audience: "合成受众", Signal: "两段试音的记录"}
	doc.Draft = "机密门店主稿"
	directorSaveFixture(t, h, id, &doc, "save")
	if r := call(t, h, "director.generate", id, map[string]any{"kind": "ideas", "revision": doc.Revision}); r.OK || seen.Load() {
		t.Fatal("legacy generation sent input without confirming the destination")
	}
	if r := call(t, h, "director.generate", id, map[string]any{"kind": "ideas", "revision": doc.Revision, "destination": "different"}); r.OK || seen.Load() {
		t.Fatal("legacy generation sent input to an unconfirmed destination")
	}
	out := mustData(t, call(t, h, "director.generate", id, map[string]any{"kind": "ideas", "revision": doc.Revision, "destination": directorTestDestination(t, h, id)}))
	if ideas, ok := out["ideas"].([]any); !seen.Load() || !ok || len(ideas) != 3 {
		t.Fatal(out)
	}
	if view := mustData(t, call(t, h, "director.get", id)); view["topicReady"] != false {
		t.Fatal("unselected suggestion mutated the project")
	}
}
