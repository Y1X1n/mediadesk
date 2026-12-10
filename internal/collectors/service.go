package collectors

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"mediadesk-go/internal/analytics"
	"mediadesk-go/internal/store"
)

// PlatformURLs are the works-list pages opened in the dedicated Chrome.
var PlatformURLs = map[string]string{
	"douyin":      "https://creator.douyin.com/creator-micro/content/manage",
	"channels":    "https://channels.weixin.qq.com/platform/post/list",
	"xiaohongshu": "https://creator.xiaohongshu.com/new/note-manager",
	"bilibili":    "https://member.bilibili.com/platform/upload-manager/article",
	"youtube":     "https://studio.youtube.com/",
	"x":           "https://x.com/",
}

// PortalURLs are official creator backends opened for manual login/viewing.
var PortalURLs = map[string]string{
	"wechat":      "https://mp.weixin.qq.com/",
	"xiaohongshu": "https://creator.xiaohongshu.com/",
	"douyin":      "https://creator.douyin.com/",
	"channels":    "https://channels.weixin.qq.com/",
	"bilibili":    "https://member.bilibili.com/",
	"youtube":     "https://studio.youtube.com/",
	"x":           "https://x.com/",
}

var PortalDomains = map[string][]string{
	"wechat":      {"mp.weixin.qq.com", "open.weixin.qq.com", "weixin.qq.com", "qq.com"},
	"xiaohongshu": {"creator.xiaohongshu.com", "xiaohongshu.com", "xhslink.com"},
	"douyin":      {"creator.douyin.com", "douyin.com", "sso.douyin.com", "open.douyin.com", "bytedance.com", "snssdk.com"},
	"channels":    {"channels.weixin.qq.com", "mp.weixin.qq.com", "open.weixin.qq.com", "weixin.qq.com", "qq.com"},
	"bilibili":    {"member.bilibili.com", "passport.bilibili.com", "bilibili.com"},
	"youtube":     {"studio.youtube.com", "youtube.com", "accounts.google.com", "myaccount.google.com", "google.com"},
	"x":           {"x.com", "twitter.com", "accounts.google.com", "appleid.apple.com"},
}

type Target struct {
	Kind         string // "channel" | "creator"
	ID           string
	Platform     string
	Mode         string // platform or "benchmark"
	URL          string
	ExpectedPath string
	Origin       string
	XReady       bool
	PlatformUID  string
}

type CaptureResult struct {
	At              string                           `json:"at"`
	Rows            []analytics.CollectedRow         `json:"rows"`
	Followers       *int64                           `json:"followers"`
	FollowersResult *analytics.FollowerCollectResult `json:"followersResult"`
}

type Service struct {
	Store     *store.Store
	Secrets   *store.Secrets
	UserData  string
	Analytics *analytics.Service

	mu      sync.Mutex
	drivers map[string]*ChromeCdpDriver
	locks   map[string]bool
	cancel  context.CancelFunc
	bridge  *http.Server
	wg      sync.WaitGroup
}

func NewService(st *store.Store, secrets *store.Secrets, userDataDir string) *Service {
	return &Service{
		Store: st, Secrets: secrets, UserData: userDataDir,
		Analytics: analytics.New(st),
		drivers:   map[string]*ChromeCdpDriver{},
		locks:     map[string]bool{},
	}
}

func CollectionKey(workspaceRoot, mode, id string) string {
	data, _ := json.Marshal([]string{workspaceRoot, mode, id})
	sum := sha256.Sum256(data)
	return hex.EncodeToString(sum[:])
}

func (s *Service) FolderPath(workspaceRoot, mode, id string) string {
	return filepath.Join(workspaceRoot, "collection", CollectionKey(workspaceRoot, mode, id))
}

func lockKey(workspaceRoot, mode, id string) string {
	return workspaceRoot + "|" + mode + "|" + id
}

func (s *Service) tryLock(key string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.locks[key] {
		return false
	}
	s.locks[key] = true
	return true
}

func (s *Service) unlock(key string) {
	s.mu.Lock()
	delete(s.locks, key)
	s.mu.Unlock()
}

