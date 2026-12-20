package api

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"net/http"
	"sort"
	"strings"
	"time"

	"mediadesk-go/internal/store"
)

// The 系统 page mirrors the 麦田 system console: run-state tiles, platform
// login doctor, schedules, integrations, recent activity.
var systemPlatforms = []struct{ ID, Name string }{
	{"wechat", "公众号"},
	{"xiaohongshu", "小红书"},
	{"douyin", "抖音"},
	{"channels", "视频号"},
	{"bilibili", "B站"},
	{"youtube", "YouTube"},
	{"x", "X"},
	{"tiktok", "TikTok"},
}

const (
	systemDisabledKey  = "system.disabledPlatforms"
	systemDoctorKey    = "system.doctor"
	systemSchedulesKey = "system.schedules"
)

func systemPlatformName(id string) string {
	for _, p := range systemPlatforms {
		if p.ID == id {
			return p.Name
		}
	}
	return ""
}

type SystemScheduleCollect struct {
	Mode    string   `json:"mode"`
	Minutes int      `json:"minutes,omitempty"`
	Times   []string `json:"times,omitempty"`
}

type SystemSchedules struct {
	Collect SystemScheduleCollect `json:"collect"`
}

// Collection is manual by default: background auto-collection only starts
// after the user explicitly turns it on in 系统 → 自动调度.
func defaultSystemSchedules() SystemSchedules {
	return SystemSchedules{Collect: SystemScheduleCollect{Mode: "off"}}
}

func (s *Server) systemDisabledList() []string {
	out := []string{}
	var raw []string
	if ok, _ := s.Store.GetSetting(systemDisabledKey, &raw); ok {
		for _, id := range raw {
			if systemPlatformName(id) != "" {
				out = append(out, id)
			}
		}
	}
	return out
}

func (s *Server) systemDisabledSet() map[string]bool {
	set := map[string]bool{}
	for _, id := range s.systemDisabledList() {
		set[id] = true
	}
	return set
}

func (s *Server) systemSchedules() SystemSchedules {
	var raw SystemSchedules
	if ok, _ := s.Store.GetSetting(systemSchedulesKey, &raw); !ok {
		return defaultSystemSchedules()
	}
	switch raw.Collect.Mode {
	case "off":
		return SystemSchedules{Collect: SystemScheduleCollect{Mode: "off"}}
	case "daily":
		if len(raw.Collect.Times) == 0 {
			return defaultSystemSchedules()
		}
		return raw
	case "interval":
		if raw.Collect.Minutes < 1 || raw.Collect.Minutes > 1440 {
			raw.Collect.Minutes = 5
		}
		return raw
	default:
		return defaultSystemSchedules()
	}
}

func (s *Server) handleSystemOverview(w http.ResponseWriter) {
	out := map[string]any{}
	out["service"] = map[string]any{
		"version":        s.Version,
		"workspaceRoot":  s.Store.WorkspaceRoot,
		"dbPath":         s.Store.DBPath,
		"schemaVersion":  s.Store.SchemaVersion,
		"sqliteReadable": true,
	}

	disabled := s.systemDisabledList()
	disabledSet := s.systemDisabledSet()
	doctors := map[string]map[string]any{}
	if ok, _ := s.Store.GetSetting(systemDoctorKey, &doctors); !ok {
		doctors = map[string]map[string]any{}
	}

	channelsByPlatform := map[string][]map[string]any{}
	rows, err := s.Store.Reader().Query(`SELECT id, platform, COALESCE(handle_name,''), COALESCE(auth_mode,'manual'),
		platform_uid, last_synced_at FROM channel_accounts ORDER BY created_at`)
	if err == nil {
		for rows.Next() {
			var id, platform, handle, auth string
			var uidN, syncedN sql.NullString
			if rows.Scan(&id, &platform, &handle, &auth, &uidN, &syncedN) != nil {
				continue
			}
			channelsByPlatform[platform] = append(channelsByPlatform[platform], map[string]any{
				"id": id, "handleName": handle, "authMode": auth,
				"platformUid": nullString(uidN), "lastSyncedAt": nullString(syncedN),
			})
		}
		rows.Close()
	}

	platforms := make([]map[string]any, 0, len(systemPlatforms))
	for _, p := range systemPlatforms {
		var doctor any
		if d, ok := doctors[p.ID]; ok && d != nil {
			doctor = d
		}
		chans := channelsByPlatform[p.ID]
		if chans == nil {
			chans = []map[string]any{}
		}
		var lastSynced any
		for _, ch := range chans {
			if v, ok := ch["lastSyncedAt"].(string); ok && (lastSynced == nil || v > lastSynced.(string)) {
				lastSynced = v
			}
		}
		platforms = append(platforms, map[string]any{
			"id": p.ID, "name": p.Name, "disabled": disabledSet[p.ID],
			"doctor": doctor, "channels": chans, "lastSyncedAt": lastSynced,
		})
	}
	out["platforms"] = platforms
	out["disabledPlatforms"] = disabled

	sourceOut := []map[string]any{}
	if s.Sources != nil {
		if list, err := s.Sources.List(); err == nil {
			for _, src := range list {
				sourceOut = append(sourceOut, map[string]any{
					"id": src.ID, "platform": src.Platform, "provider": src.Provider,
					"authStatus": src.AuthStatus, "healthOk": src.Health.OK,
					"detail": src.Health.Detail, "checkedAt": src.Health.CheckedAt,
				})
			}
		}
	}
	out["sources"] = sourceOut
	out["schedules"] = s.systemSchedules()

	running, failed, done := 0, 0, 0
	jobRows, jerr := s.Store.Reader().Query(`SELECT state, COUNT(*) FROM jobs GROUP BY state`)
	if jerr == nil {
		for jobRows.Next() {
			var state string
			var n int
			if jobRows.Scan(&state, &n) != nil {
				continue
			}
			switch state {
			case "queued", "running":
				running += n
			case "failed":
				failed += n
			case "done", "partial":
				done += n
			}
		}
		jobRows.Close()
	}
	recent := s.researchRecentJobs(s.Store.Reader())
	stateText := map[string]string{
		"queued": "排队中", "running": "运行中", "done": "已完成", "partial": "部分完成",
		"failed": "失败", "cancelled": "已取消", "interrupted": "已中断",
	}
	activity := make([]map[string]any, 0, len(recent))
	for _, job := range recent {
		state, _ := job["state"].(string)
		text := fmt.Sprintf("%v · %s", job["type"], stateText[state])
		if errText, _ := job["errorText"].(string); errText != "" {
			text += "（" + errText + "）"
		}
		activity = append(activity, map[string]any{"ts": job["updatedAt"], "kind": "job", "text": text})
	}
	out["jobs"] = map[string]any{"running": running, "failed": failed, "done": done, "recent": recent}
	out["activity"] = activity
	writeOK(w, out)
}

