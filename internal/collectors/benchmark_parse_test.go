package collectors

import (
	"testing"
	"time"
)

func TestParseCompactNumberBenchmark(t *testing.T) {
	cases := []struct {
		in   any
		want int64
		ok   bool
	}{
		{"1.2万", 12000, true},
		{"3.4w", 34000, true},
		{"10万+", 100000, true},
		{"1,234", 1234, true},
		{"2.5亿", 250000000, true},
		{"1.5千", 1500, true},
		{float64(987.6), 988, true},
		{"—", 0, false},
		{"", 0, false},
		{nil, 0, false},
	}
	for _, tc := range cases {
		got := parseCompactNumber(tc.in)
		if !tc.ok {
			if got != nil {
				t.Fatalf("%v: expected nil got %d", tc.in, *got)
			}
			continue
		}
		if got == nil || *got != tc.want {
			t.Fatalf("%v: expected %d got %v", tc.in, tc.want, got)
		}
	}
}

func TestParseBenchmarkRelativeDate(t *testing.T) {
	now := time.Date(2026, 12, 10, 12, 0, 0, 0, time.UTC)
	cases := []struct{ in, want string }{
		{"刚刚", "2026-12-10"},
		{"3天前", "2026-12-07"},
		{"2小时前", "2026-12-10"},
		{"昨天 18:00", "2026-12-09"},
		{"前天", "2026-12-08"},
		{"2025-01-08", "2025-01-08"},
		{"1月8日", "2026-01-08"},
		{"3周前", "2026-11-19"},
	}
	for _, tc := range cases {
		got := parseBenchmarkRelativeDate(tc.in, now)
		if got == nil || (*got)[:10] != tc.want {
			t.Fatalf("%q: expected %s got %v", tc.in, tc.want, got)
		}
	}
	if got := parseBenchmarkRelativeDate("未知时间", now); got != nil {
		t.Fatalf("unknown must be nil, got %s", *got)
	}
}

func TestParseDouyinRawBenchmark(t *testing.T) {
	now := time.Date(2026, 12, 10, 12, 0, 0, 0, time.UTC)
	cover := "https://img.example/c.jpg"
	raw := douyinRawProfile{
		PageURL: "https://www.douyin.com/user/MS4wLjABAAAAtest", Nickname: " 抖音博主 ",
		Bio: "简介", AvatarURL: &cover, StatsText: "粉丝 12.3万 获赞 456万 IP属地：广东",
		RenderFollowers: float64(999999), RenderLikes: nil,
		Works: []douyinRawWork{
			{URL: "https://www.douyin.com/video/12345", Title: " 作品一 ", LikesText: "1.2万", CoverURL: &cover, PublishedText: "3天前"},
			{URL: "https://www.douyin.com/video/12346", Title: "作品二", LikesText: "", PublishedText: ""},
		},
	}
	profile, works := parseDouyinRaw(raw, now)
	if profile.Platform != "douyin" || profile.Name != "抖音博主" {
		t.Fatalf("profile: %+v", profile)
	}
	if profile.UID == nil || *profile.UID != "MS4wLjABAAAAtest" {
		t.Fatalf("uid: %v", profile.UID)
	}
	// RENDER_DATA 精确值优先于 statsText 标签解析
	if profile.Followers == nil || *profile.Followers != 999999 {
		t.Fatalf("followers render precedence: %v", profile.Followers)
	}
	if profile.TotalLikes == nil || *profile.TotalLikes != 4560000 {
		t.Fatalf("totalLikes from label: %v", profile.TotalLikes)
	}
	if profile.IPLocation == nil || *profile.IPLocation != "广东" {
		t.Fatalf("ip: %v", profile.IPLocation)
	}
	if len(works) != 2 || works[0].PlatformItemID == nil || *works[0].PlatformItemID != "12345" {
		t.Fatalf("works: %+v", works)
	}
	if works[0].Likes == nil || *works[0].Likes != 12000 {
		t.Fatalf("likes: %v", works[0].Likes)
	}
	if works[0].PublishedAt == nil || (*works[0].PublishedAt)[:10] != "2026-12-07" {
		t.Fatalf("published: %v", works[0].PublishedAt)
	}
}

