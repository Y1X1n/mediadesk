package api

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"

	"mediadesk-go/internal/ai"
	"mediadesk-go/internal/store"
)

func (s *Server) aiOrErr(w http.ResponseWriter) bool {
	if s.AI == nil {
		s.writeErr(w, "ERR_UNSUPPORTED", "AI 服务未初始化。")
		return false
	}
	return true
}

// firstArgString accepts the frontend's bare positional form (args[0] is a
// string) as well as the object form ({projectId: ...}).
func firstArgString(args []json.RawMessage, obj map[string]any, keys ...string) string {
	if s := argString(args, 0); s != "" {
		return s
	}
	for _, k := range keys {
		if v := strField(obj, k); v != "" {
			return v
		}
	}
	return ""
}

func secondStringArg(args []json.RawMessage, obj map[string]any, key string) *string {
	if len(args) > 1 {
		var s string
		if json.Unmarshal(args[1], &s) == nil && s != "" {
			return &s
		}
	}
	if v, ok := obj[key].(string); ok {
		return &v
	}
	return nil
}

func objString(obj map[string]any, key string) string {
	if v, ok := obj[key].(string); ok {
		return v
	}
	return ""
}

// ---------- copilot ----------

func (s *Server) handleCopilotStartSession(w http.ResponseWriter, args []json.RawMessage) {
	if !s.aiOrErr(w) {
		return
	}
	obj := argObject(args, 0)
	var projectID *string
	if v, ok := obj["projectId"].(string); ok && v != "" {
		projectID = &v
	}
	session, err := s.AI.StartSession(projectID, strField(obj, "title"))
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	writeOK(w, session)
}

func (s *Server) handleCopilotSessions(w http.ResponseWriter, args []json.RawMessage) {
	if !s.aiOrErr(w) {
		return
	}
	obj := argObject(args, 0)
	var projectID *string
	if v, ok := obj["projectId"].(string); ok && v != "" {
		projectID = &v
	}
	sessions, err := s.AI.ListSessions(projectID)
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	writeOK(w, sessions)
}

func (s *Server) handleCopilotHistory(w http.ResponseWriter, args []json.RawMessage) {
	if !s.aiOrErr(w) {
		return
	}
	sessionID := strField(argObject(args, 0), "sessionId")
	if sessionID == "" {
		sessionID = argString(args, 0)
	}
	history, err := s.AI.ListHistory(sessionID)
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	writeOK(w, history)
}

func (s *Server) handleCopilotSend(w http.ResponseWriter, args []json.RawMessage) {
	if !s.aiOrErr(w) {
		return
	}
	obj := argObject(args, 0)
	sessionID := strField(obj, "sessionId")
	text := strField(obj, "text")
	if text == "" {
		text = strField(obj, "message")
	}
	var pageContext map[string]any
	if raw, ok := obj["pageContext"].(map[string]any); ok {
		pageContext = raw
	}
	if sessionID == "" || strings.TrimSpace(text) == "" {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "缺少 sessionId 或发送内容。")
		return
	}
	s.AI.StartSend(sessionID, text, pageContext)
	writeOK(w, map[string]any{"completed": false})
}

func (s *Server) handleCopilotAbort(w http.ResponseWriter, args []json.RawMessage) {
	if !s.aiOrErr(w) {
		return
	}
	sessionID := strField(argObject(args, 0), "sessionId")
	if sessionID == "" {
		sessionID = argString(args, 0)
	}
	writeOK(w, map[string]any{"aborted": s.AI.AbortSession(sessionID)})
}

// ---------- writing ----------

func (s *Server) handleWritingVariants(w http.ResponseWriter, args []json.RawMessage) {
	if !s.aiOrErr(w) {
		return
	}
	obj := argObject(args, 0)
	projectID := strField(obj, "projectId")
	requestID := strField(obj, "requestId")
	if requestID == "" {
		requestID = newUUID()
	}
	ctx, cancel := context.WithCancel(context.Background())
	s.AI.RegisterCancel(requestID, cancel)
	defer s.AI.UnregisterCancel(requestID)
	defer cancel()
	emit := func(event map[string]any) {
		s.Broadcast("writing", event)
	}
	versions, err := s.AI.GenerateVariants(ctx, projectID, requestID, emit)
	if err != nil {
		if ctx.Err() != nil {
			writeOK(w, map[string]any{"versions": versions})
			return
		}
		s.writeErr(w, "ERR_PROVIDER_REQUEST", err.Error())
		return
	}
	writeOK(w, map[string]any{"versions": versions})
}

