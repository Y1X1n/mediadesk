package api

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"time"

	"mediadesk-go/internal/collectors"
	"mediadesk-go/internal/store"
)

// The old method remains routable without sending links to an unsupported resolver.
func (s *Server) handleCreatorsAddFromUrl(w http.ResponseWriter, _ []json.RawMessage) {
	s.writeErr(w, "ERR_UNSUPPORTED", "对标账号请手动添加。主页链接不会自动解析或同步；已有作品可用 CSV 导入。")
}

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
	var allowed bool
	if err := s.Store.DB.QueryRow(`SELECT EXISTS(SELECT 1 FROM tracked_creators WHERE id=? AND `+store.CreatorCanCollect+`)`, id).Scan(&allowed); err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	if !allowed {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "请先从已隐藏的名单恢复该账号，再同步作品。")
		return
	}
	switch s.creatorWorkAccess(creator) {
	case creatorWorkHistory:
		s.writeErr(w, "ERR_UNSUPPORTED", "该平台只保留历史记录，不能同步新作品。")
		return
	case creatorWorkImport:
		s.writeErr(w, "ERR_UNSUPPORTED", "当前账号不支持作品同步，请导入 CSV。")
		return
	case creatorWorkProfile:
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "同步前请为该账号提供完整抖音主页链接；也可导入 CSV。")
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 240*time.Second)
	defer cancel()
	if synced, inserted, source, attempted, dlErr := s.syncDouyinCreatorViaDL(ctx, creator); attempted {
		if dlErr != nil {
			s.writeErr(w, "ERR_PROVIDER_REQUEST", dlErr.Error())
			return
		}
		writeOK(w, map[string]any{"synced": synced, "inserted": inserted, "source": source})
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