func (s *Server) handleSystemDoctor(w http.ResponseWriter, args []json.RawMessage) {
	if s.Collector == nil {
		s.writeErr(w, "ERR_UNSUPPORTED", "采集服务未初始化，无法执行平台体检。")
		return
	}
	obj := argObject(args, 0)
	platform := strField(obj, "platform")
	if platform == "" {
		platform = argString(args, 0)
	}
	doctors := map[string]map[string]any{}
	if ok, _ := s.Store.GetSetting(systemDoctorKey, &doctors); !ok || doctors == nil {
		doctors = map[string]map[string]any{}
	}
	if platform != "" {
		if systemPlatformName(platform) == "" {
			s.writeErr(w, "ERR_INVALID_ARGUMENT", "未知平台："+platform)
			return
		}
		if s.systemDisabledSet()[platform] {
			s.writeErr(w, "ERR_INVALID_ARGUMENT", "该平台已停用，先启用再检查。")
			return
		}
		result, err := s.Collector.PlatformDoctor(context.Background(), platform, "")
		if err != nil {
			s.writeErr(w, "ERR_IO", err.Error())
			return
		}
		doctors[platform] = result
		if err := s.Store.SetSetting(systemDoctorKey, doctors); err != nil {
			s.writeErr(w, "ERR_DB", err.Error())
			return
		}
		writeOK(w, result)
		return
	}
	disabled := s.systemDisabledSet()
	results := []map[string]any{}
	for _, p := range systemPlatforms {
		if disabled[p.ID] {
			continue
		}
		result, err := s.Collector.PlatformDoctor(context.Background(), p.ID, "")
		if err != nil {
			result = map[string]any{
				"platform": p.ID, "loggedIn": false, "state": "error",
				"reason": err.Error(), "at": store.NowISO(),
			}
		}
		doctors[p.ID] = result
		results = append(results, result)
	}
	if err := s.Store.SetSetting(systemDoctorKey, doctors); err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	writeOK(w, results)
}

func (s *Server) handleSystemSetPlatform(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	platform := strField(obj, "platform")
	disabled, ok := obj["disabled"].(bool)
	if !ok || systemPlatformName(platform) == "" {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "请指定平台与启停状态。")
		return
	}
	set := s.systemDisabledSet()
	if disabled {
		set[platform] = true
	} else {
		delete(set, platform)
	}
	next := []string{}
	for _, p := range systemPlatforms {
		if set[p.ID] {
			next = append(next, p.ID)
		}
	}
	if err := s.Store.SetSetting(systemDisabledKey, next); err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	writeOK(w, map[string]any{"platform": platform, "disabled": disabled, "disabledPlatforms": next})
}

func validClockTime(v string) bool {
	_, err := time.Parse("15:04", v)
	return err == nil && len(v) == 5
}

func (s *Server) handleSystemSaveSchedules(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	collectRaw, ok := obj["collect"].(map[string]any)
	if !ok {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "缺少 collect 调度。")
		return
	}
	mode := strings.TrimSpace(strField(collectRaw, "mode"))
	next := SystemSchedules{Collect: SystemScheduleCollect{Mode: mode}}
	switch mode {
	case "off":
	case "interval":
		minutes := 5
		if v, ok := collectRaw["minutes"].(float64); ok {
			minutes = int(v)
		}
		if minutes < 1 || minutes > 1440 {
			s.writeErr(w, "ERR_INVALID_ARGUMENT", "间隔分钟需在 1–1440 之间。")
			return
		}
		next.Collect.Minutes = minutes
	case "daily":
		times := []string{}
		if arr, ok := collectRaw["times"].([]any); ok {
			for _, raw := range arr {
				t := strings.TrimSpace(fmt.Sprint(raw))
				if !validClockTime(t) {
					s.writeErr(w, "ERR_INVALID_ARGUMENT", "时间格式需为 HH:MM（如 09:00）。")
					return
				}
				if !containsString(times, t) {
					times = append(times, t)
				}
			}
		}
		if len(times) == 0 || len(times) > 4 {
			s.writeErr(w, "ERR_INVALID_ARGUMENT", "每日调度需 1–4 个时间点。")
			return
		}
		sort.Strings(times)
		next.Collect.Times = times
	default:
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "调度模式仅支持 interval / daily / off。")
		return
	}
	if err := s.Store.SetSetting(systemSchedulesKey, next); err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	writeOK(w, next)
}

func containsString(list []string, v string) bool {
	for _, item := range list {
		if item == v {
			return true
		}
	}
	return false
}