func (s *Server) handleWritingAbort(w http.ResponseWriter, args []json.RawMessage) {
	if !s.aiOrErr(w) {
		return
	}
	requestID := argString(args, 0)
	if requestID == "" {
		requestID = strField(argObject(args, 0), "requestId")
	}
	writeOK(w, map[string]any{"aborted": s.AI.Abort(requestID)})
}

func (s *Server) handleWritingDeaiScan(w http.ResponseWriter, args []json.RawMessage) {
	if !s.aiOrErr(w) {
		return
	}
	obj := argObject(args, 0)
	contentPtr := secondStringArg(args, obj, "content")
	scan, err := s.AI.DeaiScan(firstArgString(args, obj, "projectId"), contentPtr)
	if err != nil {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", err.Error())
		return
	}
	writeOK(w, scan)
}

func (s *Server) handleWritingDeaiRewrite(w http.ResponseWriter, args []json.RawMessage) {
	if !s.aiOrErr(w) {
		return
	}
	obj := argObject(args, 0)
	contentPtr := secondStringArg(args, obj, "content")
	ctx, cancel := context.WithTimeout(context.Background(), 180*time.Second)
	defer cancel()
	result, err := s.AI.DeaiRewrite(ctx, firstArgString(args, obj, "projectId"), contentPtr)
	if err != nil {
		s.writeErr(w, "ERR_PROVIDER_REQUEST", err.Error())
		return
	}
	writeOK(w, result)
}

func (s *Server) handleWritingPrepDocs(w http.ResponseWriter, args []json.RawMessage) {
	if !s.aiOrErr(w) {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 240*time.Second)
	defer cancel()
	result, err := s.AI.GeneratePrepDocs(ctx, firstArgString(args, argObject(args, 0), "projectId"))
	if err != nil {
		s.writeErr(w, "ERR_PROVIDER_REQUEST", err.Error())
		return
	}
	writeOK(w, result)
}

func (s *Server) handleWritingReadPrepDocs(w http.ResponseWriter, args []json.RawMessage) {
	if !s.aiOrErr(w) {
		return
	}
	result, err := s.AI.ReadPrepDocs(firstArgString(args, argObject(args, 0), "projectId"))
	if err != nil {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", err.Error())
		return
	}
	writeOK(w, result)
}

// ---------- deconstruct / resolver ----------

func (s *Server) handleDeconstructRun(w http.ResponseWriter, args []json.RawMessage) {
	if !s.aiOrErr(w) {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 180*time.Second)
	defer cancel()
	referenceID := firstArgString(args, argObject(args, 0), "referenceId")
	result, err := s.AI.RunDeconstruct(ctx, referenceID)
	if err != nil {
		s.writeErr(w, "ERR_PROVIDER_REQUEST", err.Error())
		return
	}
	ref, refErr := s.getReference(referenceID)
	if refErr != nil {
		s.writeErr(w, "ERR_DB", refErr.Error())
		return
	}
	writeOK(w, map[string]any{"reference": ref, "result": result})
}

func (s *Server) handleDeconstructExtractAngles(w http.ResponseWriter, args []json.RawMessage) {
	if !s.aiOrErr(w) {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 180*time.Second)
	defer cancel()
	angles, err := s.AI.ExtractAngles(ctx, firstArgString(args, argObject(args, 0), "referenceId"))
	if err != nil {
		s.writeErr(w, "ERR_PROVIDER_REQUEST", err.Error())
		return
	}
	writeOK(w, angles)
}

func (s *Server) handleResolverParse(w http.ResponseWriter, args []json.RawMessage) {
	if !s.aiOrErr(w) {
		return
	}
	writeOK(w, ai.ParseShare(firstArgString(args, argObject(args, 0), "rawInput")))
}

func (s *Server) handleResolverResolve(w http.ResponseWriter, args []json.RawMessage) {
	if !s.aiOrErr(w) {
		return
	}
	obj := argObject(args, 0)
	rawInput := firstArgString(args, obj, "rawInput")
	extractTranscript := obj["extractTranscript"] == true
	if len(args) > 1 {
		var b bool
		if json.Unmarshal(args[1], &b) == nil {
			extractTranscript = b
		}
	}
	ctx, cancel := context.WithTimeout(context.Background(), 120*time.Second)
	defer cancel()
	result, err := s.AI.ResolveShare(ctx, rawInput, extractTranscript)
	if err != nil {
		s.writeErr(w, "ERR_PROVIDER_REQUEST", err.Error())
		return
	}
	writeOK(w, result)
}