func (s *Service) driverFor(mode, id string) *ChromeCdpDriver {
	key := lockKey(s.Store.WorkspaceRoot, mode, id)
	s.mu.Lock()
	defer s.mu.Unlock()
	if d, ok := s.drivers[key]; ok {
		return d
	}
	profileKey := CollectionKey(s.Store.WorkspaceRoot, mode, id)
	driver := NewChromeCdpDriver(ChromeCdpOptions{
		ProfileDir: filepath.Join(s.UserData, "chrome-profiles", profileKey),
		Port:       ChromePortForKey(profileKey),
	})
	s.drivers[key] = driver
	return driver
}

func (s *Service) portalDriverFor(platform string) *ChromeCdpDriver {
	return s.driverFor("portal", platform)
}

// OpenTargetFor opens (or navigates) the dedicated Chrome tab for a target.
func (s *Service) OpenTargetFor(ctx context.Context, target Target) error {
	driver := s.driverFor(target.Mode, target.ID)
	return driver.OpenTarget(ctx, target.URL)
}

// OpenPortal opens the official backend in the shared portal Chrome profile.
func (s *Service) OpenPortal(ctx context.Context, platform, url string) error {
	driver := s.portalDriverFor(platform)
	return driver.OpenTarget(ctx, url)
}

// PortalSessionStatus reports per-platform login presence without reading values.
func (s *Service) PortalSessionStatus(ctx context.Context) map[string]bool {
	out := map[string]bool{}
	s.mu.Lock()
	driversCopy := map[string]*ChromeCdpDriver{}
	for k, v := range s.drivers {
		driversCopy[k] = v
	}
	s.mu.Unlock()
	for platform := range PortalURLs {
		key := lockKey(s.Store.WorkspaceRoot, "portal", platform)
		driver, ok := driversCopy[key]
		if !ok {
			out[platform] = false
			continue
		}
		out[platform] = driver.HasCookiesForDomains(ctx, PortalDomains[platform])
	}
	return out
}

func (s *Service) lockKeyFor(mode, id string) string {
	return lockKey(s.Store.WorkspaceRoot, mode, id)
}

func (s *Service) writeSnapshot(mode, id string, payload map[string]any) error {
	folder := s.FolderPath(s.Store.WorkspaceRoot, mode, id)
	if err := os.MkdirAll(folder, 0o755); err != nil {
		return err
	}
	data, err := json.Marshal(payload)
	if err != nil {
		return err
	}
	file := filepath.Join(folder, fmt.Sprintf("%d-%s", time.Now().UnixMilli(), randomHex(8)))
	tmp := file + ".tmp"
	if err := os.WriteFile(tmp, data, 0o644); err != nil {
		return err
	}
	return os.Rename(tmp, file+".json")
}

func randomHex(bytesLen int) string {
	b := make([]byte, bytesLen)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}

// LatestSnapshot returns the most recent snapshot payload, or nil.
func (s *Service) LatestSnapshot(mode, id string) (map[string]any, error) {
	folder := s.FolderPath(s.Store.WorkspaceRoot, mode, id)
	entries, err := os.ReadDir(folder)
	if err != nil {
		if os.IsNotExist(err) {
			return nil, nil
		}
		return nil, err
	}
	latest := ""
	for _, e := range entries {
		if strings.HasSuffix(e.Name(), ".json") && e.Name() > latest {
			latest = e.Name()
		}
	}
	if latest == "" {
		return nil, nil
	}
	data, err := os.ReadFile(filepath.Join(folder, latest))
	if err != nil {
		return nil, err
	}
	var payload map[string]any
	if err := json.Unmarshal(data, &payload); err != nil {
		return nil, err
	}
	return payload, nil
}

