// Package api implements the local HTTP API consumed by the renderer through
// the bridge shim (POST /api/call with a method name). Response envelopes
// mirror the previous IPC contract: {ok, data} or {ok:false, error:{code,message}}.
// Milestone 1 implements settings/accounts/analytics subsets needed by the
// spike pages; everything else returns an explicit unsupported error.
package api

import (
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os/exec"
	"regexp"
	"runtime"
	"strings"
	"sync"
	"time"

	"mediadesk-go/internal/ai"
	"mediadesk-go/internal/analytics"
	"mediadesk-go/internal/collectors"
	"mediadesk-go/internal/store"
)

type Server struct {
	Store       *store.Store
	Secrets     *store.Secrets
	UserDataDir string
	Version     string
	Collector   *collectors.Service
	Analytics   *analytics.Service
	MCPChange   func(enabled bool, port int)
	MCPStatus   func() (bool, int)
	AI          *ai.Service
	hubMu       sync.Mutex
	hubSubs     map[chan []byte]bool
}

type callRequest struct {
	Method string            `json:"method"`
	Args   []json.RawMessage `json:"args"`
}

type apiError struct {
	Code    string `json:"code"`
	Message string `json:"message"`
}

func writeOK(w http.ResponseWriter, data any) {
	w.Header().Set("content-type", "application/json; charset=utf-8")
	_ = json.NewEncoder(w).Encode(map[string]any{"ok": true, "data": data})
}

var secretParamRe = regexp.MustCompile(`(?i)(key|access_token|token|secret)=([^&\s"']+)`)

func (s *Server) sanitizeSecrets(text string) string {
	out := secretParamRe.ReplaceAllString(text, "$1=***")
	if s.Secrets != nil {
		for _, entry := range s.Secrets.Load() {
			if k, ok := entry["key"].(string); ok && len(k) > 3 {
				out = strings.ReplaceAll(out, k, "***")
			}
		}
	}
	if cfg, err := collectors.EnsureBridgeConfig(s.UserDataDir); err == nil && cfg.Token != "" {
		out = strings.ReplaceAll(out, cfg.Token, "***")
	}
	return out
}

func (s *Server) writeErr(w http.ResponseWriter, code, message string) {
	w.Header().Set("content-type", "application/json; charset=utf-8")
	_ = json.NewEncoder(w).Encode(map[string]any{
		"ok":    false,
		"error": apiError{Code: code, Message: s.sanitizeSecrets(message)},
	})
}

func (s *Server) unsupported(w http.ResponseWriter, method string) {
	s.writeErr(w, "ERR_UNSUPPORTED", fmt.Sprintf("方法 %s 将在后续里程碑接入", method))
}

func (s *Server) Handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("/api/health", func(w http.ResponseWriter, r *http.Request) {
		writeOK(w, map[string]any{
			"version":       s.Version,
			"schemaVersion": s.Store.SchemaVersion,
			"workspaceRoot": s.Store.WorkspaceRoot,
		})
	})
	mux.HandleFunc("/api/call", s.handleCall)
	mux.HandleFunc("/media-covers/", s.handleMediaCovers)
	mux.HandleFunc("/api/events", s.handleEvents)
	return mux
}

func (s *Server) handleCall(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "仅支持 POST")
		return
	}
	body, err := io.ReadAll(io.LimitReader(r.Body, 10<<20))
	if err != nil {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "请求体读取失败")
		return
	}
	var req callRequest
	if err := json.Unmarshal(body, &req); err != nil {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "请求 JSON 无效")
		return
	}
	s.dispatch(w, req.Method, req.Args)
}

// ---------- argument helpers ----------

func argObject(args []json.RawMessage, i int) map[string]any {
	if i >= len(args) {
		return map[string]any{}
	}
	var obj map[string]any
	if err := json.Unmarshal(args[i], &obj); err != nil || obj == nil {
		return map[string]any{}
	}
	return obj
}

func strField(obj map[string]any, key string) string {
	if v, ok := obj[key].(string); ok {
		return v
	}
	return ""
}

func strFieldPtr(obj map[string]any, key string) any {
	if v, ok := obj[key]; ok {
		return v
	}
	return nil
}

func intFieldPtr(obj map[string]any, key string) any {
	if v, ok := obj[key]; ok {
		return v
	}
	return nil
}

func newUUID() string {
	b := make([]byte, 16)
	_, _ = rand.Read(b)
	b[6] = (b[6] & 0x0f) | 0x40
	b[8] = (b[8] & 0x3f) | 0x80
	return fmt.Sprintf("%s-%s-%s-%s-%s",
		hex.EncodeToString(b[0:4]), hex.EncodeToString(b[4:6]),
		hex.EncodeToString(b[6:8]), hex.EncodeToString(b[8:10]),
		hex.EncodeToString(b[10:16]))
}

func slugify(name string) string {
	var b strings.Builder
	lastDash := false
	for _, r := range strings.ToLower(name) {
		switch {
		case r >= 'a' && r <= 'z', r >= '0' && r <= '9':
			b.WriteRune(r)
			lastDash = false
		default:
			if !lastDash && b.Len() > 0 {
				b.WriteByte('-')
				lastDash = true
			}
		}
	}
	slug := strings.Trim(b.String(), "-")
	if slug == "" {
		slug = "account"
	}
	return slug
}

func parseJSONStringArray(raw string) []string {
	var out []string
	if err := json.Unmarshal([]byte(raw), &out); err != nil || out == nil {
		return []string{}
	}
	return out
}

func marshalStringArray(values []string) string {
	if values == nil {
		values = []string{}
	}
	data, _ := json.Marshal(values)
	return string(data)
}

func strSliceField(obj map[string]any, key string) []string {
	raw, ok := obj[key].([]any)
	if !ok {
		return []string{}
	}
	out := []string{}
	for _, v := range raw {
		if s, ok := v.(string); ok {
			out = append(out, s)
		}
	}
	return out
}

// ---------- DTOs ----------

type Account struct {
	ID           string   `json:"id"`
	Slug         string   `json:"slug"`
	Name         string   `json:"name"`
	Mode         string   `json:"mode"`
	RoleDesc     string   `json:"roleDesc"`
	Audience     string   `json:"audience"`
	ToneStyle    string   `json:"toneStyle"`
	Catchphrases []string `json:"catchphrases"`
	TabooWords   []string `json:"tabooWords"`
	LearnedNotes string   `json:"learnedNotes"`
	CreatedAt    string   `json:"createdAt"`
	UpdatedAt    string   `json:"updatedAt"`
}

