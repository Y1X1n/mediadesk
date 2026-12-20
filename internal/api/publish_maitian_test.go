package api

import (
	"bytes"
	"encoding/binary"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"mediadesk-go/internal/store"
)

func strp(s string) *string { return &s }

func TestBuildPublishJSONAndMarkdown(t *testing.T) {
	cover3x4 := "封面/cover-3x4.png"
	cover4x3 := "封面/cover-4x3.png"
	cover16x9 := "封面/cover-16x9.jpg"
	video := "成片.mp4"
	duration := 75
	input := PublishProjectBuildInput{
		ID: "folder-1", Name: "测试项目标题很长很长很长很长很长很长", Script: "  正文内容 ABC  ",
		Tags:  []string{"#工具", "效率", "工具", ""},
		Video: &video, DurationSec: &duration, Subtitle: strp("字幕.srt"),
		Schedule: normalizeSchedule(strp("2026-12-10 18:00")),
		Covers:   map[string]*string{"3x4": &cover3x4, "4x3": &cover4x3, "16x9": &cover16x9},
	}
	if input.Schedule == nil || *input.Schedule != "2026-12-10T18:00:00+08:00" {
		t.Fatalf("schedule: %v", input.Schedule)
	}
	out := buildPublishJSON(input)
	if out.Version != 1 || out.SourceBackup != "发布素材.md" {
		t.Fatalf("header: %+v", out)
	}
	if len(out.RequiredTags) != 2 || out.RequiredTags[0] != "工具" {
		t.Fatalf("tags dedup/hash-strip: %v", out.RequiredTags)
	}
	douyin, _ := out.Platforms["douyin"].(map[string]any)
	covers, _ := douyin["covers"].([]string)
	if len(covers) != 2 || covers[0] != cover4x3 || covers[1] != cover3x4 {
		t.Fatalf("douyin covers priority 4x3>3x4: %v", covers)
	}
	channels, _ := out.Platforms["channels"].(map[string]any)
	if st, _ := channels["shortTitle"].(string); len([]rune(st)) != 16 {
		t.Fatalf("shortTitle 16 runes: %q (%d)", st, len([]rune(st)))
	}
	xText, _ := out.Platforms["x"].(map[string]any)["text"].(string)
	if !strings.Contains(xText, "#工具 #效率") {
		t.Fatalf("x hashtags: %q", xText)
	}
	// 空 schedule 归一化为 nil，合法 ISO 原样保留
	if normalizeSchedule(strp("  ")) != nil {
		t.Fatal("empty schedule must be nil")
	}
	if v := normalizeSchedule(strp("2026-12-10T18:00:00+08:00")); v == nil || *v != "2026-12-10T18:00:00+08:00" {
		t.Fatalf("zoned schedule passthrough: %v", v)
	}
	md := buildPublishMarkdown(input)
	for _, section := range []string{"## 一、发布信息", "## 三、B站", "## 四、小红书", "## 五、抖音", "## 六、视频号", "## 七、YouTube", "## 八、X"} {
		if !strings.Contains(md, section) {
			t.Fatalf("markdown missing %s", section)
		}
	}
}

func mp4Box(typ string, payloadLen int) []byte {
	buf := new(bytes.Buffer)
	_ = binary.Write(buf, binary.BigEndian, uint32(8+payloadLen))
	buf.WriteString(typ)
	buf.Write(make([]byte, payloadLen))
	return buf.Bytes()
}

func TestAnalyzeMp4AtomsFaststart(t *testing.T) {
	fast := append(mp4Box("ftyp", 8), mp4Box("moov", 16)...)
	fast = append(fast, mp4Box("mdat", 16)...)
	check := analyzeMp4Atoms(fast)
	if !check.IsFaststart || check.MoovBeforeMdat {
		// IsFaststart 与 MoovBeforeMdat 同义（均为 moov 在 mdat 前）
		if !check.IsFaststart {
			t.Fatalf("expected faststart: %+v", check)
		}
	}
	slow := append(mp4Box("ftyp", 8), mp4Box("mdat", 16)...)
	slow = append(slow, mp4Box("moov", 16)...)
	check = analyzeMp4Atoms(slow)
	if check.IsFaststart {
		t.Fatalf("expected non-faststart: %+v", check)
	}
	// 64 位 size box
	buf := new(bytes.Buffer)
	_ = binary.Write(buf, binary.BigEndian, uint32(1))
	buf.WriteString("free")
	_ = binary.Write(buf, binary.BigEndian, uint64(24))
	buf.Write(make([]byte, 8))
	buf.Write(mp4Box("moov", 8))
	buf.Write(mp4Box("mdat", 8))
	check = analyzeMp4Atoms(buf.Bytes())
	if !check.IsFaststart {
		t.Fatalf("64-bit box faststart: %+v", check)
	}
}

