package api

import (
	"context"
	"database/sql"
	"encoding/csv"
	"encoding/json"
	"errors"
	"net/http"
	"strings"

	"mediadesk-go/internal/ai"
	"mediadesk-go/internal/playbook"
	"mediadesk-go/internal/store"
)

type playbookPubDTO struct {
	ID               string                   `json:"id"`
	ScriptID         string                   `json:"scriptId"`
	ScriptCode       string                   `json:"scriptCode"`
	ScriptTitle      string                   `json:"scriptTitle"`
	VariantType      string                   `json:"variantType"`
	ParentScriptID   *string                  `json:"parentScriptId"`
	ProductID        string                   `json:"productId"`
	Platform         string                   `json:"platform"`
	ChannelAccountID *string                  `json:"channelAccountId"`
	PlatformItemID   string                   `json:"platformItemId"`
	PublishedURL     string                   `json:"publishedUrl"`
	PublishedAt      string                   `json:"publishedAt"`
	Metrics          playbook.PubMetrics      `json:"metrics"`
	Diagnosis        playbook.FunnelDiagnosis `json:"diagnosis"`
	Retro            *playbook.RetroReport    `json:"retro"`
	Status           string                   `json:"status"`
	CreatedAt        string                   `json:"createdAt"`
	UpdatedAt        string                   `json:"updatedAt"`
}

func (s *Server) pubRowToDTO(r store.PlaybookPublicationRow) playbookPubDTO {
	code, title, variantType := "", "", "original"
	var parentID *string
	if sc, err := s.Store.GetPlaybookScript(r.ScriptID); err == nil {
		code, title, variantType, parentID = sc.Code, sc.Title, sc.VariantType, sc.ParentScriptID
	}
	var m playbook.PubMetrics
	_ = json.Unmarshal([]byte(r.MetricsJSON), &m)
	var retro *playbook.RetroReport
	if strings.TrimSpace(r.RetroJSON) != "" {
		var parsed playbook.RetroReport
		if json.Unmarshal([]byte(r.RetroJSON), &parsed) == nil {
			retro = &parsed
		}
	}
	return playbookPubDTO{
		ID: r.ID, ScriptID: r.ScriptID, ScriptCode: code, ScriptTitle: title,
		VariantType: variantType, ParentScriptID: parentID, ProductID: r.ProductID,
		Platform: r.Platform, ChannelAccountID: r.ChannelAccountID,
		PlatformItemID: r.PlatformItemID, PublishedURL: r.PublishedURL,
		PublishedAt: r.PublishedAt, Metrics: m, Diagnosis: playbook.ClassifyFunnel(m),
		Retro: retro, Status: r.Status, CreatedAt: r.CreatedAt, UpdatedAt: r.UpdatedAt,
	}
}

func (s *Server) handlePlaybookListPubs(w http.ResponseWriter, args []json.RawMessage) {
	filter := argObject(args, 0)
	rows, err := s.Store.ListPlaybookPublications(strField(filter, "productId"))
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	items := make([]playbookPubDTO, 0, len(rows))
	for _, r := range rows {
		items = append(items, s.pubRowToDTO(r))
	}
	var setup ai.UtilitySetup
	if s.AI != nil {
		setup = s.AI.UtilitySetup()
	}
	writeOK(w, map[string]any{
		"items":          items,
		"analysisTarget": setup.Target,
		"analysisHint":   setup.Hint,
	})
}

func (s *Server) pullChannelWorkMetrics(platformItemID, publishedURL string, m *playbook.PubMetrics) bool {
	if platformItemID == "" && publishedURL == "" {
		return false
	}
	var views, likes, comments, shares sql.NullInt64
	err := s.Store.DB.QueryRow(
		`SELECT views, likes, comments, shares FROM channel_works
		 WHERE (? != '' AND platform_item_id = ?) OR (? != '' AND url = ?)
		 ORDER BY collected_at DESC LIMIT 1`,
		platformItemID, platformItemID, publishedURL, publishedURL,
	).Scan(&views, &likes, &comments, &shares)
	if err != nil {
		return false
	}
	if views.Valid {
		v := views.Int64
		m.Views = &v
	}
	if likes.Valid {
		v := likes.Int64
		m.Likes = &v
	}
	if comments.Valid {
		v := comments.Int64
		m.Comments = &v
	}
	if shares.Valid {
		v := shares.Int64
		m.Shares = &v
	}
	return true
}