type Channel struct {
	ID             string  `json:"id"`
	AccountID      *string `json:"accountId"`
	Platform       string  `json:"platform"`
	HandleName     string  `json:"handleName"`
	PlatformUID    *string `json:"platformUid"`
	ProfileURL     *string `json:"profileUrl"`
	AvatarURL      *string `json:"avatarUrl"`
	AuthMode       string  `json:"authMode"`
	OAuthExpiresAt *string `json:"oauthExpiresAt"`
	Followers      *int64  `json:"followers"`
	TotalReads     *int64  `json:"totalReads"`
	TotalPlays     *int64  `json:"totalPlays"`
	TotalLikes     *int64  `json:"totalLikes"`
	Diagnosis      any     `json:"diagnosis"`
	LastSyncedAt   *string `json:"lastSyncedAt"`
	CreatedAt      string  `json:"createdAt"`
	UpdatedAt      string  `json:"updatedAt"`
}

type Snapshot struct {
	ID               string `json:"id"`
	ChannelAccountID string `json:"channelAccountId"`
	StatDate         string `json:"statDate"`
	Followers        *int64 `json:"followers"`
	NewFollowers     *int64 `json:"newFollowers"`
	Reads            *int64 `json:"reads"`
	Plays            *int64 `json:"plays"`
	CreatedAt        string `json:"createdAt"`
}

type Project struct {
	ID              string         `json:"id"`
	AccountID       *string        `json:"accountId"`
	Title           string         `json:"title"`
	Stage           string         `json:"stage"`
	Goal            string         `json:"goal"`
	FolderRelPath   string         `json:"folderRelPath"`
	SourceRefID     *string        `json:"sourceRefId"`
	SourceAngleID   *string        `json:"sourceAngleId"`
	Tags            []string       `json:"tags"`
	ScriptUpdatedAt *string        `json:"scriptUpdatedAt"`
	CharCount       int            `json:"charCount"`
	FrameworkID     *string        `json:"frameworkId"`
	FactInputs      map[string]any `json:"factInputs"`
	CreatedAt       string         `json:"createdAt"`
	UpdatedAt       string         `json:"updatedAt"`
}

var channelPlatforms = []map[string]string{
	{"id": "wechat", "label": "公众号"},
	{"id": "xiaohongshu", "label": "小红书"},
	{"id": "douyin", "label": "抖音"},
	{"id": "channels", "label": "视频号"},
	{"id": "bilibili", "label": "B站"},
	{"id": "youtube", "label": "YouTube"},
	{"id": "x", "label": "X"},
}

func scanNullableString(v sql.NullString) *string {
	if !v.Valid {
		return nil
	}
	s := v.String
	return &s
}

func scanNullableInt(v sql.NullInt64) *int64 {
	if !v.Valid {
		return nil
	}
	n := v.Int64
	return &n
}

func (s *Server) scanChannel(row interface{ Scan(dest ...any) error }) (Channel, error) {
	var c Channel
	var accountID, platformUID, profileURL, avatarURL, oauthExp, diagnosisJSON, lastSynced sql.NullString
	var followers, totalReads, totalPlays, totalLikes sql.NullInt64
	var authMode string
	err := row.Scan(&c.ID, &accountID, &c.Platform, &c.HandleName, &platformUID, &profileURL,
		&followers, &totalReads, &totalPlays, &diagnosisJSON, &lastSynced, &c.CreatedAt, &c.UpdatedAt,
		&authMode, &avatarURL, &oauthExp, &totalLikes)
	if err != nil {
		return c, err
	}
	c.AccountID = scanNullableString(accountID)
	c.PlatformUID = scanNullableString(platformUID)
	c.ProfileURL = scanNullableString(profileURL)
	c.AvatarURL = scanNullableString(avatarURL)
	c.OAuthExpiresAt = scanNullableString(oauthExp)
	c.LastSyncedAt = scanNullableString(lastSynced)
	c.Followers = scanNullableInt(followers)
	c.TotalReads = scanNullableInt(totalReads)
	c.TotalPlays = scanNullableInt(totalPlays)
	c.TotalLikes = scanNullableInt(totalLikes)
	c.AuthMode = authMode
	if diagnosisJSON.Valid && diagnosisJSON.String != "" {
		var d any
		if json.Unmarshal([]byte(diagnosisJSON.String), &d) == nil {
			c.Diagnosis = d
		}
	}
	return c, nil
}

const channelColumns = `id, account_id, platform, handle_name, platform_uid, profile_url,
	followers, total_reads, total_plays, diagnosis_json, last_synced_at, created_at, updated_at,
	auth_mode, avatar_url, oauth_expires_at, total_likes`

func (s *Server) getChannel(id string) (Channel, error) {
	row := s.Store.DB.QueryRow(`SELECT `+channelColumns+` FROM channel_accounts WHERE id = ?`, id)
	return s.scanChannel(row)
}

