package collectors

import (
	"context"
	"fmt"
	"log"
	"path/filepath"
	"time"

	"mediadesk-go/internal/analytics"
)

var platformLabels = map[string]string{
	"douyin": "抖音", "channels": "视频号", "xiaohongshu": "小红书",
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
		url := PlatformURLs[due.Platform]
		if url == "" {
			continue
		}
		key := s.lockKeyFor(due.Platform, due.ChannelAccountID)
		if !s.tryLock(key) {
			continue
		}
		profileKey := CollectionKey(s.Store.WorkspaceRoot, due.Platform, due.ChannelAccountID)
		driver := NewChromeCdpDriver(ChromeCdpOptions{
			ProfileDir: filepath.Join(s.UserData, "chrome-profiles", profileKey),
			Port:       ChromePortForKey(profileKey),
			Headless:   true,
		})
		func() {
			defer s.unlock(key)
			defer func() {
				_ = driver.CloseTarget(ctx)
				if driver.WasLaunchedByUs() {
					_ = driver.CloseBrowser(ctx)
				}
			}()
			if err := driver.OpenTarget(ctx, url); err != nil {
				log.Printf("调度采集打开页面失败 %s %s: %v", due.Platform, due.HandleName, err)
				s.Analytics.RecordChannelCollectionError(due.ChannelAccountID, err)
				return
			}
			if !driver.HasCookiesForDomains(ctx, PortalDomains[due.Platform]) {
				log.Printf("调度采集跳过：账号未在本机登录 platform=%s handle=%s", due.Platform, due.HandleName)
				return
			}
			target := Target{Kind: "channel", ID: due.ChannelAccountID, Platform: due.Platform, Mode: due.Platform, URL: url}
			var rows any
			var followersResult *analytics.FollowerCollectResult
			var uid *string
			if due.Platform == "youtube" || due.Platform == "x" {
				fr, err := CollectFollowersForDriver(ctx, driver, due.Platform)
				if err != nil {
					log.Printf("调度粉丝采集失败 %s: %v", due.HandleName, err)
					s.Analytics.RecordChannelCollectionError(due.ChannelAccountID, err)
					return
				}
				followersResult = &fr
				rows = []analytics.CollectedRow{}
			} else {
				result, err := CollectByPlatform(ctx, driver, due.Platform, nil)
				if err != nil {
					log.Printf("调度作品采集失败 %s: %v", due.HandleName, err)
					s.Analytics.RecordChannelCollectionError(due.ChannelAccountID, err)
					return
				}
				rows = result.Rows
				uid = result.UID
				if fr, ferr := CollectFollowersForDriver(ctx, driver, due.Platform); ferr != nil {
					log.Printf("调度粉丝采集失败（作品仍会落盘） %s: %v", due.HandleName, ferr)
				} else {
					followersResult = &fr
				}
				if due.Platform == "channels" {
					_ = driver.OpenTarget(ctx, PlatformURLs["channels"])
					time.Sleep(2 * time.Second)
				}
			}
			var followersPtr *int64
			if followersResult != nil {
				followersPtr = &followersResult.Total
			}
			_, count, err := s.PersistRows(target, due.Platform, rows, followersPtr, followersResult, uid)
			if err != nil {
				log.Printf("调度采集落盘失败 %s: %v", due.HandleName, err)
				s.Analytics.RecordChannelCollectionError(due.ChannelAccountID, err)
				return
			}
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
