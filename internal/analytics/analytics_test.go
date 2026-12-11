package analytics

import (
	"testing"
	"time"

	"mediadesk-go/internal/store"
)

func newTestService(t *testing.T) (*Service, string) {
	t.Helper()
	workspace := t.TempDir()
	st, err := store.Open(workspace)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st.Close() })
	return New(st), workspace
}

func noon(y int, m time.Month, d int) time.Time {
	return time.Date(y, m, d, 12, 0, 0, 0, time.Local)
}

func insertChannel(t *testing.T, svc *Service, platform, handle string) string {
	t.Helper()
	id := newUUIDString()
	now := store.NowISO()
	_, err := svc.Store.DB.Exec(
		`INSERT INTO channel_accounts (id, account_id, platform, handle_name, platform_uid, profile_url, followers, total_reads, total_plays, diagnosis_json, last_synced_at, created_at, updated_at, auth_mode, avatar_url, oauth_expires_at, total_likes)
		 VALUES (?, NULL, ?, ?, NULL, NULL, NULL, NULL, NULL, NULL, NULL, ?, ?, 'portal_manual', NULL, NULL, NULL)`,
		id, platform, handle, now, now)
	if err != nil {
		t.Fatal(err)
	}
	return id
}

var douyinRows = []map[string]any{
	{"id": "111", "title": "第一条", "url": "https://www.douyin.com/video/111", "publishedAt": "2026-01-01T00:00:00.000Z", "views": float64(1000), "likes": float64(100), "comments": float64(10), "favorites": float64(20), "shares": float64(5), "extra": map[string]any{}},
	{"id": "222", "title": "第二条", "url": "https://www.douyin.com/video/222", "publishedAt": "2026-01-02T00:00:00.000Z", "views": float64(2000), "likes": float64(200), "comments": float64(20), "favorites": float64(40), "shares": float64(10), "extra": map[string]any{}},
}

func TestSaveCollectedWorksAndSnapshots(t *testing.T) {
	svc, _ := newTestService(t)
	channelID := insertChannel(t, svc, "douyin", "采集测试号")
	followers := int64(12345)
	count, plays, err := svc.SaveCollectedChannelWorks(channelID, douyinRows, &followers, nil, noon(2026, 1, 3))
	if err != nil {
		t.Fatal(err)
	}
	if count != 2 || plays == nil || *plays != 3000 {
		t.Fatalf("count=%d plays=%v", count, plays)
	}
	works, err := svc.ListChannelWorks(channelID, 100)
	if err != nil || len(works) != 2 {
		t.Fatalf("works=%v err=%v", works, err)
	}
	var first *ChannelWork
	for i := range works {
		if works[i].PlatformItemID != nil && *works[i].PlatformItemID == "111" {
			first = &works[i]
		}
	}
	if first == nil || first.Collects == nil || *first.Collects != 20 {
		t.Fatalf("favorites->collects mapping wrong: %+v", first)
	}
	snaps, err := svc.ListWorkMetricSnapshots(channelID, "111")
	if err != nil || len(snaps) != 1 || snaps[0].StatDate != "2026-01-03" {
		t.Fatalf("snapshots=%v err=%v", snaps, err)
	}

	// re-collect updates metrics and deactivates removed works
	updated := []map[string]any{{"id": "111", "title": "第一条", "url": "https://www.douyin.com/video/111", "publishedAt": "2026-01-01T00:00:00.000Z", "views": float64(1500), "likes": float64(150), "extra": map[string]any{}}}
	if _, _, err := svc.SaveCollectedChannelWorks(channelID, updated, nil, nil, noon(2026, 1, 4)); err != nil {
		t.Fatal(err)
	}
	works, _ = svc.ListChannelWorks(channelID, 100)
	if len(works) != 1 || works[0].Views == nil || *works[0].Views != 1500 {
		t.Fatalf("after update works=%+v", works)
	}

	// duplicate batch rejected, old data intact, error recorded
	if _, _, err := svc.SaveCollectedChannelWorks(channelID, []map[string]any{douyinRows[0], douyinRows[0]}, nil, nil, noon(2026, 1, 5)); err == nil {
		t.Fatal("duplicate batch must be rejected")
	}
	works, _ = svc.ListChannelWorks(channelID, 100)
	if len(works) != 1 || *works[0].Views != 1500 {
		t.Fatalf("data damaged after rejected batch: %+v", works)
	}
	if svc.GetCollectionState(channelID).Error == "" {
		t.Fatal("collection error state not recorded")
	}
}