func (s *Server) handlePlaybookBindPub(w http.ResponseWriter, args []json.RawMessage) {
	scriptID := strings.TrimSpace(argString(args, 0))
	obj := argObject(args, 1)
	sc, err := s.Store.GetPlaybookScript(scriptID)
	if errors.Is(err, sql.ErrNoRows) {
		s.writeErr(w, "ERR_NOT_FOUND", "分镜脚本不存在。")
		return
	}
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	var metrics playbook.PubMetrics
	if raw, ok := obj["metrics"]; ok && raw != nil {
		b, _ := json.Marshal(raw)
		_ = json.Unmarshal(b, &metrics)
	}
	itemID := strings.TrimSpace(strField(obj, "platformItemId"))
	pubURL := strings.TrimSpace(strField(obj, "publishedUrl"))
	s.pullChannelWorkMetrics(itemID, pubURL, &metrics)
	mb, _ := json.Marshal(metrics)
	now := store.NowISO()
	pubAt := strings.TrimSpace(strField(obj, "publishedAt"))
	if pubAt == "" {
		pubAt = now
	}
	row := store.PlaybookPublicationRow{
		ID: newUUID(), ScriptID: scriptID, ProductID: sc.ProductID,
		Platform:         normalizePlaybookPlatform(strField(obj, "platform")),
		ChannelAccountID: optStringPtr(obj, "channelAccountId"),
		PlatformItemID:   itemID, PublishedURL: pubURL, PublishedAt: pubAt,
		MetricsJSON: string(mb), Status: "published", CreatedAt: now, UpdatedAt: now,
	}
	if err := s.Store.InsertPlaybookPublication(row); err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	sc.Status = "published"
	sc.UpdatedAt = now
	_ = s.Store.UpdatePlaybookScript(sc)
	writeOK(w, s.pubRowToDTO(row))
}

func (s *Server) handlePlaybookSyncChannelMetrics(w http.ResponseWriter, args []json.RawMessage) {
	productID := strings.TrimSpace(argString(args, 0))
	rows, err := s.Store.ListPlaybookPublications(productID)
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	synced, now := 0, store.NowISO()
	for _, r := range rows {
		var m playbook.PubMetrics
		_ = json.Unmarshal([]byte(r.MetricsJSON), &m)
		if s.pullChannelWorkMetrics(r.PlatformItemID, r.PublishedURL, &m) {
			mb, _ := json.Marshal(m)
			r.MetricsJSON = string(mb)
			r.UpdatedAt = now
			if s.Store.UpdatePlaybookPublication(r) == nil {
				synced++
			}
		}
	}
	writeOK(w, map[string]any{"synced": synced})
}

func (s *Server) handlePlaybookImportMetricsCSV(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	productID := strings.TrimSpace(strField(obj, "productId"))
	csvText := strings.TrimSpace(strField(obj, "csvText"))
	if csvText == "" {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "CSV 内容不能为空。")
		return
	}
	reader := csv.NewReader(strings.NewReader(csvText))
	reader.FieldsPerRecord = -1
	records, err := reader.ReadAll()
	if err != nil || len(records) < 2 {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "CSV 至少需要表头行与一行数据。")
		return
	}
	colIdx := map[string]int{}
	for i, h := range records[0] {
		colIdx[strings.ToLower(strings.TrimSpace(strings.TrimPrefix(h, "\ufeff")))] = i
	}
	pick := func(row []string, names ...string) string {
		for _, n := range names {
			if idx, ok := colIdx[n]; ok && idx < len(row) {
				if v := strings.TrimSpace(row[idx]); v != "" {
					return v
				}
			}
		}
		return ""
	}

	pubs, err := s.Store.ListPlaybookPublications(productID)
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	byCode, byItem, byURL := map[string]store.PlaybookPublicationRow{}, map[string]store.PlaybookPublicationRow{}, map[string]store.PlaybookPublicationRow{}
	for _, p := range pubs {
		if sc, err := s.Store.GetPlaybookScript(p.ScriptID); err == nil && sc.Code != "" {
			byCode[strings.ToUpper(sc.Code)] = p
		}
		if p.PlatformItemID != "" {
			byItem[p.PlatformItemID] = p
		}
		if p.PublishedURL != "" {
			byURL[p.PublishedURL] = p
		}
	}

	updated, now := 0, store.NowISO()
	for _, row := range records[1:] {
		code := strings.ToUpper(pick(row, "code", "scriptcode", "脚本编号", "编号"))
		itemID := pick(row, "itemid", "platformitemid", "作品id", "视频id")
		link := pick(row, "url", "链接", "作品链接")
		var target store.PlaybookPublicationRow
		var found bool
		if code != "" {
			target, found = byCode[code]
		}
		if !found && itemID != "" {
			target, found = byItem[itemID]
		}
		if !found && link != "" {
			target, found = byURL[link]
		}
		if !found {
			continue
		}
		var m playbook.PubMetrics
		_ = json.Unmarshal([]byte(target.MetricsJSON), &m)
		if v := parseOptInt64(pick(row, "views", "播放", "播放量")); v != nil {
			m.Views = v
		}
		if v := parseOptInt64(pick(row, "likes", "点赞")); v != nil {
			m.Likes = v
		}
		if v := parseOptInt64(pick(row, "comments", "评论")); v != nil {
			m.Comments = v
		}
		if v := parseOptInt64(pick(row, "shares", "转发")); v != nil {
			m.Shares = v
		}
		if v := parseOptFloat(pick(row, "hold3s", "hold3srate", "3秒留存", "3秒完播")); v != nil {
			m.Hold3sRate = v
		}
		if v := parseOptFloat(pick(row, "completion", "completionrate", "完播率")); v != nil {
			m.CompletionRate = v
		}
		if v := parseOptFloat(pick(row, "avgwatch", "平均观看", "平均观看时长")); v != nil {
			m.AvgWatchSec = v
		}
		if v := parseOptFloat(pick(row, "ctr", "点击率", "内容兴趣点击率")); v != nil {
			m.CTR = v
		}
		mb, _ := json.Marshal(m)
		target.MetricsJSON = string(mb)
		target.UpdatedAt = now
		if s.Store.UpdatePlaybookPublication(target) == nil {
			updated++
		}
	}
	writeOK(w, map[string]any{"updated": updated})
}