func TestNormalizeCDPItem(t *testing.T) {
	raw := cdpItemRaw{
		PageURL: "https://www.douyin.com/video/12345", Title: "  测试标题 ", Author: "作者A",
		CoverURL: "https://img.example/c.jpg", Description: "简介",
		MetricsText:  "播放 1.2万 点赞 3456 评论 78 收藏 9 分享 2",
		DurationText: "01:30", PublishedText: "2026年12月10日",
		TranscriptText: strings.Repeat("字幕文本。", 20),
	}
	item := normalizeCDPItem(raw, "douyin", "https://fallback", "")
	if item["status"] != "ok" || item["itemId"] != "12345" {
		t.Fatalf("status/id: %v %v", item["status"], item["itemId"])
	}
	metrics, _ := item["metrics"].(map[string]any)
	if metrics["views"] != int64(12000) || metrics["likes"] != int64(3456) || metrics["collects"] != int64(9) {
		t.Fatalf("metrics: %v", metrics)
	}
	if item["durationSec"] != 90 {
		t.Fatalf("duration: %v", item["durationSec"])
	}
	if pub, _ := item["publishedAt"].(string); !strings.HasPrefix(pub, "2026-12-10") {
		t.Fatalf("published: %v", item["publishedAt"])
	}
	// youtube extra 兜底 + 短 transcript 丢弃（阈值 40）
	raw2 := cdpItemRaw{
		PageURL: "https://www.youtube.com/watch?v=abc123", Title: "YT",
		MetricsText: "", DurationText: "125",
		TranscriptText: "太短了",
		Extra:          map[string]string{"views": "98765", "likes": "4321"},
	}
	item2 := normalizeCDPItem(raw2, "youtube", "", "")
	m2, _ := item2["metrics"].(map[string]any)
	if m2["views"] != int64(98765) || m2["likes"] != int64(4321) {
		t.Fatalf("youtube extra metrics: %v", m2)
	}
	if item2["transcript"] != nil {
		t.Fatalf("short transcript must be dropped: %v", item2["transcript"])
	}
	if item2["status"] != "ok" {
		// title 非空且 likes 非空 → ok（与上游一致）
		t.Fatalf("youtube status: %v", item2["status"])
	}
}

