package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"mediadesk-go/internal/store"
)

// douyin-dl metadata sync: when the user has logged in through the Douyin
// tools panel (agent cookies present), a creator's works are refreshed through
// the CLI's metadata-only mode (video:false, json:true) instead of launching a
// dedicated Chrome. attempted=false keeps the Chrome CDP fallback intact.

const douyinSyncMaxWorks = 30

type douyinDLSyncAweme struct {
	AwemeID    string `json:"aweme_id"`
	Desc       string `json:"desc"`
	CreateTime int64  `json:"create_time"`
	AwemeType  int    `json:"aweme_type"`
	Images     []any  `json:"images"`
	Statistics struct {
		DiggCount    *int64 `json:"digg_count"`
		CommentCount *int64 `json:"comment_count"`
		ShareCount   *int64 `json:"share_count"`
		CollectCount *int64 `json:"collect_count"`
		PlayCount    *int64 `json:"play_count"`
	} `json:"statistics"`
	Author struct {
		Nickname       string `json:"nickname"`
		SecUID         string `json:"sec_uid"`
		Signature      string `json:"signature"`
		FollowerCount  *int64 `json:"follower_count"`
		TotalFavorited *int64 `json:"total_favorited"`
		AwemeCount     *int64 `json:"aweme_count"`
		AvatarLarger   struct {
			URLList []string `json:"url_list"`
		} `json:"avatar_larger"`
	} `json:"author"`
	Video struct {
		Duration int64 `json:"duration"`
		Cover    struct {
			URLList []string `json:"url_list"`
		} `json:"cover"`
	} `json:"video"`
}

func firstNonEmpty(values []string) string {
	for _, v := range values {
		if strings.TrimSpace(v) != "" {
			return v
		}
	}
	return ""
}

