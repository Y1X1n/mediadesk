package collectors

import (
	"context"
	"database/sql"
	"fmt"
	"log"
	"strings"
	"time"

	"mediadesk-go/internal/analytics"
	"mediadesk-go/internal/corpus"
)

var platformLabels = map[string]string{
	"douyin": "抖音", "channels": "视频号", "tiktok": "TikTok", "xiaohongshu": "小红书",
	"bilibili": "B站", "youtube": "YouTube", "x": "X",
}

func (s *Service) runDueCollections(ctx context.Context) {
	dueList, err := s.Analytics.GetCollectionDueList(time.Now())
	if err != nil {
		log.Printf("调度到期清单读取失败: %v", err)
		return
	}
	for _, due := range dueList {
		if ctx.Err() != nil {
			return
		}
		if !corpus.IsPlatform(due.Platform) {
			continue
		}
		url := PlatformURLs[due.Platform]
		if url == "" {
			continue
		}
		// Background collection only rides on the already-open portal Chrome
		// window (same persistent login profile); it never launches a new
		// browser or headless profile on its own.
		driver := s.portalDriverIfLive(due.Platform)
		if driver == nil {
			continue
		}
		key := s.lockKeyFor(due.Platform, due.ChannelAccountID)
		if !s.tryLock(key) {
			continue
		}
		func() {
			defer s.unlock(key)
			if err := driver.OpenTarget(ctx, url); err != nil {
				log.Printf("调度采集打开页面失败 %s %s: %v", due.Platform, due.HandleName, err)
				s.Analytics.RecordChannelCollectionError(due.ChannelAccountID, err)
				return
			}
			if !HasPlatformSession(due.Platform, s.PlatformLoginCookies(ctx, due.Platform)) {
				log.Printf("调度采集跳过：未登录 %s %s", due.Platform, due.HandleName)
				return
			}
			target := Target{Kind: "channel", ID: due.ChannelAccountID, Platform: due.Platform, Mode: due.Platform, URL: url}
			target.Origin, target.ExpectedPath = splitOriginPath(url)
			var platUID, profURL sql.NullString
			_ = s.Store.DB.QueryRow(
				`SELECT platform_uid, profile_url FROM channel_accounts WHERE id = ?`, due.ChannelAccountID).
				Scan(&platUID, &profURL)
			if platUID.Valid {
				target.PlatformUID = platUID.String
			}
			if due.Platform == "youtube" && target.PlatformUID != "" {
				target.URL = "https://studio.youtube.com/channel/" + target.PlatformUID + "/videos/upload"
				target.Origin, target.ExpectedPath = splitOriginPath(target.URL)
			}
			if due.Platform == "x" {
				if profURL.Valid && profURL.String != "" {
					target.URL = profURL.String
					target.XReady = true
					target.Origin, target.ExpectedPath = splitOriginPath(target.URL)
				} else if target.PlatformUID != "" {
					target.URL = "https://x.com/" + strings.TrimPrefix(target.PlatformUID, "@")
					target.XReady = true
					target.Origin, target.ExpectedPath = splitOriginPath(target.URL)
				}
			}
			result, err := s.captureWithDriver(ctx, driver, target)
			if err != nil {
				log.Printf("调度采集失败 %s: %v", due.HandleName, err)
				s.Analytics.RecordChannelCollectionError(due.ChannelAccountID, err)
				return
			}
			count := len(result.Rows)
			followersPtr := result.Followers
			webhook := s.feishuWebhook()
			if webhook != "" {
				text := fmt.Sprintf("✅ 采集完成｜%s %s\n作品 %d 条", platformLabels[due.Platform], due.HandleName, count)
				if followersPtr != nil {
					text += fmt.Sprintf("｜粉丝 %d", *followersPtr)
				}
				analytics.NotifyFeishu(text, webhook)
			}
		}()
	}
	s.runDueNotifications(ctx)
}