func TestEpisodeReviewGenerateAndExportMaitian(t *testing.T) {
	workspace := t.TempDir()
	userData := t.TempDir()
	st, err := store.Open(workspace)
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	srv := &Server{Store: st, Secrets: store.NewSecrets(userData), UserDataDir: userData, Version: "test"}
	handler := srv.Handler()

	now := time.Now().UTC()
	published := now.Add(-1 * 24 * time.Hour).Format("2006-01-02T15:04:05.000Z")
	statDate := now.Add(24 * time.Hour).Format("2006-01-02") // 发布日次日零点 → days_since_publish = 1
	if _, err := st.DB.Exec(
		`INSERT INTO channel_accounts (id, account_id, platform, handle_name, platform_uid, profile_url, followers, total_reads, total_plays, diagnosis_json, last_synced_at, created_at, updated_at, auth_mode, avatar_url, oauth_expires_at, total_likes)
		 VALUES ('ch-rev-1', NULL, 'douyin', '复盘号', NULL, NULL, NULL, NULL, NULL, NULL, NULL, ?, ?, 'portal_manual', NULL, NULL, NULL)`,
		store.NowISO(), store.NowISO()); err != nil {
		t.Fatal(err)
	}
	if _, err := st.DB.Exec(
		`INSERT INTO channel_works (id, channel_account_id, platform_item_id, title, url, published_at, views, likes, collects, shares, comments, extra_json, collected_at, active, created_at, updated_at)
		 VALUES ('cw-rev-1', 'ch-rev-1', 'item-1', '复盘作品', NULL, ?, 1000, 100, 10, 5, 20, '{}', ?, 1, ?, ?)`,
		published, now.Format("2006-01-02T15:04:05.000Z"), store.NowISO(), store.NowISO()); err != nil {
		t.Fatal(err)
	}
	if _, err := st.DB.Exec(
		`INSERT INTO work_metric_snapshots (channel_account_id, platform_item_id, stat_date, views, likes, collects, shares, comments, extra_json, collected_at)
		 VALUES ('ch-rev-1', 'item-1', ?, 1000, 100, 10, 5, 20, '{}', ?)`,
		statDate, now.Format("2006-01-02T15:04:05.000Z")); err != nil {
		t.Fatal(err)
	}
	env := call(t, handler, "reviews.generate", map[string]any{"milestoneDay": 1.0})
	if !env.OK {
		t.Fatalf("reviews.generate: %+v", env.Error)
	}
	var review struct {
		MilestoneDay int `json:"milestoneDay"`
		Summary      struct {
			WorkCount  int   `json:"workCount"`
			TotalViews int64 `json:"totalViews"`
			Platforms  []struct {
				Platform       string   `json:"platform"`
				Views          int64    `json:"views"`
				EngagementRate *float64 `json:"engagementRate"`
			} `json:"platforms"`
		} `json:"summary"`
		AIInsight interface{} `json:"aiInsight"`
	}
	if err := json.Unmarshal(env.Data, &review); err != nil {
		t.Fatal(err)
	}
	if review.Summary.WorkCount != 1 || review.Summary.TotalViews != 1000 {
		t.Fatalf("summary: %+v", review.Summary)
	}
	if len(review.Summary.Platforms) != 1 || review.Summary.Platforms[0].Platform != "douyin" {
		t.Fatalf("platforms: %+v", review.Summary.Platforms)
	}
	// 互动率 = (100+20+5)/1000*100 = 12.5
	if er := review.Summary.Platforms[0].EngagementRate; er == nil || *er != 12.5 {
		t.Fatalf("engagement: %v", er)
	}
	if review.AIInsight != nil {
		t.Fatalf("AI nil 时 aiInsight 必须为 null，got %v", review.AIInsight)
	}
	env = call(t, handler, "reviews.list", map[string]any{})
	if !env.OK {
		t.Fatalf("reviews.list: %+v", env.Error)
	}
	var reviews []map[string]any
	_ = json.Unmarshal(env.Data, &reviews)
	if len(reviews) != 1 {
		t.Fatalf("reviews list=%d", len(reviews))
	}
	// 非法节点
	env = call(t, handler, "reviews.generate", map[string]any{"milestoneDay": 2.0})
	if env.OK {
		t.Fatal("milestone 2 must be rejected")
	}

	// 无视频项目导出麦田包：应有 warnings + publish.json/发布素材.md 落盘（无视频/无封面/无字幕）
	env = call(t, handler, "projects.create", map[string]any{"title": "导出测试项目"})
	if !env.OK {
		t.Fatalf("projects.create: %+v", env.Error)
	}
	var proj map[string]any
	_ = json.Unmarshal(env.Data, &proj)
	projID, _ := proj["id"].(string)
	env = call(t, handler, "publish.exportMaitian", map[string]any{"projectId": projID})
	if !env.OK {
		t.Fatalf("publish.exportMaitian: %+v", env.Error)
	}
	var exported struct {
		DirRelPath string   `json:"dirRelPath"`
		Files      []string `json:"files"`
		Warnings   []string `json:"warnings"`
		Publish    struct {
			Video *string `json:"video"`
			Name  string  `json:"name"`
		} `json:"publishJson"`
	}
	if err := json.Unmarshal(env.Data, &exported); err != nil {
		t.Fatal(err)
	}
	if exported.Publish.Video != nil || exported.Publish.Name != "导出测试项目" {
		t.Fatalf("publishJson: %+v", exported.Publish)
	}
	joined := strings.Join(exported.Warnings, "；")
	if !strings.Contains(joined, "未导入视频") || !strings.Contains(joined, "主稿为空") {
		t.Fatalf("warnings: %v", exported.Warnings)
	}
	if !strings.Contains(strings.Join(exported.Files, ","), "publish.json") {
		t.Fatalf("files: %v", exported.Files)
	}
	abs := filepath.Join(workspace, "projects")
	found := false
	_ = filepath.Walk(abs, func(path string, info os.FileInfo, err error) error {
		if err == nil && !info.IsDir() && info.Name() == "publish.json" {
			found = true
		}
		return nil
	})
	if !found {
		t.Fatal("publish.json not written under workspace/projects")
	}
}