func (s *Server) listChannels() ([]Channel, error) {
	rows, err := s.Store.DB.Query(`SELECT ` + channelColumns + ` FROM channel_accounts ORDER BY created_at, handle_name`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Channel{}
	for rows.Next() {
		c, err := s.scanChannel(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, c)
	}
	return out, rows.Err()
}

func scanSnapshot(row interface{ Scan(dest ...any) error }) (Snapshot, error) {
	var sn Snapshot
	var followers, newFollowers, reads, plays sql.NullInt64
	err := row.Scan(&sn.ID, &sn.ChannelAccountID, &sn.StatDate, &followers, &newFollowers, &reads, &plays, &sn.CreatedAt)
	if err != nil {
		return sn, err
	}
	sn.Followers = scanNullableInt(followers)
	sn.NewFollowers = scanNullableInt(newFollowers)
	sn.Reads = scanNullableInt(reads)
	sn.Plays = scanNullableInt(plays)
	return sn, nil
}

const snapshotColumns = `id, channel_account_id, stat_date, followers, new_followers, reads, plays, created_at`

// ---------- dispatch ----------

func (s *Server) dispatch(w http.ResponseWriter, method string, args []json.RawMessage) {
	switch method {
	case "settings.updateStatus":
		s.handleSettingsUpdateStatus(w, args)
	case "settings.checkUpdate":
		s.handleSettingsCheckUpdate(w, args)
	case "settings.info":
		s.handleSettingsInfo(w)
	case "settings.catalog":
		s.handleCatalog(w)
	case "settings.saveDefaults":
		s.handleSaveDefaults(w, args)
	case "settings.saveCustomProviders":
		s.handleSaveCustomProviders(w, args)
	case "settings.saveKey":
		s.handleSaveKey(w, args)
	case "settings.deleteKey":
		s.handleDeleteKey(w, args)
	case "settings.feishuInfo":
		writeOK(w, s.feishuConfig())
	case "settings.saveFeishu":
		s.handleSaveFeishu(w, args)
	case "settings.testFeishu":
		s.handleTestFeishu(w)
	case "settings.mcpInfo":
		writeOK(w, s.mcpInfo())
	case "settings.saveMcp":
		s.handleSaveMcp(w, args)
	case "settings.rotateMcpToken":
		s.handleRotateMcpToken(w)
	case "settings.deepseekTools":
		writeOK(w, s.deepseekInfo())
	case "settings.saveDeepseekTools":
		s.handleSaveDeepseek(w, args)
	case "settings.asrTools":
		writeOK(w, s.asrInfo())
	case "settings.saveAsrTools":
		s.handleSaveAsr(w, args)
	case "settings.resolverInfo":
		writeOK(w, s.resolverInfo())
	case "settings.saveResolver":
		s.handleSaveResolver(w, args)
	case "settings.saveResolverToken":
		s.handleSaveKey(w, args)
	case "settings.youtubeInfo":
		writeOK(w, map[string]any{
			"configured": s.Secrets.HasKey("youtube-api"),
			"maskedKey":  store.MaskKey(s.Secrets.KeyOf("youtube-api")),
		})
	case "settings.saveYoutubeKey":
		s.handleSaveYoutubeKey(w, args)
	case "settings.openWorkspace":
		s.handleOpenWorkspace(w)
	case "accounts.list":
		s.handleAccountsList(w)
	case "accounts.create":
		s.handleAccountCreate(w, args)
	case "accounts.update":
		s.handleAccountUpdate(w, args)
	case "accounts.delete":
		s.handleAccountDelete(w, args)
	case "projects.list":
		s.handleProjectsList(w)
	case "projects.create":
		s.handleProjectCreate(w, args)
	case "projects.updateStage":
		s.handleProjectUpdateStage(w, args)
	case "projects.delete":
		s.handleProjectDelete(w, args)
	case "projects.openFolder":
		s.handleProjectOpenFolder(w, args)
	case "script.read":
		s.handleScriptRead(w, args)
	case "script.save":
		s.handleScriptSave(w, args)
	case "script.versions":
		s.handleScriptVersions(w, args)
	case "script.readVersion":
		s.handleScriptReadVersion(w, args)
	case "script.applyVersion":
		s.handleScriptApplyVersion(w, args)
	case "analytics.platforms":
		writeOK(w, channelPlatforms)
	case "analytics.listChannels":
		channels, err := s.listChannels()
		if err != nil {
			s.writeErr(w, "ERR_DB", err.Error())
			return
		}
		writeOK(w, channels)
	case "analytics.upsertChannel":
		s.handleUpsertChannel(w, args)
	case "analytics.deleteChannel":
		s.handleDeleteChannel(w, args)
	case "analytics.listSnapshots":
		s.handleListSnapshots(w, args)
	case "analytics.recordSnapshot":
		s.handleRecordSnapshot(w, args)
	case "analytics.overview":
		s.handleOverview(w, args)
	case "news.feeds":
		s.handleNewsFeeds(w)
	case "news.upsertFeed":
		s.handleNewsUpsertFeed(w, args)
	case "news.deleteFeed":
		s.handleNewsDeleteFeed(w, args)
	case "news.refresh":
		s.handleNewsRefresh(w, args)
	case "news.items":
		s.handleNewsItems(w, args)
	case "news.toggleBookmark":
		s.handleNewsToggleBookmark(w, args)
	case "news.sendToTopic":
		s.handleNewsSendToTopic(w, args)
	case "news.sendToShortCopy":
		s.handleNewsSendToShortCopy(w, args)
	case "materials.importLaowangba":
		s.handleMaterialsImportLaowangba(w, args)
	case "materials.status":
		s.handleMaterialsStatus(w, args)
	case "materials.localizeCovers":
		s.handleMaterialsLocalizeCovers(w, args)
	case "hotspot.sources":
		s.handleHotspotSources(w)
	case "hotspot.items":
		s.handleHotspotItems(w, args)
	case "hotspot.refresh":
		s.handleHotspotRefresh(w, args)
	case "hotspot.setEnabled":
		s.handleHotspotSetEnabled(w, args)
	case "frameworks.list":
		s.handleFrameworksList(w, args)
	case "frameworks.get":
		s.handleFrameworkGet(w, args)
	case "frameworks.create":
		s.handleFrameworkCreate(w, args)
	case "frameworks.update":
		s.handleFrameworkUpdate(w, args)
	case "frameworks.duplicate":
		s.handleFrameworkDuplicate(w, args)
	case "frameworks.delete":
		s.handleFrameworkDelete(w, args)
	case "frameworks.fromBreakdown":
		s.handleFrameworkFromBreakdown(w, args)
	case "research.config":
		s.handleResearchConfig(w, args)
	case "research.saveConfig":
		s.handleResearchSaveConfig(w, args)
	case "research.search":
		s.handleResearchSearch(w, args)
	case "research.fetch":
		s.handleResearchFetch(w, args)
	case "research.saveToReferences":
		s.handleResearchSaveToReferences(w, args)
	case "publish.exportMaitian":
		s.handlePublishExportMaitian(w, args)
	case "publish.fixFaststart":
		s.handlePublishFixFaststart(w, args)
	case "reviews.generate":
		s.handleEpisodeReviewGenerate(w, args)
	case "reviews.list":
		s.handleEpisodeReviewList(w, args)
	case "frameworks.generate":
		s.handleFrameworkGenerate(w, args)
	case "benchmark.matrix":
		s.handleBenchmarkMatrix(w, args)
	case "benchmark.compare":
		s.handleBenchmarkCompare(w, args)
	case "benchmark.comparisons":
		s.handleBenchmarkComparisons(w, args)
	case "radar.list":
		s.handleRadarList(w, args)
	case "radar.get":
		s.handleRadarGet(w, args)
	case "radar.importCsv":
		s.handleRadarImportCsv(w, args)
	case "radar.importJson":
		s.handleRadarImportJson(w, args)
	case "radar.importText":
		s.handleRadarImportText(w, args)
	case "radar.importSearch":
		s.handleRadarImportSearch(w, args)
	case "radar.toggleStar":
		s.handleRadarToggleStar(w, args)
	case "discover.columns":
		s.handleDiscoverColumns(w)
	case "discover.list":
		s.handleDiscoverList(w, args)
	case "discover.setStatus":
		s.handleDiscoverSetStatus(w, args)
	case "discover.importResolved":
		s.handleDiscoverImportResolved(w, args)
	case "discover.exportCsv":
		s.handleDiscoverExportCsv(w, args)
	case "topics.collections":
		s.handleTopicsCollections(w)
	case "topics.createCollection":
		s.handleTopicsCreateCollection(w, args)
	case "topics.deleteCollection":
		s.handleTopicsDeleteCollection(w, args)
	case "topics.list":
		s.handleTopicsList(w, args)
	case "topics.assign":
		s.handleTopicsAssign(w, args)
	case "topics.remove":
		s.handleTopicsRemove(w, args)
	case "angles.list":
		s.handleAnglesList(w, args)
	case "angles.create":
		s.handleAnglesCreate(w, args)
	case "angles.update":
		s.handleAnglesUpdate(w, args)
	case "angles.delete":
		s.handleAnglesDelete(w, args)
	case "angles.createProject":
		s.handleAnglesCreateProject(w, args)
	case "creators.list":
		s.handleCreatorsList(w, args)
	case "creators.detail":
		s.handleCreatorsDetail(w, args)
	case "creators.addManual":
		s.handleCreatorsAddManual(w, args)
	case "creators.delete":
		s.handleCreatorsDelete(w, args)
	case "creators.importWorksCsv":
		s.handleCreatorsImportWorksCsv(w, args)
	case "publish.themes":
		s.handlePublishThemes(w)
	case "publish.wechatInfo", "settings.wechatInfo":
		s.handleWechatInfo(w)
	case "publish.saveWechatConfig", "settings.saveWechatConfig":
		s.handleSaveWechatConfig(w, args)
	case "publish.render":
		s.handleWechatRender(w, args)
	case "publish.exportHtml":
		s.handleWechatExportHtml(w, args)
	case "publish.pushDraft":
		s.handleWechatPushDraft(w, args)
	case "publish.platforms":
		s.handlePublishPlatforms(w)
	case "publish.prepareVideo":
		s.handlePublishPrepareVideo(w, args)
	case "publish.exportPlatform":
		s.handlePublishExportPlatform(w, args)
	case "publish.records":
		s.handlePublishRecords(w, args)
	case "publish.createRecord":
		s.handlePublishCreateRecord(w, args)
	case "publish.updateRecord":
		s.handlePublishUpdateRecord(w, args)
	case "publish.confirm":
		s.handlePublishConfirm(w, args)
	case "publish.suggestTitles":
		s.handlePublishSuggestTitles(w, args)
	case "publish.analyze":
		s.handlePublishAnalyze(w, args)
	case "cards.list":
		s.handleCardsList(w, args)
	case "cards.get":
		s.handleCardsGet(w, args)
	case "cards.create":
		s.handleCardsCreate(w, args)
	case "cards.update":
		s.handleCardsUpdate(w, args)
	case "cards.delete":
		s.handleCardsDelete(w, args)
	case "cards.preview":
		s.handleCardsPreview(w, args)
	case "cards.exportPng":
		s.handleCardsExportPng(w, args)
	case "cards.exportMarkdown":
		s.handleCardsExportMarkdown(w, args)
	case "cards.generate":
		s.handleCardsGenerate(w, args)
	case "media.list":
		s.handleMediaList(w, args)
	case "media.import":
		s.handleMediaImport(w, args)
	case "media.transcribe":
		s.handleMediaTranscribe(w, args)
	case "media.abortTranscribe":
		s.handleMediaAbortTranscribe(w, args)
	case "media.saveSubtitles":
		s.handleMediaSaveSubtitles(w, args)
	case "media.readSrt":
		s.handleMediaReadSrt(w, args)
	case "media.exportSrt":
		s.handleMediaExportSrt(w, args)
	case "media.readImage":
		s.handleMediaReadImage(w, args)
	case "media.setCover":
		s.handleMediaSetCover(w, args)
	case "media.suggestCoverPrompt":
		s.handleMediaSuggestCoverPrompt(w, args)
	case "media.generateCover":
		s.handleMediaGenerateCover(w, args)
	case "media.plan":
		s.writeErr(w, "ERR_UNSUPPORTED", "AI 剪辑计划按当前优先级暂缓开发。")
	case "media.readPlan":
		s.handleMediaReadPlan(w, args)
	case "media.savePlan":
		s.handleMediaSavePlan(w, args)
	case "media.exportJianying":
		s.handleMediaExportJianying(w, args)
	case "media.toolsStatus":
		s.handleMediaToolsStatus(w)
	case "media.refreshTools":
		s.handleMediaRefreshTools(w)
	case "media.pickJianyingRoot":
		s.handleMediaPickJianyingRoot(w, args)
	case "media.clearJianyingRoot":
		s.handleMediaClearJianyingRoot(w)
	case "media.openPath":
		s.handleMediaOpenPath(w, args)
	case "copilot.startSession":
		s.handleCopilotStartSession(w, args)
	case "copilot.sessions":
		s.handleCopilotSessions(w, args)
	case "copilot.history":
		s.handleCopilotHistory(w, args)
	case "copilot.send":
		s.handleCopilotSend(w, args)
	case "copilot.abort":
		s.handleCopilotAbort(w, args)
	case "writing.variants":
		s.handleWritingVariants(w, args)
	case "writing.abort":
		s.handleWritingAbort(w, args)
	case "writing.deaiScan":
		s.handleWritingDeaiScan(w, args)
	case "writing.deaiRewrite":
		s.handleWritingDeaiRewrite(w, args)
	case "writing.prepDocs":
		s.handleWritingPrepDocs(w, args)
	case "writing.readPrepDocs":
		s.handleWritingReadPrepDocs(w, args)
	case "deconstruct.run":
		s.handleDeconstructRun(w, args)
	case "deconstruct.extractAngles":
		s.handleDeconstructExtractAngles(w, args)
	case "resolver.parse":
		s.handleResolverParse(w, args)
	case "resolver.resolve":
		s.handleResolverResolveWithCDP(w, args)
	case "resolver.resolveCreator":
		s.handleResolverResolveCreator(w, args)
	case "settings.testProvider":
		s.handleTestProvider(w, args)
	case "settings.startProviderOAuth", "settings.submitProviderOAuthInput":
		s.writeErr(w, "ERR_UNSUPPORTED", "订阅类 OAuth 将在后续版本接入；当前可用 API Key 方式配置供应商。")
	case "settings.logoutProvider":
		s.handleLogoutProvider(w, args)
	case "news.searchHot":
		s.handleNewsSearchHot(w, args)
	case "analytics.diagnose":
		s.handleAnalyticsDiagnose(w, args)
	case "analytics.syncOfficial":
		s.handleAnalyticsSyncOfficial(w, args)
	case "analytics.inspectProfile":
		s.handleAnalyticsInspectProfile(w, args)
	case "analytics.oauthConnect":
		s.writeErr(w, "ERR_UNSUPPORTED", "渠道 OAuth 将在发布里程碑接入；当前可用采集与官方同步（公众号/YouTube/B站公开资料）。")
	case "creators.addFromUrl":
		s.handleCreatorsAddFromUrl(w, args)
	case "creators.syncWorks":
		s.handleCreatorsSyncWorks(w, args)
	case "analytics.listWorks":
		s.handleAnalyticsListWorks(w, args)
	case "analytics.workSnapshots":
		s.handleAnalyticsWorkSnapshots(w, args)
	case "analytics.platformDoctor":
		s.handlePlatformDoctor(w, args)
	case "analytics.syncAll":
		s.handleSyncAll(w, args)
	case "portal.bridgeInfo":
		s.handleBridgeInfo(w)
	case "portal.open":
		s.handlePortalOpen(w, args)
	case "portal.sessionStatus":
		s.handlePortalSessionStatus(w)
	case "portal.collect":
		s.handlePortalCollect(w, args)
	default:
		s.unsupported(w, method)
	}
}

// ---------- settings ----------

func (s *Server) handleSettingsInfo(w http.ResponseWriter) {
	writeOK(w, map[string]any{
		"engine": map[string]any{
			"version":       s.Version,
			"workspaceRoot": s.Store.WorkspaceRoot,
			"dbPath":        s.Store.DBPath,
			"schemaVersion": s.Store.SchemaVersion,
			"sqlite":        true,
		},
		"encryption": map[string]any{
			"available": true,
			"warning":   "API Key 保存在本机 secrets.json（权限 0600），请勿分享该文件。",
		},
	})
}

func (s *Server) modelsConfig() map[string]any {
	var cfg map[string]any
	if ok, _ := s.Store.GetSetting("models.default", &cfg); !ok || cfg == nil {
		cfg = map[string]any{"chat": nil, "utility": nil, "image": nil}
	}
	return cfg
}

func (s *Server) customProviders() []any {
	var list []any
	if ok, _ := s.Store.GetSetting("models.custom_providers", &list); !ok || list == nil {
		return []any{}
	}
	return list
}

func (s *Server) catalog() map[string]any {
	providers := []any{}
	for _, p := range ai.BuiltinProviders() {
		key := s.Secrets.KeyOf(p.ID)
		providers = append(providers, map[string]any{
			"id": p.ID, "name": p.Name, "kind": "builtin",
			"configured":    strings.TrimSpace(key) != "",
			"authType":      "api_key",
			"supportsOAuth": false,
			"maskedKey":     store.MaskKey(key),
			"models":        p.Models,
			"imageModels":   []string{},
		})
	}
	for _, raw := range s.customProviders() {
		entry, _ := raw.(map[string]any)
		id, _ := entry["id"].(string)
		key := s.Secrets.KeyOf(id)
		models, _ := entry["modelIds"].([]any)
		providers = append(providers, map[string]any{
			"id": id, "name": entry["name"], "kind": "custom",
			"configured":    strings.TrimSpace(key) != "",
			"authType":      "api_key",
			"supportsOAuth": false,
			"maskedKey":     store.MaskKey(key),
			"baseUrl":       entry["baseUrl"],
			"models":        models,
			"imageModels":   []string{},
		})
	}
	return map[string]any{
		"providers":       providers,
		"defaults":        s.modelsConfig(),
		"customProviders": s.customProviders(),
	}
}

func (s *Server) handleCatalog(w http.ResponseWriter) { writeOK(w, s.catalog()) }

func (s *Server) handleSaveDefaults(w http.ResponseWriter, args []json.RawMessage) {
	cfg := argObject(args, 0)
	if err := s.Store.SetSetting("models.default", cfg); err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	writeOK(w, s.catalog())
}

func (s *Server) handleSaveCustomProviders(w http.ResponseWriter, args []json.RawMessage) {
	var list []any
	if len(args) > 0 {
		_ = json.Unmarshal(args[0], &list)
	}
	for _, raw := range list {
		entry, _ := raw.(map[string]any)
		if entry == nil {
			continue
		}
		if baseURL, ok := entry["baseUrl"].(string); ok && strings.TrimSpace(baseURL) != "" {
			parsed, err := url.Parse(strings.TrimSpace(baseURL))
			if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.Host == "" {
				s.writeErr(w, "ERR_INVALID_ARGUMENT", "自定义供应商 Base URL 不合法。")
				return
			}
		}
	}
	if list == nil {
		list = []any{}
	}
	if err := s.Store.SetSetting("models.custom_providers", list); err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	writeOK(w, s.catalog())
}

func (s *Server) handleSaveKey(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	providerID := strField(obj, "providerId")
	key := strField(obj, "key")
	if providerID == "" {
		// saveResolverToken passes the token directly as a bare string argument.
		if len(args) > 0 {
			var bare string
			if json.Unmarshal(args[0], &bare) == nil && bare != "" {
				providerID = "resolver-token"
				key = bare
			}
		}
	}
	if providerID == "" || strings.TrimSpace(key) == "" {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "缺少 providerId 或 key")
		return
	}
	if err := s.Secrets.Set(providerID, map[string]any{"type": "api_key", "key": key}); err != nil {
		s.writeErr(w, "ERR_IO", err.Error())
		return
	}
	writeOK(w, map[string]any{"maskedKey": store.MaskKey(key)})
}

