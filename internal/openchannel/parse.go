package openchannel

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"strconv"
	"strings"
	"time"

	"mediadesk-go/internal/analytics"
)

const Mode = analytics.DouyinOpenMode
const limit = 16 << 20

type response struct {
	OK   bool
	Data struct {
		Code *int `json:"err_no"`
		Data struct {
			HasMore   bool
			AwemeList []struct {
				ItemInfo struct {
					BaseInfo struct {
						ID         json.Number
						CreateTime json.Number
						OpenUserID string
						Desc       string
						ItemTitle  string
					}
					StatisticsInfo struct {
						CommentCountI64 json.Number
						DiggCountI64    json.Number
						ShareCountI64   json.Number
						CollectCount    json.Number
					}
				}
			}
		}
	}
}

type batch struct {
	id, uid string
	rows    []analytics.CollectedRow
	more    bool
}

func metric(v json.Number) (*int64, error) {
	if v == "" {
		return nil, nil
	}
	n, err := v.Int64()
	if err != nil || n < 0 || n > 1<<53-1 {
		return nil, errors.New("作品互动数据无效")
	}
	return &n, nil
}

func parse(data []byte) (batch, error) {
	var raw response
	if len(data) > limit || json.Unmarshal(data, &raw) != nil || !raw.OK || raw.Data.Code == nil || *raw.Data.Code != 0 {
		return batch{}, errors.New("未取得有效的抖音开放平台作品列表")
	}
	page := raw.Data.Data
	if len(page.AwemeList) == 0 || len(page.AwemeList) > 30 {
		return batch{}, errors.New("没有作品或超出一页 30 条的范围")
	}
	b := batch{more: page.HasMore}
	for i, item := range page.AwemeList {
		base := item.ItemInfo.BaseInfo
		if base.OpenUserID == "" || strings.TrimSpace(base.OpenUserID) != base.OpenUserID {
			return batch{}, errors.New("缺少作品所属的开放平台账号标识")
		}
		digest := sha256.Sum256([]byte("douyin_open\x00" + base.OpenUserID))
		uid := "sha256:" + hex.EncodeToString(digest[:])
		if b.uid != "" && b.uid != uid {
			return batch{}, errors.New("作品分属多个账号，已停止导入")
		}
		b.uid = uid
		b.id = "douyin-open-" + hex.EncodeToString(digest[:16])
		id := base.ID.String()
		value, err := strconv.ParseUint(id, 10, 64)
		sec, timeErr := base.CreateTime.Int64()
		if err != nil || value == 0 || strconv.FormatUint(value, 10) != id || timeErr != nil || sec <= 0 || sec > 253402300799 {
			return batch{}, fmt.Errorf("第 %d 条作品的编号或时间无效", i+1)
		}
		title := strings.TrimSpace(base.ItemTitle)
		if title == "" {
			title = strings.TrimSpace(base.Desc)
		}
		if title == "" {
			title = "无标题作品 " + id
		}
		if text := []rune(title); len(text) > 500 {
			title = string(text[:499]) + "…"
		}
		link := "https://www.douyin.com/video/" + id
		published := time.Unix(sec, 0).UTC().Format("2006-01-02T15:04:05.000Z")
		work := analytics.CollectedRow{ID: &id, Title: title, URL: &link, PublishedAt: &published}
		stats := item.ItemInfo.StatisticsInfo
		for target, v := range map[**int64]json.Number{
			&work.Comments: stats.CommentCountI64, &work.Likes: stats.DiggCountI64, &work.Shares: stats.ShareCountI64, &work.Collects: stats.CollectCount,
		} {
			n, err := metric(v)
			if err != nil {
				return batch{}, err
			}
			*target = n
		}
		b.rows = append(b.rows, work)
	}
	if _, err := analytics.NormalizeCollectedWorks(b.rows, "douyin"); err != nil {
		return batch{}, err
	}
	return b, nil
}