func TestSyntheticIDAndBilibiliUID(t *testing.T) {
	svc, _ := newTestService(t)
	channelsID := insertChannel(t, svc, "channels", "视频号测试号")
	row := map[string]any{"id": nil, "title": "视频号作品", "url": nil, "publishedAt": nil, "views": float64(10), "likes": float64(1), "comments": float64(0), "shares": float64(0), "extra": map[string]any{}}
	if _, _, err := svc.SaveCollectedChannelWorks(channelsID, []map[string]any{row}, nil, nil, noon(2026, 1, 2)); err != nil {
		t.Fatal(err)
	}
	row2 := map[string]any{"id": nil, "title": "视频号作品", "url": nil, "publishedAt": nil, "views": float64(12), "likes": float64(1), "comments": float64(0), "shares": float64(0), "extra": map[string]any{}}
	if _, _, err := svc.SaveCollectedChannelWorks(channelsID, []map[string]any{row2}, nil, nil, noon(2026, 1, 3)); err != nil {
		t.Fatal(err)
	}
	works, _ := svc.ListChannelWorks(channelsID, 100)
	if len(works) != 1 || works[0].PlatformItemID == nil || (*works[0].PlatformItemID)[:2] != "h:" {
		t.Fatalf("synthetic id works=%+v", works)
	}

	biliID := insertChannel(t, svc, "bilibili", "B站测试号")
	uid := "12345"
	brow := []map[string]any{{"id": "BV1xx411c7mD", "title": "B站作品", "url": "https://www.bilibili.com/video/BV1xx411c7mD/", "publishedAt": "2026-01-01T00:00:00.000Z", "views": float64(100), "likes": float64(10), "extra": map[string]any{}}}
	if _, _, err := svc.SaveCollectedChannelWorks(biliID, brow, nil, &uid, noon(2026, 1, 2)); err != nil {
		t.Fatal(err)
	}
	wrong := "99999"
	if _, _, err := svc.SaveCollectedChannelWorks(biliID, brow, nil, &wrong, noon(2026, 1, 3)); err == nil {
		t.Fatal("mismatched bilibili uid must be rejected")
	}
}

func TestFollowersBackfillAndLiveProtection(t *testing.T) {
	svc, _ := newTestService(t)
	channelID := insertChannel(t, svc, "bilibili", "粉丝测试号")
	net50, net70 := int64(50), int64(70)
	todayNet := int64(100)
	totalDec31 := int64(9999)
	result := FollowerCollectResult{
		Total:    1300,
		TodayNet: &todayNet,
		History: []FollowerHistoryEntry{
			{Day: "2026-01-02", Net: &net50},
			{Day: "2026-01-01", Net: &net70},
			{Day: "2025-12-31", Total: &totalDec31},
		},
	}
	backfilled, today, err := svc.SaveFollowersDaily(channelID, result, noon(2026, 1, 3))
	if err != nil {
		t.Fatal(err)
	}
	if today != "2026-01-03" || backfilled != 3 {
		t.Fatalf("today=%s backfilled=%d", today, backfilled)
	}
	daily, _ := svc.ListFollowersDaily(channelID, 10)
	byDay := map[string]FollowersDaily{}
	for _, d := range daily {
		byDay[d.Day] = d
	}
	if byDay["2026-01-02"].Total != 1200 || byDay["2026-01-01"].Total != 1150 {
		t.Fatalf("backfill totals wrong: %+v", byDay)
	}
	if byDay["2026-01-01"].Gain == nil || *byDay["2026-01-01"].Gain != 70 {
		t.Fatalf("net->gain wrong: %+v", byDay["2026-01-01"])
	}
	// later backfill must not overwrite the live day
	later := FollowerCollectResult{Total: 1400, History: []FollowerHistoryEntry{{Day: "2026-01-01", Total: int64Ptr(1)}}}
	if _, _, err := svc.SaveFollowersDaily(channelID, later, noon(2026, 1, 4)); err != nil {
		t.Fatal(err)
	}
	daily, _ = svc.ListFollowersDaily(channelID, 10)
	for _, d := range daily {
		if d.Day == "2026-01-03" && d.Source != "live" {
			t.Fatalf("live day overwritten: %+v", d)
		}
	}
}