func (s *Server) handlePlaybookAIAnalyzePub(ctx context.Context, w http.ResponseWriter, args []json.RawMessage) {
	pubID := strings.TrimSpace(argString(args, 0))
	opts := argObject(args, 1)
	if !s.directorRecipientAllowed(w, strField(opts, "destination")) {
		return
	}
	pub, err := s.Store.GetPlaybookPublication(pubID)
	if errors.Is(err, sql.ErrNoRows) {
		s.writeErr(w, "ERR_NOT_FOUND", "发布记录不存在。")
		return
	}
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	dto := s.pubRowToDTO(pub)
	scRow, _ := s.Store.GetPlaybookScript(pub.ScriptID)
	scDTO := s.buildScriptDTO(scRow)
	prodCtx, _, _ := s.loadProductContextForAI(pub.ProductID)

	// Include controlled-variable siblings sharing the same mother script.
	allPubs, _ := s.Store.ListPlaybookPublications(pub.ProductID)
	siblings := []map[string]any{}
	rootID := pub.ScriptID
	if scRow.ParentScriptID != nil {
		rootID = *scRow.ParentScriptID
	}
	for _, other := range allPubs {
		if other.ID == pub.ID {
			continue
		}
		osc, err := s.Store.GetPlaybookScript(other.ScriptID)
		if err != nil {
			continue
		}
		if osc.ID == rootID || (osc.ParentScriptID != nil && *osc.ParentScriptID == rootID) {
			siblings = append(siblings, map[string]any{
				"code": osc.Code, "title": osc.Title, "metrics": json.RawMessage(other.MetricsJSON),
			})
		}
	}
	payload, _ := json.Marshal(map[string]any{
		"productContext": prodCtx,
		"script":         scDTO.Script,
		"metrics":        dto.Metrics,
		"diagnosis":      dto.Diagnosis,
		"siblings":       siblings,
		"comments":       strings.TrimSpace(strField(opts, "comments")),
	})
	raw, err := s.AI.CompleteDeclaredUtilityLimited(ctx, strField(opts, "destination"),
		playbook.RetroInstructions,
		string(payload)+"\n\n严格输出 JSON 对象，不要 Markdown 围栏。", 3500)
	if err != nil {
		s.writeErr(w, "ERR_AI", err.Error())
		return
	}
	retro, err := playbook.ReadRetroReport(raw)
	if err != nil {
		s.writeErr(w, "ERR_AI", err.Error())
		return
	}
	rb, _ := json.Marshal(retro)
	pub.RetroJSON = string(rb)
	pub.UpdatedAt = store.NowISO()
	if err := s.Store.UpdatePlaybookPublication(pub); err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	writeOK(w, s.pubRowToDTO(pub))
}

// handlePlaybookPromoteMother turns a winning published script into a tier-1
// own_mother entry in the sourcing pool ready for next-day hook amplification.
func (s *Server) handlePlaybookPromoteMother(w http.ResponseWriter, args []json.RawMessage) {
	pubID := strings.TrimSpace(argString(args, 0))
	pub, err := s.Store.GetPlaybookPublication(pubID)
	if errors.Is(err, sql.ErrNoRows) {
		s.writeErr(w, "ERR_NOT_FOUND", "发布记录不存在。")
		return
	}
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	dto := s.pubRowToDTO(pub)
	scRow, _ := s.Store.GetPlaybookScript(pub.ScriptID)
	scDTO := s.buildScriptDTO(scRow)
	md := playbook.RenderScriptMarkdown(scDTO.Script, scDTO.Audit)
	now := store.NowISO()
	prodID := pub.ProductID
	refRow := store.PlaybookRefRow{
		ID: newUUID(), ProductID: &prodID, Tier: "own_mother", Platform: pub.Platform,
		Title:  "[自营母片] " + dto.ScriptCode + " · " + dto.ScriptTitle,
		Author: "自营起量", URL: pub.PublishedURL, Transcript: md,
		MetricsJSON: pub.MetricsJSON, ShellStatus: "shootable",
		ShellReason: dto.Diagnosis.Label, MatchScore: 100,
		CreatedAt: now, UpdatedAt: now,
	}
	if err := s.Store.InsertPlaybookReference(refRow); err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	pub.Status = "promoted_mother"
	pub.UpdatedAt = now
	_ = s.Store.UpdatePlaybookPublication(pub)
	writeOK(w, map[string]any{"publication": s.pubRowToDTO(pub), "reference": refRowToDTO(refRow)})
}
