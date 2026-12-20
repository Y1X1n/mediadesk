package api

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"net/http"
	"os/exec"

	"runtime"
	"strings"

	"mediadesk-go/internal/analytics"
	"mediadesk-go/internal/collectors"
	"mediadesk-go/internal/store"
)

func (s *Server) collectorOrErr(w http.ResponseWriter) bool {
	if s.Collector == nil {
		s.writeErr(w, "ERR_UNSUPPORTED", "采集服务未初始化。")
		return false
	}
	return true
}

var douyinProfileRe = store.DouyinProfile

type resolvedTarget struct {
	target collectors.Target
	xReady bool
	id     string
}

// resolvePortalTarget resolves a channel/creator from the request object.
func (s *Server) resolvePortalTarget(id string, benchmark bool) (resolvedTarget, string) {
	if benchmark {
		var platform, profileURL string
		var profile sql.NullString
		err := s.Store.DB.QueryRow(
			`SELECT platform, profile_url FROM tracked_creators WHERE id = ? AND `+store.CreatorCanCollect, id).
			Scan(&platform, &profile)
		if err != nil {
			return resolvedTarget{}, "对标博主不存在。"
		}
		if profile.Valid {
			profileURL = profile.String
		}
		if platform != "douyin" {
			return resolvedTarget{}, "当前对标采集窗口仅接收抖音主页；其他平台可通过 CSV 导入。"
		}
		if !douyinProfileRe.MatchString(profileURL) {
			return resolvedTarget{}, "请使用该博主的完整抖音主页链接添加对标账号。"
		}
		u, _ := parseURL(profileURL)
		return resolvedTarget{
			target: collectors.Target{
				Kind: "creator", ID: id, Platform: platform, Mode: "benchmark",
				URL: profileURL, ExpectedPath: u.Path, Origin: u.Scheme + "://" + u.Host,
			},
			id: id,
		}, ""
	}
	var platform string
	var profileURL, platformUID sql.NullString
	err := s.Store.DB.QueryRow(
		`SELECT platform, profile_url, platform_uid FROM channel_accounts WHERE id = ? AND auth_mode<>'douyin_open'`, id).
		Scan(&platform, &profileURL, &platformUID)
	if err != nil {
		return resolvedTarget{}, "渠道账号不存在。"
	}
	url := collectors.PlatformURLs[platform]
	if url == "" {
		return resolvedTarget{}, "该平台暂不支持作品采集（支持抖音、视频号、小红书、B站、YouTube 与 X 粉丝）。"
	}
	uidStr := ""
	if platformUID.Valid {
		uidStr = platformUID.String
	}
	if platform == "youtube" && uidStr != "" {
		url = "https://studio.youtube.com/channel/" + uidStr + "/videos/upload"
	}
	if platform == "x" {
		if profileURL.Valid && profileURL.String != "" {
			url = profileURL.String
		} else if uidStr != "" {
			url = "https://x.com/" + strings.TrimPrefix(uidStr, "@")
		}
	}
	u, _ := parseURL(url)
	xReady := (profileURL.Valid && profileURL.String != "") || (platformUID.Valid && platformUID.String != "")
	return resolvedTarget{
		target: collectors.Target{
			Kind: "channel", ID: id, Platform: platform, Mode: platform,
			URL: url, ExpectedPath: u.Path, Origin: u.Scheme + "://" + u.Host, XReady: xReady,
			PlatformUID: uidStr,
		},
		xReady: xReady,
		id:     id,
	}, ""
}

func parseURL(raw string) (parsedURL, error) {
	// minimal URL split sufficient for origin/path derivation
	schemeEnd := strings.Index(raw, "://")
	if schemeEnd < 0 {
		return parsedURL{Scheme: "https"}, nil
	}
	scheme := raw[:schemeEnd]
	rest := raw[schemeEnd+3:]
	hostEnd := strings.Index(rest, "/")
	if hostEnd < 0 {
		return parsedURL{Scheme: scheme, Host: rest, Path: "/"}, nil
	}
	return parsedURL{Scheme: scheme, Host: rest[:hostEnd], Path: rest[hostEnd:]}, nil
}

type parsedURL struct{ Scheme, Host, Path string }

