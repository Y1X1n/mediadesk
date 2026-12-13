package api

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"

	"mediadesk-go/internal/collectors"
	"mediadesk-go/internal/store"
)

// handleCreatorsAddFromUrl resolves a creator homepage and upserts the tracked creator.
func (s *Server) handleCreatorsAddFromUrl(w http.ResponseWriter, args []json.RawMessage) {
	if !s.aiOrErr(w) {
		return
	}
	rawURL := strField(argObject(args, 0), "url")
	if rawURL == "" {
		rawURL = argString(args, 0)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 120*time.Second)
	defer cancel()
	resolved, err := s.AI.ResolveCreator(ctx, rawURL)
	if err != nil {
		s.writeErr(w, "ERR_PROVIDER_REQUEST", err.Error())
		return
	}
	platform, _ := resolved["platform"].(string)
	name, _ := resolved["name"].(string)
	if strings.TrimSpace(name) == "" {
		s.writeErr(w, "ERR_PROVIDER_REQUEST", "未能从该链接读到博主名称。")
		return
	}
	metrics, _ := resolved["metrics"].(map[string]any)
	uidPtr := optAnyString(resolved["uid"])
	now := store.NowISO()
	var existingID string
	if uidPtr != nil {
		err = s.Store.DB.QueryRow(
			`SELECT id FROM tracked_creators WHERE platform = ? AND uid = ?`, platform, *uidPtr).Scan(&existingID)
		if err != nil && err != sql.ErrNoRows {
			s.writeErr(w, "ERR_DB", err.Error())
			return
		}
	}
	if existingID == "" {
		var profileStr string
		if v, ok := resolved["canonicalUrl"].(string); ok {
			profileStr = v
		}
		err = s.Store.DB.QueryRow(
			`SELECT id FROM tracked_creators WHERE platform = ? AND profile_url = ?`, platform, profileStr).Scan(&existingID)
		if err != nil && err != sql.ErrNoRows {
			s.writeErr(w, "ERR_DB", err.Error())
			return
		}
	}
	avatar := optAnyString(resolved["avatarUrl"])
	bio, _ := resolved["bio"].(string)
	if existingID != "" {
		_, err = s.Store.DB.Exec(
			`UPDATE tracked_creators SET name = ?, uid=COALESCE(uid,?), profile_url = COALESCE(?,profile_url), avatar_url = COALESCE(?,avatar_url), bio = COALESCE(NULLIF(?,''),bio),
			 followers = COALESCE(?, followers), total_likes = COALESCE(?, total_likes),
			 total_works = COALESCE(?, total_works), updated_at = ? WHERE id = ?`,
			name, uidPtr, resolved["canonicalUrl"], avatar, bio,
			metrics["followers"], metrics["totalLikes"], metrics["totalWorks"], now, existingID)
		if err != nil {
			s.writeErr(w, "ERR_DB", err.Error())
			return
		}
	} else {
		existingID = newUUID()
		if _, err := s.Store.DB.Exec(
			`INSERT INTO tracked_creators (id, platform, uid, name, profile_url, avatar_url, ip_location, bio, tags_json, followers, total_likes, total_works, deep_report_json, last_synced_at, created_at, updated_at)
			 VALUES (?, ?, ?, ?, ?, ?, NULL, ?, '[]', ?, ?, ?, NULL, NULL, ?, ?)`,
			existingID, platform, uidPtr, name, resolved["canonicalUrl"], avatar, bio,
			metrics["followers"], metrics["totalLikes"], metrics["totalWorks"], now, now); err != nil {
			s.writeErr(w, "ERR_DB", err.Error())
			return
		}
	}
	creator, err := s.getCreator(existingID)
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	// Best-effort works collection via page-API/CDP collectors (upstream
	// addFromUrl semantics): failure is reported as syncError, never fatal.
	var syncError any = "当前未启用作品采集，可通过 CSV 导入。"
	if s.Collector != nil {
		collectSupported := platform == "bilibili" || platform == "douyin" || platform == "xiaohongshu" || platform == "youtube"
		if collectSupported {
			syncError = nil
			collectCtx, collectCancel := context.WithTimeout(context.Background(), 240*time.Second)
			if _, _, _, cerr := s.Collector.CollectBenchmarkCreator(collectCtx, existingID); cerr != nil {
				var gateErr *collectors.HumanGateError
				if errors.As(cerr, &gateErr) {
					syncError = gateErr.Reason + "。请在专用 Chrome 窗口完成登录或验证后重试。"
				} else {
					syncError = fmt.Sprintf("采集失败：%s；可在博主详情点同步作品或用 CSV 导入。", cerr.Error())
				}
			}
			collectCancel()
			if refreshed, rerr := s.getCreator(existingID); rerr == nil {
				creator = refreshed
			}
		}
	}
	writeOK(w, map[string]any{"creator": creator, "syncError": syncError})
}

func optAnyString(v any) *string {
	if s, ok := v.(string); ok && s != "" {
		return &s
	}
	return nil
}