func (s *Server) handleSaveYoutubeKey(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	key := strField(obj, "key")
	if strings.TrimSpace(key) == "" {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "缺少 key")
		return
	}
	if err := s.Secrets.Set("youtube-api", map[string]any{"type": "api_key", "key": key}); err != nil {
		s.writeErr(w, "ERR_IO", err.Error())
		return
	}
	writeOK(w, map[string]any{"maskedKey": store.MaskKey(key)})
}

func (s *Server) handleDeleteKey(w http.ResponseWriter, args []json.RawMessage) {
	providerID := ""
	if len(args) > 0 {
		_ = json.Unmarshal(args[0], &providerID)
	}
	if providerID != "" {
		_ = s.Secrets.Delete(providerID)
	}
	writeOK(w, s.catalog())
}

func (s *Server) deepseekConfig() map[string]any {
	var cfg map[string]any
	if ok, _ := s.Store.GetSetting("tools.deepseek", &cfg); !ok || cfg == nil {
		cfg = map[string]any{"enabled": false, "baseUrl": ""}
	}
	return cfg
}

func (s *Server) deepseekInfo() map[string]any {
	cfg := s.deepseekConfig()
	return map[string]any{
		"enabled":       cfg["enabled"],
		"baseUrl":       cfg["baseUrl"],
		"keyConfigured": s.Secrets.HasKey("deepseek"),
	}
}