func (s *Server) handleResolverResolveCreator(w http.ResponseWriter, args []json.RawMessage) {
	if !s.aiOrErr(w) {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 120*time.Second)
	defer cancel()
	result, err := s.AI.ResolveCreator(ctx, firstArgString(args, argObject(args, 0), "rawInput"))
	if err != nil {
		s.writeErr(w, "ERR_PROVIDER_REQUEST", err.Error())
		return
	}
	writeOK(w, result)
}

// ---------- publish AI ----------

func (s *Server) handlePublishSuggestTitles(w http.ResponseWriter, args []json.RawMessage) {
	if !s.aiOrErr(w) {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 180*time.Second)
	defer cancel()
	result, err := s.AI.SuggestTitles(ctx, firstArgString(args, argObject(args, 0), "projectId"))
	if err != nil {
		s.writeErr(w, "ERR_PROVIDER_REQUEST", err.Error())
		return
	}
	writeOK(w, result)
}

func (s *Server) handlePublishAnalyze(w http.ResponseWriter, args []json.RawMessage) {
	if !s.aiOrErr(w) {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 180*time.Second)
	defer cancel()
	result, err := s.AI.AnalyzePublishReview(ctx, firstArgString(args, argObject(args, 0), "recordId"))
	if err != nil {
		s.writeErr(w, "ERR_PROVIDER_REQUEST", err.Error())
		return
	}
	writeOK(w, result)
}

// ---------- cards generate / media cover ----------

func (s *Server) handleCardsGenerate(w http.ResponseWriter, args []json.RawMessage) {
	if !s.aiOrErr(w) {
		return
	}
	obj := argObject(args, 0)
	deckID := strField(obj, "deckId")
	sourceText := strField(obj, "sourceText")
	count := 4
	if v, ok := obj["count"].(float64); ok {
		switch int(v) {
		case 4, 6, 8:
			count = int(v)
		}
	}
	deck, err := s.getDeck(deckID)
	if err != nil {
		s.writeErr(w, "ERR_NOT_FOUND", "贴图作品不存在。")
		return
	}
	if len([]rune(strings.TrimSpace(sourceText))) < 20 {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "源稿太短，无法拆卡。")
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 240*time.Second)
	defer cancel()
	slides, err := s.AI.GenerateSlidesForText(ctx, sourceText, count)
	if err != nil {
		s.writeErr(w, "ERR_PROVIDER_REQUEST", err.Error())
		return
	}
	now := store.NowISO()
	if _, err := s.Store.DB.Exec(
		`UPDATE card_decks SET cards_json = ?, updated_at = ? WHERE id = ?`,
		cardsJSON(slides), now, deckID); err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	updated, _ := s.getDeck(deckID)
	_ = deck
	writeOK(w, updated)
}

func (s *Server) handleMediaSuggestCoverPrompt(w http.ResponseWriter, args []json.RawMessage) {
	if !s.aiOrErr(w) {
		return
	}
	projectID := argString(args, 0)
	if projectID == "" {
		projectID = strField(argObject(args, 0), "projectId")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 120*time.Second)
	defer cancel()
	prompt, err := s.AI.SuggestCoverPrompt(ctx, projectID)
	if err != nil {
		s.writeErr(w, "ERR_PROVIDER_REQUEST", err.Error())
		return
	}
	writeOK(w, map[string]any{"prompt": prompt})
}

func (s *Server) handleMediaGenerateCover(w http.ResponseWriter, args []json.RawMessage) {
	if !s.aiOrErr(w) {
		return
	}
	obj := argObject(args, 0)
	ctx, cancel := context.WithTimeout(context.Background(), 240*time.Second)
	defer cancel()
	asset, prompt, err := s.AI.GenerateCover(ctx, strField(obj, "projectId"), strField(obj, "prompt"), strField(obj, "aspectRatio"), strField(obj, "kind"))
	if err != nil {
		s.writeErr(w, "ERR_PROVIDER_REQUEST", err.Error())
		return
	}
	writeOK(w, map[string]any{"asset": asset, "prompt": prompt})
}

// ---------- settings provider test / oauth stubs ----------