func TestParseXhsAndBilibiliBenchmark(t *testing.T) {
	now := time.Date(2026, 12, 10, 12, 0, 0, 0, time.UTC)
	xhsProfile, xhsWorks := parseXhsRaw(xhsRawProfile{
		PageURL: "https://www.xiaohongshu.com/user/profile/abc123", Nickname: "红薯号",
		StatsText: "粉丝 1万 获赞与收藏 20万", StateFans: float64(777777), StateLiked: nil,
		Works: []xhsRawWork{{URL: "https://www.xiaohongshu.com/explore/note999", Title: "笔记一", LikesText: "3.4w", PublishedText: "昨天"}},
	}, now)
	if xhsProfile.Followers == nil || *xhsProfile.Followers != 777777 {
		t.Fatalf("xhs stateFans precedence: %v", xhsProfile.Followers)
	}
	if xhsProfile.TotalLikes == nil || *xhsProfile.TotalLikes != 200000 {
		t.Fatalf("xhs totalLikes label: %v", xhsProfile.TotalLikes)
	}
	if len(xhsWorks) != 1 || xhsWorks[0].PlatformItemID == nil || *xhsWorks[0].PlatformItemID != "note999" {
		t.Fatalf("xhs works: %+v", xhsWorks)
	}

	biliProfile, biliWorks := parseBilibiliSpaceRaw(bilibiliSpaceRawProfile{
		PageURL: "https://space.bilibili.com/101010/video", Nickname: "B站号",
		StatsText: "粉丝 100 获赞 200",
		Works:     []bilibiliSpaceRawWork{{Bvid: "BV1xx411c7mD", Title: "视频一", ViewsText: "1.5万", CommentsText: "233", DurationText: "12:34", PublishedText: "2026-12-01"}},
	}, now)
	if biliProfile.UID == nil || *biliProfile.UID != "101010" {
		t.Fatalf("bili uid: %v", biliProfile.UID)
	}
	if len(biliWorks) != 1 || biliWorks[0].DurationSec == nil || *biliWorks[0].DurationSec != 754 {
		t.Fatalf("bili works: %+v", biliWorks)
	}
	if biliWorks[0].Views == nil || *biliWorks[0].Views != 15000 || biliWorks[0].Comments == nil || *biliWorks[0].Comments != 233 {
		t.Fatalf("bili metrics: %+v", biliWorks[0])
	}

	cardProfile, err := parseBilibiliCardJSON(map[string]any{
		"data": map[string]any{
			"card":          map[string]any{"mid": float64(101010), "name": "荷兰猪车车", "fans": float64(31), "face": "https://i0.hdslb.com/face.jpg", "sign": "签名"},
			"archive_count": float64(42),
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	if cardProfile.Name != "荷兰猪车车" || cardProfile.TotalWorks == nil || *cardProfile.TotalWorks != 42 {
		t.Fatalf("card: %+v", cardProfile)
	}
	works := parseBilibiliWorksJSON(map[string]any{
		"data": map[string]any{"list": map[string]any{"vlist": []any{
			map[string]any{"bvid": "BV1a", "title": "标题", "pic": "http://i/x.jpg", "created": float64(1700000000), "length": "03:25", "play": float64(121), "comment": float64(3)},
		}}},
	})
	if len(works) != 1 || works[0].DurationSec == nil || *works[0].DurationSec != 205 {
		t.Fatalf("bili api works: %+v", works)
	}
	if works[0].PublishedAt == nil || (*works[0].PublishedAt)[:4] != "2023" {
		t.Fatalf("bili created: %v", works[0].PublishedAt)
	}
}

func TestParseYoutubeInitialDataBenchmark(t *testing.T) {
	now := time.Date(2026, 12, 10, 12, 0, 0, 0, time.UTC)
	jsonData := `{
		"metadata": {"channelMetadataRenderer": {
			"title": "YT频道", "description": "频道简介",
			"avatar": {"thumbnails": [{"url": "https://img/a1.jpg"}, {"url": "https://img/a2.jpg"}]},
			"channelUrl": "https://www.youtube.com/channel/UCtest123"
		}},
		"header": {"content": "1.2万位订阅者"},
		"contents": [{"richItemRenderer": {"content": {"videoRenderer": {
			"videoId": "vid001", "title": {"runs": [{"text": "视频标题"}]},
			"thumbnail": {"thumbnails": [{"url": "https://img/t1.jpg"}]},
			"publishedTimeText": "3天前",
			"viewCountText": {"simpleText": "456万次观看"}
		}}}}]
	}`
	parsed := parseYoutubeInitialData(jsonData, now)
	if parsed.ChannelID == nil || *parsed.ChannelID != "UCtest123" {
		t.Fatalf("channelId: %v", parsed.ChannelID)
	}
	if parsed.Name != "YT频道" || parsed.AvatarURL == nil || *parsed.AvatarURL != "https://img/a2.jpg" {
		t.Fatalf("name/avatar: %+v", parsed)
	}
	if parsed.Subscribers == nil || *parsed.Subscribers != 12000 {
		t.Fatalf("subscribers: %v", parsed.Subscribers)
	}
	if len(parsed.Works) != 1 || parsed.Works[0].Title != "视频标题" {
		t.Fatalf("works: %+v", parsed.Works)
	}
	if parsed.Works[0].Views == nil || *parsed.Works[0].Views != 4560000 {
		t.Fatalf("views: %v", parsed.Works[0].Views)
	}
	if parsed.Works[0].PublishedAt == nil || (*parsed.Works[0].PublishedAt)[:10] != "2026-12-07" {
		t.Fatalf("published: %v", parsed.Works[0].PublishedAt)
	}
	// 新版频道页 lockupViewModel 形态（2026 实测结构）
	lockupJSON := `{
		"metadata": {"channelMetadataRenderer": {"title": "新版频道", "channelUrl": "https://www.youtube.com/channel/UCnew1"}},
		"contents": [{"richItemRenderer": {"content": {"lockupViewModel": {
			"contentId": "newvid01",
			"metadata": {"lockupMetadataViewModel": {"title": {"content": "新版视频标题"}}},
			"contentImage": {"thumbnailViewModel": {"image": {"sources": [{"url": "https://i.ytimg.com/vi/newvid01/hq720.jpg"}]}}}
		}}}}]
	}`
	parsed2 := parseYoutubeInitialData(lockupJSON, now)
	if len(parsed2.Works) != 1 || parsed2.Works[0].Title != "新版视频标题" {
		t.Fatalf("lockup works: %+v", parsed2.Works)
	}
	if parsed2.Works[0].CoverURL == nil || *parsed2.Works[0].CoverURL != "https://i.ytimg.com/vi/newvid01/hq720.jpg" {
		t.Fatalf("lockup cover: %v", parsed2.Works[0].CoverURL)
	}
	if got := parseBenchmarkRelativeDate("3 days ago", now); got == nil || (*got)[:10] != "2026-12-07" {
		t.Fatalf("english relative: %v", got)
	}
	// 坏 JSON 不 panic，空结果
	bad := parseYoutubeInitialData("{not json", now)
	if bad.ChannelID != nil || len(bad.Works) != 0 {
		t.Fatalf("bad json must be empty: %+v", bad)
	}
}