func (s *Server) handleSaveDeepseek(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	cfg := map[string]any{"enabled": obj["enabled"] == true, "baseUrl": strField(obj, "baseUrl")}
	if cfg["baseUrl"] != "" {
		if _, err := time.Parse(time.RFC3339, "2006-01-02T15:04:05Z07:00"); err == nil {
			_ = err
		}
	}
	if err := s.Store.SetSetting("tools.deepseek", cfg); err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	writeOK(w, s.deepseekInfo())
}

func (s *Server) asrConfig() map[string]any {
	var cfg map[string]any
	if ok, _ := s.Store.GetSetting("tools.asr", &cfg); !ok || cfg == nil {
		cfg = map[string]any{"mode": "whisper", "baseUrl": "https://api.openai.com", "model": "whisper-1"}
	}
	return cfg
}

func (s *Server) asrInfo() map[string]any {
	cfg := s.asrConfig()
	mode, _ := cfg["mode"].(string)
	keyID := "openai"
	if mode == "deepseek" {
		keyID = "deepseek"
	}
	return map[string]any{
		"mode":          mode,
		"baseUrl":       cfg["baseUrl"],
		"model":         cfg["model"],
		"keyConfigured": s.Secrets.HasKey(keyID),
	}
}

func (s *Server) handleSaveAsr(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	cfg := map[string]any{
		"mode":    strField(obj, "mode"),
		"baseUrl": strField(obj, "baseUrl"),
		"model":   strField(obj, "model"),
	}
	if cfg["mode"] != "deepseek" && cfg["mode"] != "whisper" {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "ASR 模式必须是 deepseek 或 whisper")
		return
	}
	if err := s.Store.SetSetting("tools.asr", cfg); err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	writeOK(w, s.asrInfo())
}