// PersistRows is the shared persistence path for in-app capture and bridge import.
func (s *Service) PersistRows(
	target Target,
	platform string,
	rows any,
	followers *int64,
	followersResult *analytics.FollowerCollectResult,
	uid *string,
) (at string, count int, err error) {
	atTime := time.Now()
	at = atTime.UTC().Format("2006-01-02T15:04:05.000Z")
	effectiveFollowers := followers
	if followersResult != nil {
		effectiveFollowers = &followersResult.Total
	}
	if target.Kind == "channel" && followersResult != nil {
		if _, _, ferr := s.Analytics.SaveFollowersDaily(target.ID, *followersResult, atTime); ferr != nil {
			log.Printf("粉丝历史落盘失败（作品仍会落盘）: %v", ferr)
		}
	}
	rowsList, _ := rows.([]any)
	followersOnly := target.Kind == "channel" && rowsList != nil && len(rowsList) == 0
	// rows may arrive as []CollectedRow from in-process capture; detect via JSON length instead.
	if !followersOnly {
		if arr, ok := rows.([]analytics.CollectedRow); ok && len(arr) == 0 && target.Kind == "channel" {
			followersOnly = true
		}
	}
	if target.Kind == "creator" {
		c, _, _, err := s.Analytics.ImportCollectedCreatorWorks(target.ID, rows, effectiveFollowers, atTime)
		if err != nil {
			return at, 0, err
		}
		count = c
	} else if followersOnly {
		count = 0
		if err := s.Analytics.RecordSnapshot(target.ID, "", effectiveFollowers, nil); err != nil {
			return at, 0, err
		}
	} else {
		c, _, err := s.Analytics.SaveCollectedChannelWorks(target.ID, rows, effectiveFollowers, uid, atTime)
		if err != nil {
			return at, 0, err
		}
		count = c
	}
	payload := map[string]any{
		"at": at, "rows": rows, "mode": target.Mode, "platform": platform,
		"id": target.ID, "followers": effectiveFollowers,
		"followersResult": followersResult, "uid": uid,
	}
	if err := s.writeSnapshot(target.Mode, target.ID, payload); err != nil {
		return at, count, err
	}
	return at, count, nil
}

// Capture runs a full collection for a target in its dedicated Chrome.

func splitOriginPath(raw string) (string, string) {
	schemeEnd := strings.Index(raw, "://")
	if schemeEnd < 0 {
		return "", "/"
	}
	rest := raw[schemeEnd+3:]
	slash := strings.Index(rest, "/")
	if slash < 0 {
		return raw, "/"
	}
	return raw[:schemeEnd+3] + rest[:slash], rest[slash:]
}

func (s *Service) Capture(ctx context.Context, target Target) (CaptureResult, error) {
	key := lockKey(s.Store.WorkspaceRoot, target.Mode, target.ID)
	s.mu.Lock()
	driver, hasDriver := s.drivers[key]
	s.mu.Unlock()
	if !hasDriver {
		return CaptureResult{}, fmt.Errorf("请先打开采集窗口（专用 Chrome），登录并确认作品列表后再采集")
	}
	if !s.tryLock(key) {
		return CaptureResult{}, fmt.Errorf("该账号正在采集，请稍后再试")
	}
	defer s.unlock(key)
	return s.captureWithDriver(ctx, driver, target)
}

