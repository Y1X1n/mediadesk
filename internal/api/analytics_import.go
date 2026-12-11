package api

import (
	"encoding/json"
	"net/http"
	"strings"
	"time"

	"mediadesk-go/internal/store"
)

var snapshotHeaderAliases = map[string]string{
	"平台": "platform", "platform": "platform",
	"账号": "handleName", "handle": "handleName", "昵称": "handleName", "名称": "handleName",
	"日期": "statDate", "date": "statDate", "statdate": "statDate",
	"粉丝": "followers", "粉丝数": "followers", "followers": "followers",
	"新增粉丝": "newFollowers", "newfollowers": "newFollowers",
	"阅读": "reads", "阅读量": "reads", "reads": "reads",
	"播放": "plays", "播放量": "plays", "plays": "plays",
}

var snapshotPlatformAliases = map[string]string{
	"公众号": "wechat", "微信": "wechat",
	"小红书": "xiaohongshu", "抖音": "douyin", "视频号": "channels",
	"b站": "bilibili", "bilibili": "bilibili",
	"youtube": "youtube", "油管": "youtube",
	"x": "x", "推特": "x",
}

// handleAnalyticsImportFileContent imports channel daily snapshots from CSV
// text supplied by the frontend file picker (dialogs are deferred; xlsx
// must be saved as CSV first).
func (s *Server) handleAnalyticsImportFileContent(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	name := strField(obj, "name")
	text := strField(obj, "text")
	if strings.HasSuffix(strings.ToLower(name), ".xlsx") {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "当前版本仅支持 CSV 文本导入，请将 Excel 另存为 .csv 后再导入。")
		return
	}
	if strings.TrimSpace(text) == "" {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "文件内容为空。")
		return
	}
	headers, rows, err := parseCSVText(text)
	if err != nil {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "CSV 解析失败："+err.Error())
		return
	}
	mapping := map[int]string{}
	hasHandle := false
	for idx, header := range headers {
		if mapped, ok := snapshotHeaderAliases[header]; ok {
			mapping[idx] = mapped
			if mapped == "handleName" {
				hasHandle = true
			}
		}
	}
	if !hasHandle {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "导入表缺少账号列（可用表头：平台 / 账号 / 日期 / 粉丝 / 新增粉丝 / 阅读 / 播放）。")
		return
	}
	validPlatforms := map[string]bool{}
	for _, p := range channelPlatforms {
		validPlatforms[p["id"]] = true
	}
	result := map[string]any{
		"rows": len(rows), "snapshots": 0, "createdChannels": 0,
		"failed": []map[string]any{},
	}
	failed := []map[string]any{}
	createdChannels := 0
	snapshots := 0
	cache := map[string]string{}
	for rowIndex, cells := range rows {
		values := map[string]string{}
		for idx, key := range mapping {
			if idx < len(cells) {
				values[key] = cells[idx]
			}
		}
		handleName := strings.TrimSpace(values["handleName"])
		platformRaw := strings.TrimSpace(values["platform"])
		platform := platformRaw
		if mapped, ok := snapshotPlatformAliases[strings.ToLower(platformRaw)]; ok {
			platform = mapped
		}
		if platform == "" {
			platform = "douyin"
		}
		if handleName == "" {
			failed = append(failed, map[string]any{"row": rowIndex + 2, "message": "账号名称为空"})
			continue
		}
		if !validPlatforms[platform] {
			failed = append(failed, map[string]any{"row": rowIndex + 2, "message": "未知平台：" + platformRaw})
			continue
		}
		cacheKey := platform + ":" + strings.ToLower(handleName)
		channelID, cached := cache[cacheKey]
		if !cached {
			var existingID string
			_ = s.Store.DB.QueryRow(
				`SELECT id FROM channel_accounts WHERE platform = ? AND lower(handle_name) = lower(?)`,
				platform, handleName).Scan(&existingID)
			if existingID == "" {
				existingID = newUUID()
				now := store.NowISO()
				if _, err := s.Store.DB.Exec(
					`INSERT INTO channel_accounts (id, platform, handle_name, auth_mode, created_at, updated_at)
					 VALUES (?, ?, ?, 'manual', ?, ?)`,
					existingID, platform, handleName, now, now); err != nil {
					failed = append(failed, map[string]any{"row": rowIndex + 2, "message": "新建渠道失败：" + err.Error()})
					continue
				}
				createdChannels++
			}
			channelID = existingID
			cache[cacheKey] = channelID
		}
		statDate := strings.TrimSpace(values["statDate"])
		if statDate == "" {
			statDate = store.LocalDateString(time.Now())
		}
		if _, err := time.Parse("2006-01-02", statDate); err != nil {
			failed = append(failed, map[string]any{"row": rowIndex + 2, "message": "日期格式不正确（应为 YYYY-MM-DD）"})
			continue
		}
		// Merge with existing snapshot: present cells overwrite, empty keep.
		var curFollowers, curNew, curReads, curPlays *int64
		if sn, err := scanSnapshot(s.Store.DB.QueryRow(
			`SELECT `+snapshotColumns+` FROM channel_daily_snapshots WHERE channel_account_id = ? AND stat_date = ?`,
			channelID, statDate)); err == nil {
			curFollowers = existingFollowers(&sn)
			curNew = existingNewFollowers(&sn)
			curReads = existingReads(&sn)
			curPlays = existingPlays(&sn)
		}
		pick := func(cell string, current *int64) any {
			if strings.TrimSpace(cell) != "" {
				return parseMetricValue(cell)
			}
			if current == nil {
				return nil
			}
			return *current
		}
		snapshotID := newUUID()
		if _, err := s.Store.DB.Exec(
			`INSERT INTO channel_daily_snapshots (id, channel_account_id, stat_date, followers, new_followers, reads, plays, created_at)
			 VALUES (?, ?, ?, ?, ?, ?, ?, ?)
			 ON CONFLICT(channel_account_id, stat_date) DO UPDATE SET
			   followers = excluded.followers, new_followers = excluded.new_followers,
			   reads = excluded.reads, plays = excluded.plays`,
			snapshotID, channelID, statDate,
			pick(values["followers"], curFollowers),
			pick(values["newFollowers"], curNew),
			pick(values["reads"], curReads),
			pick(values["plays"], curPlays),
			store.NowISO()); err != nil {
			failed = append(failed, map[string]any{"row": rowIndex + 2, "message": "写入失败：" + err.Error()})
			continue
		}
		if strings.TrimSpace(values["followers"]) != "" {
			if v := parseMetricValue(values["followers"]); v != nil {
				_, _ = s.Store.DB.Exec(`UPDATE channel_accounts SET followers = ?, updated_at = ? WHERE id = ?`,
					*v, store.NowISO(), channelID)
			}
		}
		snapshots++
	}
	result["snapshots"] = snapshots
	result["createdChannels"] = createdChannels
	result["failed"] = failed
	writeOK(w, result)
}
