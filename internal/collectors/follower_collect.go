package collectors

import (
	"context"
	_ "embed"
	"encoding/json"
	"fmt"
	"strings"

	"mediadesk-go/internal/analytics"
)

func parseChannelsFollowersText(text string) *analytics.FollowerCollectResult {
	total := parseCountToken(firstGroup(text, `关注者总数 \| ([\d,.万]+)`))
	if total == nil {
		return nil
	}
	history := []analytics.FollowerHistoryEntry{}
	for _, m := range channelHistoryRe.FindAllStringSubmatch(text, -1) {
		if len(m) < 8 {
			continue
		}
		day := m[1] + "-" + pad2(m[2]) + "-" + pad2(m[3])
		history = append(history, analytics.FollowerHistoryEntry{
			Day: day, Total: parseCountToken(m[7]), Gain: parseCountToken(m[5]), Loss: parseCountToken(m[6]),
		})
	}
	return &analytics.FollowerCollectResult{Total: *total, History: history}
}

func pad2(s string) string {
	if len(s) == 1 {
		return "0" + s
	}
	return s
}

func firstGroup(text, pattern string) string {
	m := mustRegexp(pattern).FindStringSubmatch(text)
	if len(m) < 2 {
		return ""
	}
	return m[1]
}

func parseYoutubeFollowersText(text string) *int64 {
	m := mustRegexp(`(?:当前订阅人数|Current subscribers)\s*\n?\s*([\d,.]+\s*[万KM]?)`).FindStringSubmatch(text)
	if len(m) < 2 {
		return nil
	}
	return parseCountToken(m[1])
}

func parseXLabel(label string) (views, likes, comments, favorites, shares int64) {
	read := func(pattern string) int64 {
		m := mustRegexp(`([\d,.]+[KM]?)\s+` + pattern).FindStringSubmatch(label)
		if len(m) < 2 {
			return 0
		}
		if v := parseCountToken(m[1]); v != nil {
			return *v
		}
		return 0
	}
	return read(`views?`), read(`likes?`), read(`repl(?:y|ies)`), read(`bookmarks?`), read(`reposts?`)
}

func requireFollowersTotal(raw json.RawMessage, label string) (analytics.FollowerCollectResult, error) {
	var parsed struct {
		Total    *int64                           `json:"total"`
		TodayNet *int64                           `json:"todayNet"`
		History  []analytics.FollowerHistoryEntry `json:"history"`
	}
	if string(raw) == "null" || json.Unmarshal(raw, &parsed) != nil || parsed.Total == nil || *parsed.Total < 0 {
		return analytics.FollowerCollectResult{}, fmt.Errorf("%s的粉丝总数没读到，请确认已登录对应后台", label)
	}
	if parsed.History == nil {
		parsed.History = []analytics.FollowerHistoryEntry{}
	}
	return analytics.FollowerCollectResult{Total: *parsed.Total, TodayNet: parsed.TodayNet, History: parsed.History}, nil
}

func collectFollowers(ctx context.Context, ex *executor, platform string) (analytics.FollowerCollectResult, error) {
	switch platform {
	case "bilibili":
		raw, err := ex.call(ctx, "bilibiliFollowersFetch")
		if err != nil {
			return analytics.FollowerCollectResult{}, err
		}
		return requireFollowersTotal(raw, "B站")
	case "douyin":
		ex.driver.Sleep(3000)
		raw, err := ex.call(ctx, "douyinFollowersFetch")
		if err != nil {
			return analytics.FollowerCollectResult{}, err
		}
		return requireFollowersTotal(raw, "抖音")
	case "xiaohongshu", "xhs":
		ex.driver.Sleep(3000)
		raw, err := ex.call(ctx, "xhsFollowersFetch")
		if err != nil {
			return analytics.FollowerCollectResult{}, err
		}
		return requireFollowersTotal(raw, "小红书")
	case "channels":
		if err := ex.driver.Evaluate(ctx, `location.href = "https://channels.weixin.qq.com/platform/statistic/follower"`, nil); err != nil {
			return analytics.FollowerCollectResult{}, err
		}
		ex.invalidate()
		// Poll until the follower total renders (was a fixed 9s sleep).
		for poll := 0; poll < 30; poll++ {
			rawText, callErr := ex.call(ctx, "channelsFollowersText")
			if callErr == nil {
				var s string
				_ = json.Unmarshal(rawText, &s)
				if strings.Contains(s, "关注者总数 |") {
					break
				}
			}
			ex.driver.Sleep(300)
		}
		if err := checkHumanGate(ctx, ex); err != nil {
			return analytics.FollowerCollectResult{}, err
		}
		text := ""
		for i := 0; i < 8; i++ {
			raw, err := ex.call(ctx, "channelsFollowersText")
			if err == nil {
				var s string
				_ = json.Unmarshal(raw, &s)
				text = s
			}
			if strings.Contains(text, "关注者总数 |") {
				break
			}
			ex.driver.Sleep(2000)
		}
		parsed := parseChannelsFollowersText(text)
		if parsed == nil {
			return analytics.FollowerCollectResult{}, fmt.Errorf("视频号关注者页数据未加载完成")
		}
		return *parsed, nil
	case "youtube":
		text := ""
		for i := 0; i < 8; i++ {
			ex.driver.Sleep(2500)
			raw, err := ex.call(ctx, "youtubeFollowersText")
			if err == nil {
				_ = json.Unmarshal(raw, &text)
			}
			if strings.Contains(text, "当前订阅人数") || strings.Contains(text, "Current subscribers") {
				break
			}
		}
		total := parseYoutubeFollowersText(text)
		if total == nil {
			return analytics.FollowerCollectResult{}, fmt.Errorf("YouTube 订阅数没读到，请打开 Studio 首页确认登录")
		}
		return analytics.FollowerCollectResult{Total: *total, History: []analytics.FollowerHistoryEntry{}}, nil
	case "x":
		text := ""
		for i := 0; i < 6; i++ {
			ex.driver.Sleep(2000)
			raw, err := ex.call(ctx, "xFollowersText")
			if err == nil {
				_ = json.Unmarshal(raw, &text)
			}
			if text != "" {
				break
			}
		}
		total := parseCountToken(strings.ReplaceAll(text, "\n", " "))
		if total == nil {
			return analytics.FollowerCollectResult{}, fmt.Errorf("X 粉丝数没读到，请打开自己的主页确认登录")
		}
		return analytics.FollowerCollectResult{Total: *total, History: []analytics.FollowerHistoryEntry{}}, nil
	default:
		return analytics.FollowerCollectResult{}, fmt.Errorf("平台「%s」暂不支持粉丝采集", platform)
	}
}

// ---------- YouTube / X single-work metrics ----------