// captureWithDriver runs works+followers collection on an already-opened
// driver and persists the result. Callers hold the per-target lock.
func (s *Service) captureWithDriver(ctx context.Context, driver *ChromeCdpDriver, target Target) (CaptureResult, error) {
	originVal, _ := driver.EvaluateValue(ctx, "location.origin")
	pathVal, _ := driver.EvaluateValue(ctx, "location.pathname")
	originStr, _ := originVal.(string)
	pathStr, _ := pathVal.(string)
	if originStr != target.Origin || (target.Kind == "creator" && strings.TrimSuffix(pathStr, "/") != strings.TrimSuffix(target.ExpectedPath, "/")) {
		return CaptureResult{}, fmt.Errorf("请回到指定账号的作品列表页再采集")
	}
	var rows []analytics.CollectedRow
	var followersNum *int64
	var followersResult *analytics.FollowerCollectResult
	var uidOut *string
	if target.Kind == "creator" {
		result, err := CollectByPlatform(ctx, driver, target.Platform, &BenchmarkTarget{ExpectedPath: target.ExpectedPath, Origin: target.Origin})
		if err != nil {
			return CaptureResult{}, err
		}
		rows = result.Rows
		followersNum = result.Followers
	} else if target.Platform == "youtube" {
		if strings.TrimSpace(target.PlatformUID) == "" {
			return CaptureResult{}, fmt.Errorf("该 YouTube 渠道账号缺少 Channel ID，无法采集作品。")
		}
		result, err := CollectYoutubeWorks(ctx, driver, target.PlatformUID)
		if err != nil {
			return CaptureResult{}, err
		}
		rows = result.Rows
		fr, ferr := CollectFollowersForDriver(ctx, driver, target.Platform)
		if ferr != nil {
			log.Printf("粉丝采集失败，作品仍会落盘: %v", ferr)
		} else {
			followersResult = &fr
			followersNum = &fr.Total
		}
	} else if target.Platform == "x" {
		if !target.XReady {
			return CaptureResult{}, fmt.Errorf("请先在该 X 渠道账号填写主页链接或平台 UID，采集才知道打开哪个主页。")
		}
		result, err := CollectXWorks(ctx, driver, target.URL)
		if err != nil {
			return CaptureResult{}, err
		}
		rows = result.Rows
		fr, ferr := CollectFollowersForDriver(ctx, driver, target.Platform)
		if ferr != nil {
			log.Printf("粉丝采集失败，作品仍会落盘: %v", ferr)
		} else {
			followersResult = &fr
			followersNum = &fr.Total
		}
	} else {
		result, err := CollectByPlatform(ctx, driver, target.Platform, nil)
		if err != nil {
			return CaptureResult{}, err
		}
		rows = result.Rows
		followersNum = result.Followers
		uidOut = result.UID
		fr, ferr := CollectFollowersForDriver(ctx, driver, target.Platform)
		if ferr != nil {
			log.Printf("粉丝采集失败，作品仍会落盘: %v", ferr)
		} else {
			followersResult = &fr
			followersNum = &fr.Total
		}
		if target.Platform == "channels" {
			_ = driver.OpenTarget(ctx, PlatformURLs["channels"])
			time.Sleep(2 * time.Second)
		}
	}
	if len(rows) == 0 && followersNum == nil {
		return CaptureResult{}, fmt.Errorf("没有识别到作品。请确认登录和作品列表，加载后再采集。")
	}
	at, _, err := s.PersistRows(target, target.Platform, rows, followersNum, followersResult, uidOut)
	if err != nil {
		return CaptureResult{}, err
	}
	if rows == nil {
		rows = []analytics.CollectedRow{}
	}
	return CaptureResult{At: at, Rows: rows, Followers: followersNum, FollowersResult: followersResult}, nil
}

// PlatformDoctor probes login state for a platform (optionally a specific
// channel's dedicated profile) without reading cookie values.
func (s *Service) PlatformDoctor(ctx context.Context, platform, channelID string) (map[string]any, error) {
	homeURLs := map[string]string{
		"douyin":      "https://creator.douyin.com/creator-micro/home",
		"xiaohongshu": "https://creator.xiaohongshu.com/",
		"bilibili":    "https://member.bilibili.com/platform/home",
		"channels":    "https://channels.weixin.qq.com/platform",
		"wechat":      "https://mp.weixin.qq.com/",
		"youtube":     "https://studio.youtube.com/",
		"x":           "https://x.com/home",
	}
	homeURL := homeURLs[platform]
	if homeURL == "" {
		return nil, fmt.Errorf("未知平台：%s", platform)
	}
	var driver *ChromeCdpDriver
	if channelID != "" {
		driver = s.driverFor(platform, channelID)
	} else {
		profileKey := CollectionKey(s.Store.WorkspaceRoot, platform, "doctor-"+platform)
		driver = NewChromeCdpDriver(ChromeCdpOptions{
			ProfileDir: filepath.Join(s.UserData, "chrome-profiles", profileKey),
			Port:       ChromePortForKey(profileKey),
			Headless:   true,
		})
		defer func() {
			_ = driver.CloseTarget(ctx)
			if driver.WasLaunchedByUs() {
				_ = driver.CloseBrowser(ctx)
			}
		}()
	}
	if err := driver.OpenTarget(ctx, homeURL); err != nil {
		return nil, err
	}
	now := store.NowISO()
	if err := CheckHumanGate(ctx, driver); err != nil {
		if IsHumanGate(err) {
			return map[string]any{
				"platform": platform, "loggedIn": false,
				"state": "needs_human_action", "reason": err.Error(), "at": now,
			}, nil
		}
		return nil, err
	}
	loggedIn := driver.HasCookiesForDomains(ctx, PortalDomains[platform])
	state := "ok"
	reason := ""
	if !loggedIn {
		state = "needs_human_action"
		reason = "未检测到登录 Cookie，请在专用 Chrome 窗口完成登录"
	}
	return map[string]any{
		"platform": platform, "loggedIn": loggedIn,
		"state": state, "reason": reason, "at": now,
	}, nil
}