func (s *Service) feishuWebhook() string {
	var cfg map[string]any
	if ok, _ := s.Store.GetSetting("feishu.config", &cfg); ok && cfg != nil {
		if v, ok := cfg["webhook"].(string); ok {
			return v
		}
	}
	return ""
}

func (s *Service) notifySentKeys() map[string]bool {
	var keys []string
	_, _ = s.Store.GetSetting("feishu.sent", &keys)
	out := map[string]bool{}
	for _, k := range keys {
		out[k] = true
	}
	return out
}

func (s *Service) markNotifySent(key string) {
	var keys []string
	_, _ = s.Store.GetSetting("feishu.sent", &keys)
	for _, k := range keys {
		if k == key {
			return
		}
	}
	if len(keys) > 500 {
		keys = keys[len(keys)-500:]
	}
	keys = append(keys, key)
	_ = s.Store.SetSetting("feishu.sent", keys)
}

func (s *Service) runDueNotifications(ctx context.Context) {
	webhook := s.feishuWebhook()
	if webhook == "" {
		return
	}
	sent := s.notifySentKeys()
	now := time.Now()
	if now.Weekday() == time.Monday {
		summary, err := s.Analytics.GetWeeklySummary(now)
		if err == nil {
			key := "weekly:" + summary.From
			if !sent[key] {
				analytics.NotifyFeishu(analytics.BuildWeeklyText(summary), webhook)
				s.markNotifySent(key)
				sent[key] = true
			}
		}
	}
	type channelBrief struct{ id string }
	rows, err := s.Store.DB.Query(`SELECT id FROM channel_accounts ORDER BY created_at`)
	if err != nil {
		return
	}
	ids := []string{}
	for rows.Next() {
		var id string
		if rows.Scan(&id) == nil {
			ids = append(ids, id)
		}
	}
	rows.Close()
	for _, channelID := range ids {
		works, err := s.Analytics.ListChannelWorks(channelID, 200)
		if err != nil {
			continue
		}
		for _, work := range works {
			if work.PublishedAt == nil || work.PlatformItemID == nil {
				continue
			}
			published, err := time.Parse(time.RFC3339Nano, *work.PublishedAt)
			if err != nil {
				continue
			}
			for _, age := range []int{1, 3, 7} {
				at := published.Add(time.Duration(age) * 24 * time.Hour)
				if now.Before(at) || !now.Before(at.Add(48*time.Hour)) {
					continue
				}
				key := fmt.Sprintf("review:%s:%s:%d", channelID, *work.PlatformItemID, age)
				if sent[key] {
					continue
				}
				review, err := s.Analytics.GetWorkReview(channelID, *work.PlatformItemID, age)
				if err != nil || review.Current == nil {
					continue
				}
				analytics.NotifyFeishu(analytics.BuildWorkReviewText(review), webhook)
				s.markNotifySent(key)
				sent[key] = true
			}
		}
	}
}

// readCollectSchedule reads the 系统 → 自动调度 settings saved by the API.
// Absent settings keep the historical behaviour: every 5 minutes.
func (s *Service) readCollectSchedule() (mode string, minutes int, times []string) {
	// Manual-only unless the user turned auto scheduling on in 系统 → 自动调度.
	mode, minutes = "off", 0
	if s.Store == nil {
		return
	}
	var raw struct {
		Collect struct {
			Mode    string   `json:"mode"`
			Minutes int      `json:"minutes"`
			Times   []string `json:"times"`
		} `json:"collect"`
	}
	ok, err := s.Store.GetSetting("system.schedules", &raw)
	if err != nil || !ok {
		return
	}
	switch raw.Collect.Mode {
	case "off":
		return "off", 0, nil
	case "daily":
		if len(raw.Collect.Times) > 0 {
			return "daily", 0, raw.Collect.Times
		}
	case "interval":
		if raw.Collect.Minutes >= 1 && raw.Collect.Minutes <= 1440 {
			minutes = raw.Collect.Minutes
		}
	}
	return
}