func (s *Server) handlePortalOpen(w http.ResponseWriter, args []json.RawMessage) {
	if !s.collectorOrErr(w) {
		return
	}
	platform := argString(args, 0)
	if platform == "" {
		platform = strField(argObject(args, 0), "platform")
	}
	url := collectors.PortalURLs[platform]
	if url == "" {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "未知平台："+platform)
		return
	}
	if err := s.Collector.OpenPortal(context.Background(), platform, url); err != nil {
		s.writeErr(w, "ERR_IO", err.Error())
		return
	}
	s.Broadcast("portal", map[string]any{"platform": platform, "action": "open"})
	writeOK(w, map[string]any{"opened": true, "platform": platform})
}

func (s *Server) handlePortalSessionStatus(w http.ResponseWriter) {
	if !s.collectorOrErr(w) {
		return
	}
	writeOK(w, s.Collector.PortalSessionStatus(context.Background()))
}

func (s *Server) handlePortalCollect(w http.ResponseWriter, args []json.RawMessage) {
	if !s.collectorOrErr(w) {
		return
	}
	obj := argObject(args, 0)
	// Accept both the object form {id,benchmark,action} and the frontend's
	// bare-arg form collect(id, benchmark, action).
	id := strField(obj, "id")
	if id == "" {
		id = argString(args, 0)
	}
	benchmark := obj["benchmark"] == true
	if len(args) > 1 {
		var benchFlag bool
		if json.Unmarshal(args[1], &benchFlag) == nil {
			benchmark = benchFlag
		}
	}
	action := strField(obj, "action")
	if action == "" && len(args) > 2 {
		action = argString(args, 2)
	}
	resolved, errMsg := s.resolvePortalTarget(id, benchmark)
	if errMsg != "" {
		s.writeErr(w, "ERR_NOT_FOUND", errMsg)
		return
	}
	engine := resolved.target
	switch action {
	case "folder":
		folder := s.Collector.FolderPath(s.Store.WorkspaceRoot, engine.Mode, engine.ID)
		var cmdName string
		var cmdArgs []string
		switch runtime.GOOS {
		case "darwin":
			cmdName, cmdArgs = "open", []string{folder}
		case "windows":
			cmdName, cmdArgs = "explorer.exe", []string{folder}
		default:
			cmdName, cmdArgs = "xdg-open", []string{folder}
		}
		if err := exec.Command(cmdName, cmdArgs...).Start(); err != nil {
			s.writeErr(w, "ERR_IO", err.Error())
			return
		}
		writeOK(w, map[string]any{"at": "", "rows": []any{}})
	case "latest":
		payload, err := s.Collector.LatestSnapshot(engine.Mode, engine.ID)
		if err != nil {
			s.writeErr(w, "ERR_IO", err.Error())
			return
		}
		if payload == nil {
			writeOK(w, map[string]any{"rows": []any{}, "at": ""})
			return
		}
		writeOK(w, payload)
	case "followers":
		if engine.Kind != "channel" {
			s.writeErr(w, "ERR_INVALID_ARGUMENT", "粉丝趋势只适用于自有渠道账号。")
			return
		}
		if s.Analytics == nil {
			s.writeErr(w, "ERR_UNSUPPORTED", "分析服务未初始化。")
			return
		}
		daily, err := s.Analytics.ListFollowersDaily(engine.ID, 30)
		if err != nil {
			s.writeErr(w, "ERR_DB", err.Error())
			return
		}
		works, _ := s.Analytics.ListChannelWorks(engine.ID, 10000)
		writeOK(w, map[string]any{
			"at": "", "rows": []any{}, "followersDaily": daily, "worksCount": len(works),
		})
	case "open":
		if err := s.Collector.OpenTargetFor(context.Background(), engine); err != nil {
			s.writeErr(w, "ERR_IO", err.Error())
			return
		}
		s.Broadcast("portal", map[string]any{"action": "open"})
		writeOK(w, map[string]any{"rows": []any{}, "at": ""})
	case "capture":
		engine.XReady = resolved.xReady
		result, err := s.Collector.Capture(context.Background(), engine)
		if err != nil {
			var gateErr *collectors.HumanGateError
			if errors.As(err, &gateErr) {
				s.writeErr(w, "ERR_NEEDS_HUMAN_ACTION", gateErr.Reason+"。请在专用 Chrome 窗口完成登录或验证后重试。")
				return
			}
			s.writeErr(w, "ERR_IO", err.Error())
			return
		}
		rows := result.Rows
		if rows == nil {
			rows = []analytics.CollectedRow{}
		}
		s.Broadcast("portal", map[string]any{"action": "capture"})
		writeOK(w, map[string]any{
			"at": result.At, "rows": rows,
			"followers":       result.Followers,
			"followersResult": result.FollowersResult,
		})
	default:
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "未知的采集动作。")
	}
}