// SyncAll runs doctor-style open + full capture for one channel.
func (s *Service) SyncAll(ctx context.Context, channelID string) (map[string]any, error) {
	var platform, handleName string
	var profileURL, platformUID sql.NullString
	err := s.Store.DB.QueryRow(
		`SELECT platform, handle_name, profile_url, platform_uid FROM channel_accounts WHERE id = ?`, channelID).
		Scan(&platform, &handleName, &profileURL, &platformUID)
	if err != nil {
		return nil, fmt.Errorf("渠道账号不存在")
	}
	target := Target{Kind: "channel", ID: channelID, Platform: platform, Mode: platform}
	if platformUID.Valid {
		target.PlatformUID = platformUID.String
	}
	switch platform {
	case "youtube":
		if target.PlatformUID != "" {
			target.URL = "https://studio.youtube.com/channel/" + target.PlatformUID + "/videos/upload"
		} else {
			target.URL = PlatformURLs["youtube"]
		}
	case "x":
		if profileURL.Valid && profileURL.String != "" {
			target.URL = profileURL.String
			target.XReady = true
		} else if target.PlatformUID != "" {
			target.URL = "https://x.com/" + strings.TrimPrefix(target.PlatformUID, "@")
			target.XReady = true
		} else {
			target.URL = PlatformURLs["x"]
		}
	default:
		target.URL = PlatformURLs[platform]
	}
	if target.URL == "" {
		return nil, fmt.Errorf("该平台暂不支持同步")
	}
	origin, path := splitOriginPath(target.URL)
	target.Origin = origin
	target.ExpectedPath = path
	if err := s.OpenTargetFor(ctx, target); err != nil {
		return nil, err
	}
	result, err := s.Capture(ctx, target)
	if err != nil {
		return nil, err
	}
	return map[string]any{
		"state": "ok", "worksCount": len(result.Rows),
		"followers": result.Followers, "at": result.At,
		"platform": platform, "handleName": handleName,
	}, nil
}

// ---------- bridge config & server ----------

type BridgeConfig struct {
	Port  int    `json:"port"`
	Token string `json:"token"`
}

func EnsureBridgeConfig(userDataDir string) (BridgeConfig, error) {
	path := filepath.Join(userDataDir, "bridge.json")
	if data, err := os.ReadFile(path); err == nil {
		var cfg BridgeConfig
		if json.Unmarshal(data, &cfg) == nil && len(cfg.Token) >= 32 && cfg.Port != 0 {
			return cfg, nil
		}
	}
	cfg := BridgeConfig{Port: 39271, Token: randomHex(24)}
	payload, _ := json.Marshal(cfg)
	if err := os.MkdirAll(userDataDir, 0o755); err != nil {
		return cfg, err
	}
	if err := os.WriteFile(path, payload, 0o600); err != nil {
		return cfg, err
	}
	return cfg, nil
}