func int64Ptr(v int64) *int64 { return &v }

func TestWorkReviewSameAge(t *testing.T) {
	svc, _ := newTestService(t)
	channelID := insertChannel(t, svc, "douyin", "复盘测试号")
	oldWork := map[string]any{"id": "old1", "title": "上一条", "url": "https://www.douyin.com/video/9001", "publishedAt": noon(2025, 12, 20).UTC().Format("2006-01-02T15:04:05.000Z"), "views": float64(200), "likes": float64(20), "comments": float64(2), "favorites": float64(5), "shares": float64(1), "extra": map[string]any{}}
	newWork := map[string]any{"id": "new1", "title": "这一条", "url": "https://www.douyin.com/video/9002", "publishedAt": noon(2026, 1, 1).UTC().Format("2006-01-02T15:04:05.000Z"), "views": float64(100), "likes": float64(10), "extra": map[string]any{}}
	if _, _, err := svc.SaveCollectedChannelWorks(channelID, []map[string]any{oldWork}, nil, nil, noon(2025, 12, 27)); err != nil {
		t.Fatal(err)
	}
	if _, _, err := svc.SaveCollectedChannelWorks(channelID, []map[string]any{oldWork, newWork}, nil, nil, noon(2026, 1, 1)); err != nil {
		t.Fatal(err)
	}
	boosted := map[string]any{"id": "new1", "title": "这一条", "url": "https://www.douyin.com/video/9002", "publishedAt": noon(2026, 1, 1).UTC().Format("2006-01-02T15:04:05.000Z"), "views": float64(350), "likes": float64(40), "extra": map[string]any{}}
	if _, _, err := svc.SaveCollectedChannelWorks(channelID, []map[string]any{oldWork, boosted}, nil, nil, noon(2026, 1, 8)); err != nil {
		t.Fatal(err)
	}
	review, err := svc.GetWorkReview(channelID, "new1", 7)
	if err != nil {
		t.Fatal(err)
	}
	if review.Current == nil || review.Current.Views != 350 {
		t.Fatalf("current=%+v", review.Current)
	}
	if review.Previous == nil || review.Previous.PlatformItemID != "old1" || review.Previous.Metrics.Views != 200 {
		t.Fatalf("previous=%+v", review.Previous)
	}
	text := BuildWorkReviewText(review)
	if text == "" {
		t.Fatal("empty review text")
	}
}

func TestDueListAndFeishuCard(t *testing.T) {
	svc, _ := newTestService(t)
	channelID := insertChannel(t, svc, "channels", "到期测试号")
	now := noon(2026, 1, 10)
	due, err := svc.GetCollectionDueList(now)
	if err != nil {
		t.Fatal(err)
	}
	found := false
	for _, d := range due {
		if d.ChannelAccountID == channelID {
			found = true
		}
	}
	if !found {
		t.Fatal("fresh channel must be due")
	}

	card := FeishuCard("📈 发布复盘｜这一条\n全平台播放 350\n抖音：已发布（视频号同步） https://www.douyin.com/video/1", now)
	header, _ := card["header"].(map[string]any)
	if header["template"] != "purple" {
		t.Fatalf("card header = %v", header)
	}
	if IsFeishuWebhook("http://evil.example.com/x") {
		t.Fatal("non-feishu webhook accepted")
	}
	sent, _ := NotifyFeishu("测试", "http://127.0.0.1:9/x")
	if sent {
		t.Fatal("invalid webhook must not send")
	}
}