func (s *Server) syncDouyinCreatorViaDL(ctx context.Context, creator Creator) (synced, inserted int, source string, attempted bool, err error) {
	if creator.Platform != "douyin" || creator.ProfileURL == nil || strings.TrimSpace(*creator.ProfileURL) == "" {
		return 0, 0, "", false, nil
	}
	tool := findDouyinDL()
	if tool == "" || douyinDLCookieLoginStatus() != "logged_in" {
		return 0, 0, "", false, nil
	}
	attempted = true
	runnerDir, err := os.MkdirTemp("", "mediadesk-douyin-sync-")
	if err != nil {
		return 0, 0, "", true, fmt.Errorf("无法创建临时目录：%w", err)
	}
	defer os.RemoveAll(runnerDir)
	outDir := filepath.Join(runnerDir, "meta")
	if err := os.MkdirAll(outDir, 0o755); err != nil {
		return 0, 0, "", true, fmt.Errorf("无法创建元数据目录：%w", err)
	}
	configPath := filepath.Join(runnerDir, "sync.yml")
	configBody := douyinBatchYAML(strings.TrimSpace(*creator.ProfileURL), outDir, "post", douyinSyncMaxWorks, false, true, false, readDouyinAgentCookies()) +
		"download_pinned: true\n"
	if err := os.WriteFile(configPath, []byte(configBody), 0o600); err != nil {
		return 0, 0, "", true, fmt.Errorf("无法写入同步配置：%w", err)
	}
	cmd := exec.CommandContext(ctx, tool, "-c", configPath)
	cmd.Dir = runnerDir
	cmd.Env = withSystemProxyEnv(os.Environ())
	output, runErr := cmd.CombinedOutput()
	if ctx.Err() != nil {
		return 0, 0, "", true, fmt.Errorf("douyin-dl 同步超时：请稍后重试，或在「抖音采集工具」确认登录状态。")
	}
	if runErr != nil {
		var exitErr *exec.ExitError
		if errors.As(runErr, &exitErr) && exitErr.ExitCode() == 3 {
			return 0, 0, "", true, fmt.Errorf("抖音登录已过期：请在系统页「抖音采集工具」重新扫码登录后再同步。")
		}
		return 0, 0, "", true, fmt.Errorf("douyin-dl 同步失败：%s", tailText(string(output), 300))
	}

	var awemes []douyinDLSyncAweme
	_ = filepath.WalkDir(outDir, func(path string, entry fs.DirEntry, walkErr error) error {
		if walkErr != nil || entry.IsDir() || !strings.HasSuffix(entry.Name(), "_data.json") {
			return nil
		}
		raw, readErr := os.ReadFile(path)
		if readErr != nil {
			return nil
		}
		var item douyinDLSyncAweme
		if json.Unmarshal(raw, &item) == nil && strings.TrimSpace(item.AwemeID) != "" {
			awemes = append(awemes, item)
		}
		return nil
	})
	if len(awemes) == 0 {
		return 0, 0, "", true, fmt.Errorf("douyin-dl 未返回作品元数据（请确认已登录且主页链接正确）：%s", tailText(string(output), 200))
	}
	sort.SliceStable(awemes, func(i, j int) bool { return awemes[i].CreateTime > awemes[j].CreateTime })

	rows := make([]map[string]any, 0, douyinSyncMaxWorks)
	for _, item := range awemes {
		if len(rows) >= douyinSyncMaxWorks {
			break
		}
		title := truncateRunes(strings.TrimSpace(item.Desc), 500)
		if title == "" {
			continue
		}
		link := "https://www.douyin.com/video/" + item.AwemeID
		if item.AwemeType == 2 || item.AwemeType == 68 || item.AwemeType == 150 || len(item.Images) > 0 {
			link = "https://www.douyin.com/note/" + item.AwemeID
		}
		row := map[string]any{
			"id": item.AwemeID, "title": title, "url": link,
			"publishedAt": nil, "views": nil, "likes": nil, "comments": nil, "favorites": nil, "shares": nil,
		}
		if item.CreateTime > 0 {
			row["publishedAt"] = time.Unix(item.CreateTime, 0).UTC().Format("2006-01-02T15:04:05.000Z")
		}
		if item.Statistics.PlayCount != nil && *item.Statistics.PlayCount > 0 {
			row["views"] = *item.Statistics.PlayCount
		}
		if item.Statistics.DiggCount != nil {
			row["likes"] = *item.Statistics.DiggCount
		}
		if item.Statistics.CommentCount != nil {
			row["comments"] = *item.Statistics.CommentCount
		}
		if item.Statistics.CollectCount != nil {
			row["favorites"] = *item.Statistics.CollectCount
		}
		if item.Statistics.ShareCount != nil {
			row["shares"] = *item.Statistics.ShareCount
		}
		extra := map[string]any{}
		if cover := firstNonEmpty(item.Video.Cover.URLList); cover != "" {
			extra["coverUrl"] = cover
		}
		if item.Video.Duration > 0 {
			extra["durationSec"] = item.Video.Duration / 1000
		}
		if len(extra) > 0 {
			row["extra"] = extra
		}
		rows = append(rows, row)
	}
	if len(rows) == 0 {
		return 0, 0, "", true, fmt.Errorf("douyin-dl 返回的作品没有可用标题，未写入。")
	}

	var followers *int64
	profile := awemes[0].Author
	for _, item := range awemes {
		if strings.TrimSpace(item.Author.Nickname) != "" {
			profile = item.Author
			break
		}
	}
	followers = profile.FollowerCount
	count, ins, _, importErr := s.Analytics.ImportCollectedCreatorWorks(creator.ID, rows, followers, time.Now())
	if importErr != nil {
		return 0, 0, "", true, importErr
	}
	now := store.NowISO()
	bio := strings.TrimSpace(profile.Signature)
	if _, err := s.Store.DB.Exec(
		`UPDATE tracked_creators SET
		   name = CASE WHEN ? <> '' THEN ? ELSE name END,
		   uid = COALESCE(?, uid),
		   avatar_url = COALESCE(?, avatar_url),
		   bio = CASE WHEN ? <> '' THEN ? ELSE bio END,
		   followers = COALESCE(?, followers),
		   total_likes = COALESCE(?, total_likes),
		   total_works = COALESCE(?, total_works),
		   last_synced_at = ?, updated_at = ?
		 WHERE id = ?`,
		strings.TrimSpace(profile.Nickname), strings.TrimSpace(profile.Nickname),
		nullableString(profile.SecUID),
		nullableString(firstNonEmpty(profile.AvatarLarger.URLList)),
		bio, bio,
		profile.FollowerCount, profile.TotalFavorited, profile.AwemeCount,
		now, now, creator.ID,
	); err != nil {
		return 0, 0, "", true, err
	}
	return count, ins, "douyin-dl", true, nil
}

func nullableString(v string) any {
	v = strings.TrimSpace(v)
	if v == "" {
		return nil
	}
	return v
}