func (s *Service) StartBridge() error {
	cfg, err := EnsureBridgeConfig(s.UserData)
	if err != nil {
		return err
	}
	mux := http.NewServeMux()
	mux.HandleFunc("/api/collect/import", s.handleBridgeImport(cfg.Token))
	server := &http.Server{
		Addr:    fmt.Sprintf("127.0.0.1:%d", cfg.Port),
		Handler: mux,
	}
	s.bridge = server
	go func() {
		if err := server.ListenAndServe(); err != nil && err != http.ErrServerClosed {
			log.Printf("Chrome 桥服务未启动: %v", err)
		}
	}()
	return nil
}

type bridgePayload struct {
	Platform        string                           `json:"platform"`
	Mode            string                           `json:"mode"`
	Benchmark       bool                             `json:"benchmark"`
	TargetID        string                           `json:"targetId"`
	ProfileURL      string                           `json:"profileUrl"`
	Rows            any                              `json:"rows"`
	Followers       *int64                           `json:"followers"`
	FollowersResult *analytics.FollowerCollectResult `json:"followersResult"`
	UID             *string                          `json:"uid"`
}

func tokenMatches(provided, expected string) bool {
	return subtle.ConstantTimeCompare([]byte(provided), []byte(expected)) == 1
}

func (s *Service) handleBridgeImport(token string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		writeJSON := func(status int, body map[string]any) {
			w.Header().Set("content-type", "application/json; charset=utf-8")
			w.Header().Set("access-control-allow-origin", "*")
			w.Header().Set("access-control-allow-headers", "content-type, authorization, x-mediadesk-token")
			w.Header().Set("access-control-allow-methods", "POST, OPTIONS")
			w.WriteHeader(status)
			_ = json.NewEncoder(w).Encode(body)
		}
		if r.Method == http.MethodOptions {
			writeJSON(204, map[string]any{})
			return
		}
		if r.Method != http.MethodPost {
			writeJSON(404, map[string]any{"ok": false, "error": map[string]any{"message": "接口不存在。"}})
			return
		}
		provided := strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
		if provided == "" {
			provided = r.Header.Get("x-mediadesk-token")
		}
		if !tokenMatches(provided, token) {
			writeJSON(401, map[string]any{"ok": false, "error": map[string]any{"message": "桥接令牌无效，请在扩展中填写 MediaDesk 显示的令牌。"}})
			return
		}
		body, err := io.ReadAll(io.LimitReader(r.Body, 10<<20))
		if err != nil {
			writeJSON(400, map[string]any{"ok": false, "error": map[string]any{"message": "回传数据读取失败。"}})
			return
		}
		var payload bridgePayload
		if err := json.Unmarshal(body, &payload); err != nil {
			writeJSON(400, map[string]any{"ok": false, "error": map[string]any{"message": "回传数据格式应为 JSON 对象。"}})
			return
		}
		platform := payload.Platform
		if platform == "xhs" {
			platform = "xiaohongshu"
		}
		supported := map[string]bool{"douyin": true, "channels": true, "xiaohongshu": true, "bilibili": true, "youtube": true, "x": true}
		if !supported[platform] {
			writeJSON(400, map[string]any{"ok": false, "error": map[string]any{"message": fmt.Sprintf("平台「%s」不支持回传采集。", payload.Platform)}})
			return
		}
		target, status, candidates, resolveErr := s.resolveBridgeTarget(payload, platform)
		if resolveErr != nil {
			resp := map[string]any{"ok": false, "error": map[string]any{"message": resolveErr.Error()}}
			if candidates != nil {
				resp["candidates"] = candidates
			}
			writeJSON(status, resp)
			return
		}
		key := s.lockKeyFor(target.Mode, target.ID)
		if !s.tryLock(key) {
			writeJSON(409, map[string]any{"ok": false, "error": map[string]any{"message": "该账号正在采集，请稍后再试。"}})
			return
		}
		defer s.unlock(key)
		at, count, err := s.PersistRows(target, platform, payload.Rows, payload.Followers, payload.FollowersResult, payload.UID)
		if err != nil {
			writeJSON(400, map[string]any{"ok": false, "error": map[string]any{"message": err.Error()}})
			return
		}
		followersValue := payload.Followers
		if payload.FollowersResult != nil {
			followersValue = &payload.FollowersResult.Total
		}
		writeJSON(200, map[string]any{"ok": true, "data": map[string]any{"at": at, "count": count, "followers": followersValue}})
	}
}