// handleCreatorsSyncWorks synchronizes works for a tracked creator.
// YouTube with a configured Data API key uses the official API; otherwise
// (and for bilibili/douyin/xiaohongshu) the page-API/CDP benchmark
// collectors run in the dedicated Chrome (upstream syncViaCdp semantics).
func (s *Server) handleCreatorsSyncWorks(w http.ResponseWriter, args []json.RawMessage) {
	id := strField(argObject(args, 0), "id")
	if id == "" {
		id = argString(args, 0)
	}
	creator, err := s.getCreator(id)
	if err != nil {
		s.writeErr(w, "ERR_NOT_FOUND", "博主不存在。")
		return
	}
	if creator.Platform != "bilibili" && creator.Platform != "douyin" &&
		creator.Platform != "xiaohongshu" && creator.Platform != "youtube" {
		s.writeErr(w, "ERR_UNSUPPORTED", "该平台暂不支持作品同步；可用采集窗口或 CSV 导入。")
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 240*time.Second)
	defer cancel()
	if creator.Platform == "youtube" {
		apiKey := s.Secrets.KeyOf("youtube-api")
		if strings.TrimSpace(apiKey) != "" {
			if creator.UID == nil || strings.TrimSpace(*creator.UID) == "" {
				s.writeErr(w, "ERR_INVALID_ARGUMENT", "该博主缺少 Channel ID，无法同步。")
				return
			}
			inserted, updated, err := s.syncYouTubeWorks(ctx, creator, apiKey)
			if err != nil {
				s.writeErr(w, "ERR_PROVIDER_REQUEST", err.Error())
				return
			}
			writeOK(w, map[string]any{"synced": inserted + updated, "inserted": inserted, "source": "youtube-api"})
			return
		}
	}
	if s.Collector == nil {
		s.writeErr(w, "ERR_UNSUPPORTED", "采集服务未初始化。")
		return
	}
	synced, inserted, source, err := s.Collector.CollectBenchmarkCreator(ctx, creator.ID)
	if err != nil {
		if collectors.IsHumanGate(err) {
			s.writeErr(w, "ERR_NEEDS_HUMAN_ACTION", err.Error()+"。请在专用 Chrome 窗口完成登录或验证后重试。")
			return
		}
		s.writeErr(w, "ERR_PROVIDER_REQUEST", err.Error())
		return
	}
	writeOK(w, map[string]any{"synced": synced, "inserted": inserted, "source": source})
}

func (s *Server) syncYouTubeWorks(ctx context.Context, creator Creator, apiKey string) (inserted, updated int, err error) {
	client := &http.Client{Timeout: 30 * time.Second}
	getJSON := func(url string) ([]byte, error) {
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
		if err != nil {
			return nil, fmt.Errorf("YouTube 请求地址无效")
		}
		resp, err := client.Do(req)
		if err != nil {
			return nil, fmt.Errorf("YouTube 连接失败，请检查网络后重试")
		}
		defer resp.Body.Close()
		data, err := io.ReadAll(io.LimitReader(resp.Body, 5<<20))
		if err != nil {
			return nil, fmt.Errorf("YouTube 返回数据不完整")
		}
		if resp.StatusCode < 200 || resp.StatusCode >= 300 {
			return nil, fmt.Errorf("YouTube 接口请求失败：HTTP %d", resp.StatusCode)
		}
		return data, nil
	}
	return s.syncYouTubeFrom(creator, apiKey, getJSON)
}