func (s *Server) handleTestProvider(w http.ResponseWriter, args []json.RawMessage) {
	if !s.aiOrErr(w) {
		return
	}
	obj := argObject(args, 0)
	ctx, cancel := context.WithTimeout(context.Background(), 120*time.Second)
	defer cancel()
	result, err := s.AI.TestProvider(ctx, strField(obj, "provider"), strField(obj, "modelId"))
	if err != nil {
		s.writeErr(w, "ERR_PROVIDER_REQUEST", err.Error())
		return
	}
	writeOK(w, result)
}

func (s *Server) handleLogoutProvider(w http.ResponseWriter, args []json.RawMessage) {
	providerID := argString(args, 0)
	if providerID == "" {
		providerID = strField(argObject(args, 0), "providerId")
	}
	if providerID != "" {
		if s.AI != nil {
			s.AI.RevokeOAuthIfAny(providerID)
		}
		_ = s.Secrets.Delete(providerID)
	}
	writeOK(w, map[string]any{"loggedOut": true})
}

// ---------- news search / analytics diagnose & official sync ----------

func (s *Server) handleNewsSearchHot(w http.ResponseWriter, args []json.RawMessage) {
	if !s.aiOrErr(w) {
		return
	}
	obj := argObject(args, 0)
	query := firstArgString(args, obj, "query")
	count := 10
	if len(args) > 1 {
		var n int
		if json.Unmarshal(args[1], &n) == nil && n > 0 {
			count = n
		}
	} else if v, ok := obj["count"].(float64); ok {
		count = int(v)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()
	items, err := s.AI.SearchHot(ctx, query, count)
	if err != nil {
		s.writeErr(w, "ERR_PROVIDER_REQUEST", err.Error())
		return
	}
	writeOK(w, items)
}

func (s *Server) handleAnalyticsDiagnose(w http.ResponseWriter, args []json.RawMessage) {
	if !s.aiOrErr(w) {
		return
	}
	channelID := strField(argObject(args, 0), "id")
	if channelID == "" {
		channelID = argString(args, 0)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 180*time.Second)
	defer cancel()
	diagnosis, err := s.AI.DiagnoseChannel(ctx, channelID)
	if err != nil {
		s.writeErr(w, "ERR_PROVIDER_REQUEST", err.Error())
		return
	}
	account, err := s.getChannel(channelID)
	if err != nil {
		s.writeErr(w, "ERR_NOT_FOUND", "渠道账号不存在。")
		return
	}
	writeOK(w, map[string]any{"diagnosis": diagnosis, "account": account})
}

func parseBilibiliUID(input string) string {
	re := regexp.MustCompile(`(?:space\.bilibili\.com/)?(\d+)`)
	m := re.FindStringSubmatch(input)
	if len(m) > 1 {
		return m[1]
	}
	return ""
}

func (s *Server) fetchBilibiliPublicProfile(uid string) (map[string]any, error) {
	if uid == "" {
		return nil, fmt.Errorf("缺少 B站 UID")
	}
	client := &http.Client{Timeout: 20 * time.Second}
	req, _ := http.NewRequest(http.MethodGet, "https://api.bilibili.com/x/web-interface/card?mid="+url.QueryEscape(uid), nil)
	req.Header.Set("user-agent", "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36")
	resp, err := client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	data, _ := io.ReadAll(io.LimitReader(resp.Body, 2<<20))
	var parsed struct {
		Code int `json:"code"`
		Data struct {
			Card struct {
				Name string `json:"name"`
				Face string `json:"face"`
				Fans int64  `json:"fans"`
			} `json:"card"`
			LikeNum int64 `json:"like_num"`
		} `json:"data"`
	}
	if json.Unmarshal(data, &parsed) != nil || parsed.Code != 0 {
		return nil, fmt.Errorf("B站公开资料读取失败")
	}
	return map[string]any{
		"platform": "bilibili", "platformUid": uid,
		"handleName": parsed.Data.Card.Name, "avatarUrl": parsed.Data.Card.Face,
		"followers": parsed.Data.Card.Fans, "totalReads": nil, "totalPlays": nil,
		"totalLikes": parsed.Data.LikeNum,
	}, nil
}

func (s *Server) handleAnalyticsInspectProfile(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	platform := strField(obj, "platform")
	if platform == "bilibili" {
		uid := strField(obj, "platformUid")
		if uid == "" {
			uid = parseBilibiliUID(strField(obj, "profileUrl"))
		}
		profile, err := s.fetchBilibiliPublicProfile(uid)
		if err != nil {
			s.writeErr(w, "ERR_PROVIDER_REQUEST", err.Error())
			return
		}
		writeOK(w, profile)
		return
	}
	if !s.aiOrErr(w) {
		return
	}
	rawURL := strField(obj, "profileUrl")
	if rawURL == "" {
		rawURL = strField(obj, "url")
	}
	if rawURL == "" {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "该平台主页读取需要已配置的合规解析服务；请手动填写昵称与粉丝，或配置解析服务后重试。")
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 120*time.Second)
	defer cancel()
	resolved, err := s.AI.ResolveCreator(ctx, rawURL)
	if err != nil {
		s.writeErr(w, "ERR_PROVIDER_REQUEST", err.Error())
		return
	}
	metrics, _ := resolved["metrics"].(map[string]any)
	writeOK(w, map[string]any{
		"platform": resolved["platform"], "platformUid": firstNonEmptyStr(resolved["uid"]),
		"handleName": resolved["name"], "avatarUrl": resolved["avatarUrl"],
		"followers": metrics["followers"], "totalReads": nil, "totalPlays": nil,
		"totalLikes": metrics["totalLikes"],
	})
}