func (s *Service) resolveBridgeTarget(payload bridgePayload, platform string) (Target, int, []map[string]any, error) {
	benchmark := payload.Mode == "benchmark" || payload.Benchmark
	if benchmark {
		var id, creatorPlatform, profileURL string
		query := `SELECT id, platform, COALESCE(profile_url,'') FROM tracked_creators`
		// resolve by targetId first, then profileUrl
		find := func(where string, arg any) (string, string, bool) {
			var cid, cplatform, curl string
			err := s.Store.DB.QueryRow(query+where, arg).Scan(&cid, &cplatform, &curl)
			if err != nil {
				return "", "", false
			}
			id, creatorPlatform, profileURL = cid, cplatform, curl
			return cid, cplatform, true
		}
		found := false
		if payload.TargetID != "" {
			_, _, found = find(` WHERE id = ?`, payload.TargetID)
		}
		if !found && payload.ProfileURL != "" {
			wanted := strings.TrimSuffix(payload.ProfileURL, "/")
			rws, err := s.Store.DB.Query(`SELECT id, platform, COALESCE(profile_url,'') FROM tracked_creators`)
			if err == nil {
				defer rws.Close()
				for rws.Next() {
					var cid, cplatform, curl string
					if rws.Scan(&cid, &cplatform, &curl) == nil && strings.TrimSuffix(curl, "/") == wanted {
						id, creatorPlatform, profileURL = cid, cplatform, curl
						found = true
						break
					}
				}
			}
		}
		if !found {
			return Target{}, 409, nil, fmt.Errorf("未找到对应的对标账号。请先在 MediaDesk 添加该博主，或在扩展中填写其账号 ID。")
		}
		_ = profileURL
		return Target{Kind: "creator", ID: id, Platform: creatorPlatform, Mode: "benchmark"}, 0, nil, nil
	}
	type channelBrief struct {
		ID, HandleName string
	}
	query := `SELECT id, handle_name FROM channel_accounts WHERE platform = ? ORDER BY created_at`
	rws, err := s.Store.DB.Query(query, platform)
	if err != nil {
		return Target{}, 400, nil, err
	}
	defer rws.Close()
	channels := []channelBrief{}
	var chosen string
	for rws.Next() {
		var c channelBrief
		if rws.Scan(&c.ID, &c.HandleName) == nil {
			channels = append(channels, c)
			if payload.TargetID != "" && c.ID == payload.TargetID {
				chosen = c.ID
			}
		}
	}
	if chosen == "" && len(channels) == 1 {
		chosen = channels[0].ID
	}
	if chosen == "" {
		candidates := []map[string]any{}
		for _, c := range channels {
			candidates = append(candidates, map[string]any{"id": c.ID, "handleName": c.HandleName})
		}
		msg := "该平台还没有渠道账号。请先在 MediaDesk 新建渠道账号。"
		if len(channels) > 0 {
			msg = "该平台有多个渠道账号，请在扩展中填写目标账号 ID。"
		}
		return Target{}, 409, candidates, fmt.Errorf("%s", msg)
	}
	return Target{Kind: "channel", ID: chosen, Platform: platform, Mode: platform}, 0, nil, nil
}

// ---------- scheduler ----------

func (s *Service) StartScheduler() {
	ctx, cancel := context.WithCancel(context.Background())
	s.cancel = cancel
	s.wg.Add(1)
	go func() {
		defer s.wg.Done()
		timer := time.NewTimer(20 * time.Second)
		defer timer.Stop()
		ticker := time.NewTicker(5 * time.Minute)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-timer.C:
				s.runDueCollections(ctx)
			case <-ticker.C:
				s.runDueCollections(ctx)
			}
		}
	}()
}

func (s *Service) Close() {
	if s.cancel != nil {
		s.cancel()
	}
	if s.bridge != nil {
		_ = s.bridge.Close()
	}
	KillAllChromeDrivers()
	s.wg.Wait()
}