func (s *Server) syncYouTubeFrom(creator Creator, apiKey string, getJSON func(string) ([]byte, error)) (inserted, updated int, err error) {
	channelURL := "https://www.googleapis.com/youtube/v3/channels?part=statistics,snippet,contentDetails&id=" +
		url.QueryEscape(*creator.UID) + "&key=" + url.QueryEscape(apiKey)
	channelData, err := getJSON(channelURL)
	if err != nil {
		return 0, 0, err
	}
	var channelParsed struct {
		Items []struct {
			Statistics struct {
				SubscriberCount string `json:"subscriberCount"`
				ViewCount       string `json:"viewCount"`
				VideoCount      string `json:"videoCount"`
			} `json:"statistics"`
			Snippet struct {
				CustomURL string `json:"customUrl"`
				Title     string `json:"title"`
			} `json:"snippet"`
			ContentDetails struct {
				RelatedPlaylists struct {
					Uploads string `json:"uploads"`
				} `json:"relatedPlaylists"`
			} `json:"contentDetails"`
		} `json:"items"`
	}
	if json.Unmarshal(channelData, &channelParsed) != nil || len(channelParsed.Items) == 0 {
		return 0, 0, fmt.Errorf("YouTube 返回无可用频道数据")
	}
	stats := channelParsed.Items[0].Statistics
	uploadsID := channelParsed.Items[0].ContentDetails.RelatedPlaylists.Uploads
	now := store.NowISO()
	parseNum := func(t string) *int64 {
		var n int64
		if _, err := fmt.Sscan(t, &n); err != nil {
			return nil
		}
		return &n
	}
	if uploadsID == "" {
		return 0, 0, fmt.Errorf("未读到 YouTube 上传列表，无法同步作品")
	}
	videoIDs := []string{}
	pageToken := ""
	for page := 0; page < 20 && uploadsID != ""; page++ {
		plURL := "https://www.googleapis.com/youtube/v3/playlistItems?part=snippet&maxResults=50&playlistId=" +
			url.QueryEscape(uploadsID) + "&key=" + url.QueryEscape(apiKey)
		if pageToken != "" {
			plURL += "&pageToken=" + url.QueryEscape(pageToken)
		}
		data, err := getJSON(plURL)
		if err != nil {
			return inserted, updated, err
		}
		var plParsed struct {
			NextPageToken string `json:"nextPageToken"`
			Items         []struct {
				Snippet struct {
					ResourceID struct {
						VideoID string `json:"videoId"`
					} `json:"resourceId"`
				} `json:"snippet"`
			} `json:"items"`
		}
		if json.Unmarshal(data, &plParsed) != nil || plParsed.Items == nil {
			return inserted, updated, fmt.Errorf("无法读取 YouTube 作品列表")
		}
		for _, item := range plParsed.Items {
			if item.Snippet.ResourceID.VideoID != "" {
				videoIDs = append(videoIDs, item.Snippet.ResourceID.VideoID)
			}
		}
		pageToken = plParsed.NextPageToken
		if pageToken == "" {
			break
		}
	}
	// statistics per video in batches of 50
	for start := 0; start < len(videoIDs); start += 50 {
		end := start + 50
		if end > len(videoIDs) {
			end = len(videoIDs)
		}
		batch := videoIDs[start:end]
		vURL := "https://www.googleapis.com/youtube/v3/videos?part=statistics,snippet&id=" +
			url.QueryEscape(strings.Join(batch, ",")) + "&key=" + url.QueryEscape(apiKey)
		data, err := getJSON(vURL)
		if err != nil {
			return inserted, updated, err
		}
		var vParsed struct {
			Items []struct {
				ID      string `json:"id"`
				Snippet struct {
					Title       string `json:"title"`
					PublishedAt string `json:"publishedAt"`
					Thumbnails  struct {
						Default struct {
							URL string `json:"url"`
						} `json:"default"`
					} `json:"thumbnails"`
				} `json:"snippet"`
				Statistics map[string]string `json:"statistics"`
			} `json:"items"`
		}
		if json.Unmarshal(data, &vParsed) != nil || vParsed.Items == nil {
			return inserted, updated, fmt.Errorf("无法读取 YouTube 作品详情")
		}
		for _, item := range vParsed.Items {
			videoURL := "https://www.youtube.com/watch?v=" + item.ID
			var existingID string
			err := s.Store.DB.QueryRow(
				`SELECT id FROM creator_works WHERE creator_id=? AND (platform_item_id=? OR (platform_item_id IS NULL AND url=?)) ORDER BY platform_item_id IS NULL LIMIT 1`,
				creator.ID, item.ID, videoURL).Scan(&existingID)
			if err != nil && err != sql.ErrNoRows {
				return inserted, updated, err
			}
			if err == nil && existingID != "" {
				_, err = s.Store.DB.Exec(
					`UPDATE creator_works SET platform_item_id=?,title=?,url=?,published_at=?,views=COALESCE(?,views),likes=COALESCE(?,likes),comments=COALESCE(?,comments),updated_at=? WHERE creator_id=? AND id=?`,
					item.ID, item.Snippet.Title, videoURL, item.Snippet.PublishedAt,
					parseNum(item.Statistics["viewCount"]), parseNum(item.Statistics["likeCount"]),
					parseNum(item.Statistics["commentCount"]), now, creator.ID, existingID)
				if err != nil {
					return inserted, updated, err
				}
				updated++
				continue
			}
			if _, err := s.Store.DB.Exec(
				`INSERT INTO creator_works (id, creator_id, platform_item_id, title, url, cover_url, published_at, duration_sec, views, likes, collects, shares, comments, transcript, breakdown_json, created_at, updated_at)
				 VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, NULL, ?, ?, NULL, NULL, ?, ?)`,
				newUUID(), creator.ID, item.ID, item.Snippet.Title, videoURL, item.Snippet.Thumbnails.Default.URL,
				item.Snippet.PublishedAt, parseNum(item.Statistics["viewCount"]), parseNum(item.Statistics["likeCount"]),
				nil, parseNum(item.Statistics["commentCount"]), now, now); err != nil {
				return inserted, updated, err
			}
			inserted++
		}
	}
	_, err = s.Store.DB.Exec(`UPDATE tracked_creators SET followers=COALESCE(?,followers),total_works=COALESCE(?,total_works),last_synced_at=?,updated_at=? WHERE id=?`, parseNum(stats.SubscriberCount), parseNum(stats.VideoCount), now, now, creator.ID)
	return inserted, updated, err
}