func (s *Server) resolverConfig() map[string]any {
	var cfg map[string]any
	if ok, _ := s.Store.GetSetting("resolver.config", &cfg); !ok || cfg == nil {
		cfg = map[string]any{
			"provider": "off", "baseUrl": "https://api.tikhub.io",
			"itemEndpointUrl": "", "creatorEndpointUrl": "",
		}
	}
	return cfg
}

func (s *Server) resolverInfo() map[string]any {
	cfg := s.resolverConfig()
	return map[string]any{
		"provider":           cfg["provider"],
		"baseUrl":            cfg["baseUrl"],
		"itemEndpointUrl":    cfg["itemEndpointUrl"],
		"creatorEndpointUrl": cfg["creatorEndpointUrl"],
		"tokenConfigured":    s.Secrets.HasKey("resolver-token"),
	}
}

func (s *Server) handleSaveResolver(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	cfg := map[string]any{
		"provider":           strField(obj, "provider"),
		"baseUrl":            strField(obj, "baseUrl"),
		"itemEndpointUrl":    strField(obj, "itemEndpointUrl"),
		"creatorEndpointUrl": strField(obj, "creatorEndpointUrl"),
	}
	if err := s.Store.SetSetting("resolver.config", cfg); err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	wrapped := map[string]any{}
	for k, v := range cfg {
		wrapped[k] = v
	}
	writeOK(w, s.resolverInfo())
}

func (s *Server) mcpConfig() (bool, int) {
	var cfg map[string]any
	if ok, _ := s.Store.GetSetting("mcp.config", &cfg); ok && cfg != nil {
		enabled, _ := cfg["enabled"].(bool)
		port := 18765
		if p, ok := cfg["port"].(float64); ok {
			port = int(p)
		}
		return enabled, port
	}
	return false, 18765
}

func (s *Server) mcpInfo() map[string]any {
	enabled, port := s.mcpConfig()
	running := false
	var actualPort any
	if s.MCPStatus != nil {
		var p int
		running, p = s.MCPStatus()
		if running && p > 0 {
			actualPort = p
		}
	}
	return map[string]any{
		"enabled":         enabled,
		"port":            port,
		"running":         running,
		"actualPort":      actualPort,
		"tokenConfigured": s.Secrets.HasKey("mcp-token"),
	}
}

func (s *Server) handleSaveMcp(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	port := 18765
	if p, ok := obj["port"].(float64); ok {
		port = int(p)
	}
	if port < 1024 || port > 65535 {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "MCP 端口必须是 1024-65535 的整数。")
		return
	}
	enabled := obj["enabled"] == true
	if err := s.Store.SetSetting("mcp.config", map[string]any{"enabled": enabled, "port": port}); err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	if enabled && !s.Secrets.HasKey("mcp-token") {
		b := make([]byte, 24)
		_, _ = rand.Read(b)
		token := hex.EncodeToString(b)
		_ = s.Secrets.Set("mcp-token", map[string]any{"type": "api_key", "key": token})
	}
	if s.MCPChange != nil {
		s.MCPChange(enabled, port)
	}
	writeOK(w, s.mcpInfo())
}

func (s *Server) handleRotateMcpToken(w http.ResponseWriter) {
	b := make([]byte, 24)
	_, _ = rand.Read(b)
	token := hex.EncodeToString(b)
	if err := s.Secrets.Set("mcp-token", map[string]any{"type": "api_key", "key": token}); err != nil {
		s.writeErr(w, "ERR_IO", err.Error())
		return
	}
	writeOK(w, map[string]any{"maskedKey": store.MaskKey(token)})
}

func (s *Server) handleOpenWorkspace(w http.ResponseWriter) {
	var cmdName string
	var cmdArgs []string
	switch runtime.GOOS {
	case "darwin":
		cmdName, cmdArgs = "open", []string{s.Store.WorkspaceRoot}
	case "windows":
		cmdName, cmdArgs = "explorer.exe", []string{s.Store.WorkspaceRoot}
	default:
		cmdName, cmdArgs = "xdg-open", []string{s.Store.WorkspaceRoot}
	}
	if err := exec.Command(cmdName, cmdArgs...).Start(); err != nil {
		s.writeErr(w, "ERR_IO", err.Error())
		return
	}
	writeOK(w, map[string]any{"opened": true})
}

func (s *Server) handleBridgeInfo(w http.ResponseWriter) {
	cfg, err := collectors.EnsureBridgeConfig(s.UserDataDir)
	if err != nil {
		s.writeErr(w, "ERR_IO", err.Error())
		return
	}
	writeOK(w, map[string]any{"port": cfg.Port, "token": cfg.Token})
}

// ---------- accounts ----------

func (s *Server) scanAccount(row interface{ Scan(dest ...any) error }) (Account, error) {
	var a Account
	var catchRaw, tabooRaw string
	err := row.Scan(&a.ID, &a.Slug, &a.Name, &a.Mode, &a.RoleDesc, &a.Audience, &a.ToneStyle,
		&catchRaw, &tabooRaw, &a.LearnedNotes, &a.CreatedAt, &a.UpdatedAt)
	if err != nil {
		return a, err
	}
	a.Catchphrases = parseJSONStringArray(catchRaw)
	a.TabooWords = parseJSONStringArray(tabooRaw)
	return a, nil
}

const accountColumns = `id, slug, name, mode, role_desc, audience, tone_style, catchphrases_json, taboo_words_json, learned_notes, created_at, updated_at`

func (s *Server) getAccount(id string) (Account, error) {
	return s.scanAccount(s.Store.DB.QueryRow(`SELECT `+accountColumns+` FROM accounts WHERE id = ?`, id))
}

func (s *Server) handleAccountsList(w http.ResponseWriter) {
	rows, err := s.Store.DB.Query(`SELECT ` + accountColumns + ` FROM accounts ORDER BY created_at, slug`)
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	defer rows.Close()
	out := []Account{}
	for rows.Next() {
		a, err := s.scanAccount(rows)
		if err != nil {
			s.writeErr(w, "ERR_DB", err.Error())
			return
		}
		out = append(out, a)
	}
	writeOK(w, out)
}

func (s *Server) uniqueSlug(base string) string {
	slug := base
	for i := 2; ; i += 1 {
		var count int
		_ = s.Store.DB.QueryRow(`SELECT COUNT(*) FROM accounts WHERE slug = ?`, slug).Scan(&count)
		if count == 0 {
			return slug
		}
		slug = fmt.Sprintf("%s-%d", base, i)
	}
}