func firstNonEmptyStr(v any) string {
	if s, ok := v.(string); ok {
		return s
	}
	return ""
}

func (s *Server) handleAnalyticsSyncOfficial(w http.ResponseWriter, args []json.RawMessage) {
	channelID := strField(argObject(args, 0), "id")
	if channelID == "" {
		channelID = argString(args, 0)
	}
	channel, err := s.getChannel(channelID)
	if err != nil {
		s.writeErr(w, "ERR_NOT_FOUND", "渠道账号不存在。")
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()
	switch channel.Platform {
	case "bilibili":
		uid := ""
		if channel.PlatformUID != nil {
			uid = *channel.PlatformUID
		}
		if uid == "" && channel.ProfileURL != nil {
			uid = parseBilibiliUID(*channel.ProfileURL)
		}
		profile, err := s.fetchBilibiliPublicProfile(uid)
		if err != nil {
			s.writeErr(w, "ERR_PROVIDER_REQUEST", err.Error())
			return
		}
		if err := s.applyPublicProfile(channelID, profile); err != nil {
			s.writeErr(w, "ERR_DB", err.Error())
			return
		}
	case "youtube":
		apiKey := s.Secrets.KeyOf("youtube-api")
		if strings.TrimSpace(apiKey) == "" {
			s.writeErr(w, "ERR_PROVIDER_AUTH", "YouTube 官方同步需要 YouTube Data API Key，请先在设置页配置。")
			return
		}
		if channel.PlatformUID == nil || strings.TrimSpace(*channel.PlatformUID) == "" {
			s.writeErr(w, "ERR_INVALID_ARGUMENT", "该 YouTube 渠道账号缺少 Channel ID，无法同步官方数据。")
			return
		}
		stats, err := fetchYouTubeChannelStats(ctx, *channel.PlatformUID, apiKey)
		if err != nil {
			s.writeErr(w, "ERR_PROVIDER_REQUEST", err.Error())
			return
		}
		if err := s.applyChannelStats(channelID, stats); err != nil {
			s.writeErr(w, "ERR_DB", err.Error())
			return
		}
	case "wechat":
		appID, appSecret, ok := s.wechatCredentials()
		if !ok {
			s.writeErr(w, "ERR_PROVIDER_AUTH", "尚未配置公众号 AppID/AppSecret。")
			return
		}
		token, err := s.wechatAccessToken(appID, appSecret, globalWechatTokenCache)
		if err != nil {
			s.writeErr(w, "ERR_PROVIDER_REQUEST", err.Error())
			return
		}
		// datacube: last 7 days new user net change applied to current followers
		end := time.Now().AddDate(0, 0, -1)
		begin := end.AddDate(0, 0, -6)
		net, err := fetchWechatUserSummary(ctx, token, begin, end)
		if err != nil {
			s.writeErr(w, "ERR_PROVIDER_REQUEST", err.Error())
			return
		}
		base := int64(0)
		if channel.Followers != nil {
			base = *channel.Followers
		}
		total := base + net
		if total < 0 {
			total = 0
		}
		if s.Analytics != nil {
			_ = s.Analytics.RecordSnapshot(channelID, "", &total, nil)
		}
	default:
		s.writeErr(w, "ERR_UNSUPPORTED", "该平台暂不支持官方同步，请使用作品采集。")
		return
	}
	account, _ := s.getChannel(channelID)
	var latest any
	// latest snapshot via direct query for the response envelope
	row := s.Store.DB.QueryRow(
		`SELECT `+snapshotColumns+` FROM channel_daily_snapshots WHERE channel_account_id = ? ORDER BY stat_date DESC LIMIT 1`, channelID)
	if snap, err := scanSnapshot(row); err == nil {
		latest = snap
	}
	writeOK(w, map[string]any{"account": account, "snapshot": latest})
}

func (s *Server) applyPublicProfile(channelID string, profile map[string]any) error {
	name, _ := profile["handleName"].(string)
	avatar, _ := profile["avatarUrl"].(string)
	uidText := ""
	if v, ok := profile["platformUid"].(string); ok {
		uidText = v
	}
	followers, _ := profile["followers"].(int64)
	likes, _ := profile["totalLikes"].(int64)
	now := store.NowISO()
	if _, err := s.Store.DB.Exec(
		`UPDATE channel_accounts SET handle_name = ?, avatar_url = ?, platform_uid = ?, followers = ?, total_likes = ?, auth_mode = 'public_profile', last_synced_at = ?, updated_at = ? WHERE id = ?`,
		name, avatar, uidText, followers, likes, now, now, channelID); err != nil {
		return err
	}
	if s.Analytics != nil {
		return s.Analytics.RecordSnapshot(channelID, "", &followers, nil)
	}
	return nil
}

func (s *Server) applyChannelStats(channelID string, stats map[string]any) error {
	subscribers, _ := stats["subscriberCount"].(string)
	viewCount, _ := stats["viewCount"].(string)
	videoCount, _ := stats["videoCount"].(string)
	parseNum := func(t string) *int64 {
		var n int64
		if _, err := fmt.Sscan(t, &n); err != nil {
			return nil
		}
		return &n
	}
	now := store.NowISO()
	if _, err := s.Store.DB.Exec(
		`UPDATE channel_accounts SET followers = ?, total_plays = ?, last_synced_at = ?, updated_at = ? WHERE id = ?`,
		parseNum(subscribers), parseNum(viewCount), now, now, channelID); err != nil {
		return err
	}
	_ = videoCount
	if s.Analytics != nil {
		return s.Analytics.RecordSnapshot(channelID, "", parseNum(subscribers), parseNum(viewCount))
	}
	return nil
}

func fetchYouTubeChannelStats(ctx context.Context, channelID, apiKey string) (map[string]any, error) {
	url := "https://www.googleapis.com/youtube/v3/channels?part=statistics&id=" + channelID + "&key=" + url.QueryEscape(apiKey)
	req, _ := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	data, _ := io.ReadAll(io.LimitReader(resp.Body, 2<<20))
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, fmt.Errorf("YouTube 同步失败：HTTP %d", resp.StatusCode)
	}
	var parsed struct {
		Items []struct {
			Statistics map[string]string `json:"statistics"`
		} `json:"items"`
	}
	if json.Unmarshal(data, &parsed) != nil || len(parsed.Items) == 0 {
		return nil, fmt.Errorf("YouTube 返回无可用频道数据")
	}
	out := map[string]any{}
	for k, v := range parsed.Items[0].Statistics {
		out[k] = v
	}
	return out, nil
}

func fetchWechatUserSummary(ctx context.Context, token string, begin, end time.Time) (int64, error) {
	body, _ := json.Marshal(map[string]any{
		"begin_date": begin.Format("2006-01-02"), "end_date": end.Format("2006-01-02"),
	})
	req, _ := http.NewRequestWithContext(ctx, http.MethodPost,
		"https://api.weixin.qq.com/datacube/getusersummary?access_token="+token, strings.NewReader(string(body)))
	req.Header.Set("content-type", "application/json")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return 0, err
	}
	defer resp.Body.Close()
	data, _ := io.ReadAll(io.LimitReader(resp.Body, 2<<20))
	var parsed struct {
		List []struct {
			NewUser int64 `json:"new_user"`
			DelUser int64 `json:"del_user"`
		} `json:"list"`
	}
	if json.Unmarshal(data, &parsed) != nil {
		return 0, fmt.Errorf("公众号数据摘要解析失败")
	}
	var net int64
	for _, item := range parsed.List {
		net += item.NewUser - item.DelUser
	}
	return net, nil
}