func (s *Server) handleAccountCreate(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	name := strings.TrimSpace(strField(obj, "name"))
	if name == "" {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "账号名称不能为空。")
		return
	}
	mode := strField(obj, "mode")
	if mode == "" {
		mode = "general"
	}
	now := store.NowISO()
	id := newUUID()
	_, err := s.Store.DB.Exec(
		`INSERT INTO accounts (id, slug, name, mode, role_desc, audience, tone_style, catchphrases_json, taboo_words_json, learned_notes, created_at, updated_at)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		id, s.uniqueSlug(slugify(name)), name, mode,
		strField(obj, "roleDesc"), strField(obj, "audience"), strField(obj, "toneStyle"),
		marshalStringArray(strSliceField(obj, "catchphrases")),
		marshalStringArray(strSliceField(obj, "tabooWords")),
		strField(obj, "learnedNotes"), now, now)
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	account, err := s.getAccount(id)
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	writeOK(w, account)
}

func (s *Server) handleAccountUpdate(w http.ResponseWriter, args []json.RawMessage) {
	id := ""
	if len(args) > 0 {
		_ = json.Unmarshal(args[0], &id)
	}
	patch := argObject(args, 1)
	if _, err := s.getAccount(id); err != nil {
		s.writeErr(w, "ERR_NOT_FOUND", "账号不存在。")
		return
	}
	sets := []string{}
	params := []any{}
	for key, col := range map[string]string{
		"name": "name", "mode": "mode", "roleDesc": "role_desc", "audience": "audience",
		"toneStyle": "tone_style", "learnedNotes": "learned_notes",
	} {
		if v, ok := patch[key].(string); ok {
			sets = append(sets, col+" = ?")
			params = append(params, v)
		}
	}
	if v, ok := patch["catchphrases"]; ok {
		sets = append(sets, "catchphrases_json = ?")
		params = append(params, marshalStringArray(strSliceField(map[string]any{"catchphrases": v}, "catchphrases")))
	}
	if v, ok := patch["tabooWords"]; ok {
		sets = append(sets, "taboo_words_json = ?")
		params = append(params, marshalStringArray(strSliceField(map[string]any{"tabooWords": v}, "tabooWords")))
	}
	if len(sets) > 0 {
		sets = append(sets, "updated_at = ?")
		params = append(params, store.NowISO(), id)
		_, err := s.Store.DB.Exec(`UPDATE accounts SET `+strings.Join(sets, ", ")+` WHERE id = ?`, params...)
		if err != nil {
			s.writeErr(w, "ERR_DB", err.Error())
			return
		}
	}
	account, err := s.getAccount(id)
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	writeOK(w, account)
}

func (s *Server) handleAccountDelete(w http.ResponseWriter, args []json.RawMessage) {
	id := ""
	if len(args) > 0 {
		_ = json.Unmarshal(args[0], &id)
	}
	if _, err := s.Store.DB.Exec(`DELETE FROM accounts WHERE id = ?`, id); err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	writeOK(w, map[string]any{"deleted": true})
}

// ---------- analytics ----------

func (s *Server) handleUpsertChannel(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	id := strField(obj, "id")
	now := store.NowISO()
	if id != "" {
		if _, err := s.getChannel(id); err == nil {
			sets := []string{}
			params := []any{}
			for key, col := range map[string]string{
				"accountId": "account_id", "handleName": "handle_name", "platformUid": "platform_uid",
				"profileUrl": "profile_url", "avatarUrl": "avatar_url", "authMode": "auth_mode",
			} {
				if v, ok := obj[key]; ok {
					sets = append(sets, col+" = ?")
					params = append(params, v)
				}
			}
			for _, key := range []string{"followers", "totalReads", "totalPlays", "totalLikes"} {
				if v, ok := obj[key]; ok {
					col := map[string]string{"followers": "followers", "totalReads": "total_reads", "totalPlays": "total_plays", "totalLikes": "total_likes"}[key]
					sets = append(sets, col+" = ?")
					params = append(params, v)
				}
			}
			if len(sets) > 0 {
				sets = append(sets, "updated_at = ?")
				params = append(params, now, id)
				if _, err := s.Store.DB.Exec(`UPDATE channel_accounts SET `+strings.Join(sets, ", ")+` WHERE id = ?`, params...); err != nil {
					s.writeErr(w, "ERR_DB", err.Error())
					return
				}
			}
			channel, err := s.getChannel(id)
			if err != nil {
				s.writeErr(w, "ERR_DB", err.Error())
				return
			}
			writeOK(w, channel)
			return
		}
	}
	platform := strField(obj, "platform")
	handleName := strings.TrimSpace(strField(obj, "handleName"))
	if platform == "" || handleName == "" {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "平台与账号名必填。")
		return
	}
	valid := false
	for _, p := range channelPlatforms {
		if p["id"] == platform {
			valid = true
		}
	}
	if !valid {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "未知平台。")
		return
	}
	if id == "" {
		id = newUUID()
	}
	authMode := strField(obj, "authMode")
	if authMode == "" {
		authMode = "manual"
	}
	_, err := s.Store.DB.Exec(
		`INSERT INTO channel_accounts (id, account_id, platform, handle_name, platform_uid, profile_url, followers, total_reads, total_plays, diagnosis_json, last_synced_at, created_at, updated_at, auth_mode, avatar_url, oauth_expires_at, total_likes)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?, ?, ?, ?, ?)`,
		id, strFieldPtr(obj, "accountId"), platform, handleName, strFieldPtr(obj, "platformUid"),
		strFieldPtr(obj, "profileUrl"), intFieldPtr(obj, "followers"), intFieldPtr(obj, "totalReads"),
		intFieldPtr(obj, "totalPlays"), now, now, authMode, strFieldPtr(obj, "avatarUrl"),
		strFieldPtr(obj, "oauthExpiresAt"), intFieldPtr(obj, "totalLikes"))
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	channel, err := s.getChannel(id)
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	writeOK(w, channel)
}

func (s *Server) handleDeleteChannel(w http.ResponseWriter, args []json.RawMessage) {
	id := ""
	if len(args) > 0 {
		_ = json.Unmarshal(args[0], &id)
	}
	if _, err := s.Store.DB.Exec(`DELETE FROM channel_accounts WHERE id = ?`, id); err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	writeOK(w, map[string]any{"deleted": true})
}

func (s *Server) handleListSnapshots(w http.ResponseWriter, args []json.RawMessage) {
	id := ""
	if len(args) > 0 {
		_ = json.Unmarshal(args[0], &id)
	}
	limit := 30
	if len(args) > 1 {
		var n int
		if json.Unmarshal(args[1], &n) == nil && n > 0 {
			limit = n
		}
	}
	rows, err := s.Store.DB.Query(
		`SELECT `+snapshotColumns+` FROM channel_daily_snapshots WHERE channel_account_id = ? ORDER BY stat_date DESC LIMIT ?`, id, limit)
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	defer rows.Close()
	out := []Snapshot{}
	for rows.Next() {
		sn, err := scanSnapshot(rows)
		if err != nil {
			s.writeErr(w, "ERR_DB", err.Error())
			return
		}
		out = append(out, sn)
	}
	writeOK(w, out)
}

func (s *Server) handleRecordSnapshot(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	channelID := strField(obj, "channelAccountId")
	if _, err := s.getChannel(channelID); err != nil {
		s.writeErr(w, "ERR_NOT_FOUND", "渠道账号不存在。")
		return
	}
	statDate := strField(obj, "statDate")
	if statDate == "" {
		statDate = store.LocalDateString(time.Now())
	}
	var existing *Snapshot
	row := s.Store.DB.QueryRow(`SELECT `+snapshotColumns+` FROM channel_daily_snapshots WHERE channel_account_id = ? AND stat_date = ?`, channelID, statDate)
	if sn, err := scanSnapshot(row); err == nil {
		existing = &sn
	}
	pick := func(key string, current *int64) any {
		if v, ok := obj[key]; ok {
			return v
		}
		if current == nil {
			return nil
		}
		return *current
	}
	now := store.NowISO()
	id := newUUID()
	if existing != nil {
		id = existing.ID
	}
	_, err := s.Store.DB.Exec(
		`INSERT INTO channel_daily_snapshots (id, channel_account_id, stat_date, followers, new_followers, reads, plays, created_at)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?)
		 ON CONFLICT(channel_account_id, stat_date) DO UPDATE SET
		   followers = excluded.followers, new_followers = excluded.new_followers,
		   reads = excluded.reads, plays = excluded.plays`,
		id, channelID, statDate,
		pick("followers", existingFollowers(existing)),
		pick("newFollowers", existingNewFollowers(existing)),
		pick("reads", existingReads(existing)),
		pick("plays", existingPlays(existing)),
		now)
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	if v, ok := obj["followers"]; ok && v != nil {
		_, _ = s.Store.DB.Exec(`UPDATE channel_accounts SET followers = ?, updated_at = ? WHERE id = ?`, v, now, channelID)
	}
	sn, err := scanSnapshot(s.Store.DB.QueryRow(`SELECT `+snapshotColumns+` FROM channel_daily_snapshots WHERE channel_account_id = ? AND stat_date = ?`, channelID, statDate))
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	writeOK(w, sn)
}

func existingFollowers(s *Snapshot) *int64 {
	if s == nil {
		return nil
	}
	return s.Followers
}
func existingNewFollowers(s *Snapshot) *int64 {
	if s == nil {
		return nil
	}
	return s.NewFollowers
}
func existingReads(s *Snapshot) *int64 {
	if s == nil {
		return nil
	}
	return s.Reads
}
func existingPlays(s *Snapshot) *int64 {
	if s == nil {
		return nil
	}
	return s.Plays
}

type channelWithLatest struct {
	Channel
	Latest *Snapshot `json:"latest"`
}

func (s *Server) handleOverview(w http.ResponseWriter, args []json.RawMessage) {
	metric := "followers"
	if len(args) > 0 {
		_ = json.Unmarshal(args[0], &metric)
	}
	rangeDays := 7
	if len(args) > 1 {
		var n int
		if json.Unmarshal(args[1], &n) == nil && (n == 14 || n == 30) {
			rangeDays = n
		}
	}
	column := map[string]string{
		"followers": "followers", "reads": "reads", "plays": "plays", "new_followers": "new_followers",
	}[metric]
	if column == "" {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "未知指标："+metric)
		return
	}
	now := time.Now()
	dates := []string{}
	for i := rangeDays - 1; i >= 0; i-- {
		dates = append(dates, store.LocalDateString(now.AddDate(0, 0, -i)))
	}
	rows, err := s.Store.DB.Query(
		`SELECT stat_date, SUM(`+column+`) FROM channel_daily_snapshots WHERE stat_date >= ? GROUP BY stat_date`, dates[0])
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	valueByDate := map[string]*int64{}
	for rows.Next() {
		var date string
		var value sql.NullInt64
		if err := rows.Scan(&date, &value); err != nil {
			rows.Close()
			s.writeErr(w, "ERR_DB", err.Error())
			return
		}
		valueByDate[date] = scanNullableInt(value)
	}
	rows.Close()
	series := []map[string]any{}
	for _, date := range dates {
		series = append(series, map[string]any{"date": date, "value": valueByDate[date]})
	}
	channels, err := s.listChannels()
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	withLatest := []channelWithLatest{}
	var totalFollowers *int64
	for _, ch := range channels {
		var latest *Snapshot
		sn, err := scanSnapshot(s.Store.DB.QueryRow(
			`SELECT `+snapshotColumns+` FROM channel_daily_snapshots WHERE channel_account_id = ? ORDER BY stat_date DESC LIMIT 1`, ch.ID))
		if err == nil {
			latest = &sn
		}
		withLatest = append(withLatest, channelWithLatest{Channel: ch, Latest: latest})
		followersValue := ch.Followers
		if latest != nil && latest.Followers != nil {
			followersValue = latest.Followers
		}
		if followersValue != nil {
			if totalFollowers == nil {
				v := *followersValue
				totalFollowers = &v
			} else {
				*totalFollowers += *followersValue
			}
		}
	}
	recentProjects := []map[string]any{}
	prows, _ := s.Store.DB.Query(`SELECT id, title, stage, updated_at FROM projects ORDER BY updated_at DESC LIMIT 5`)
	if prows != nil {
		for prows.Next() {
			var id, title, stage, updated string
			if prows.Scan(&id, &title, &stage, &updated) == nil {
				recentProjects = append(recentProjects, map[string]any{"id": id, "title": title, "stage": stage, "updatedAt": updated})
			}
		}
		prows.Close()
	}
	recentPublishes := []map[string]any{}
	prrows, _ := s.Store.DB.Query(
		`SELECT pr.id, p.title, pr.platform, pr.status, pr.updated_at FROM publish_records pr JOIN projects p ON p.id = pr.project_id ORDER BY pr.updated_at DESC LIMIT 5`)
	if prrows != nil {
		for prrows.Next() {
			var id, title, platform, status, updated string
			if prrows.Scan(&id, &title, &platform, &status, &updated) == nil {
				recentPublishes = append(recentPublishes, map[string]any{
					"id": id, "title": title, "platform": platform, "status": status, "updatedAt": updated,
				})
			}
		}
		prrows.Close()
	}
	writeOK(w, map[string]any{
		"metric": metric, "rangeDays": rangeDays,
		"totalFollowers": totalFollowers, "series": series,
		"channels": withLatest, "recentProjects": recentProjects, "recentPublishes": recentPublishes,
	})
}
