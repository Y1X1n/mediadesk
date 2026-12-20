package api

import (
	"context"
	"database/sql"
	"encoding/csv"
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"strings"

	"mediadesk-go/internal/ai"
	"mediadesk-go/internal/playbook"
	"mediadesk-go/internal/store"
	"mediadesk-go/internal/workspace"
)

type playbookRefMetrics struct {
	Impressions    *int64   `json:"impressions,omitempty"`
	Views          *int64   `json:"views,omitempty"`
	Likes          *int64   `json:"likes,omitempty"`
	Comments       *int64   `json:"comments,omitempty"`
	Shares         *int64   `json:"shares,omitempty"`
	Hold3sRate     *float64 `json:"hold3sRate,omitempty"`
	CompletionRate *float64 `json:"completionRate,omitempty"`
}

type playbookRefDTO struct {
	ID             string                       `json:"id"`
	ProductID      *string                      `json:"productId"`
	Tier           string                       `json:"tier"`
	Platform       string                       `json:"platform"`
	Title          string                       `json:"title"`
	Author         string                       `json:"author"`
	URL            string                       `json:"url"`
	LocalMediaPath string                       `json:"localMediaPath"`
	CoverURL       string                       `json:"coverUrl"`
	Transcript     string                       `json:"transcript"`
	CommentsText   string                       `json:"commentsText"`
	Metrics        playbookRefMetrics           `json:"metrics"`
	ShellStatus    string                       `json:"shellStatus"`
	ShellReason    string                       `json:"shellReason"`
	MatchScore     int                          `json:"matchScore"`
	Breakdown      *playbook.ReferenceBreakdown `json:"breakdown"`
	LinkedIdeaID   *string                      `json:"linkedIdeaId"`
	ExternalID     string                       `json:"externalId"`
	CreatedAt      string                       `json:"createdAt"`
	UpdatedAt      string                       `json:"updatedAt"`
}

var validRefTiers = map[string]bool{
	"own_mother": true, "competitor": true, "cross_category": true,
}

func refRowToDTO(r store.PlaybookRefRow) playbookRefDTO {
	var m playbookRefMetrics
	_ = json.Unmarshal([]byte(r.MetricsJSON), &m)
	var bd *playbook.ReferenceBreakdown
	if strings.TrimSpace(r.BreakdownJSON) != "" {
		var parsed playbook.ReferenceBreakdown
		if json.Unmarshal([]byte(r.BreakdownJSON), &parsed) == nil {
			bd = &parsed
		}
	}
	return playbookRefDTO{
		ID: r.ID, ProductID: r.ProductID, Tier: r.Tier, Platform: r.Platform,
		Title: r.Title, Author: r.Author, URL: r.URL, LocalMediaPath: r.LocalMediaPath,
		CoverURL: r.CoverURL, Transcript: r.Transcript, CommentsText: r.CommentsText,
		Metrics: m, ShellStatus: r.ShellStatus, ShellReason: r.ShellReason,
		MatchScore: r.MatchScore, Breakdown: bd, LinkedIdeaID: r.LinkedIdeaID,
		ExternalID: r.ExternalID, CreatedAt: r.CreatedAt, UpdatedAt: r.UpdatedAt,
	}
}

func (s *Server) handlePlaybookListRefs(w http.ResponseWriter, args []json.RawMessage) {
	filter := argObject(args, 0)
	rows, err := s.Store.ListPlaybookReferences(
		strField(filter, "productId"), strField(filter, "tier"), strField(filter, "shellStatus"),
	)
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	items := make([]playbookRefDTO, 0, len(rows))
	counts := s.Store.CountPlaybookRefTiers(strField(filter, "productId"))
	for _, r := range rows {
		items = append(items, refRowToDTO(r))
	}
	var setup ai.UtilitySetup
	if s.AI != nil {
		setup = s.AI.UtilitySetup()
	}
	writeOK(w, map[string]any{
		"items":          items,
		"counts":         counts,
		"analysisTarget": setup.Target,
		"analysisHint":   setup.Hint,
	})
}

func (s *Server) handlePlaybookAddRef(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	title := strings.TrimSpace(strField(obj, "title"))
	rawURL := strings.TrimSpace(strField(obj, "url"))
	if title == "" && rawURL != "" {
		parsed := ai.ParseShare(rawURL)
		if hint, _ := parsed["hintTitle"].(string); strings.TrimSpace(hint) != "" {
			title = strings.TrimSpace(hint)
		} else {
			title = rawURL
		}
		if clean, _ := parsed["url"].(string); clean != "" {
			rawURL = clean
		}
	}
	if title == "" {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "请至少填写标题、分享链接或参考内容。")
		return
	}
	tier := strFieldDef(obj, "tier", "competitor")
	if !validRefTiers[tier] {
		tier = "competitor"
	}
	metricsRaw := "{}"
	if m, ok := obj["metrics"]; ok && m != nil {
		if b, err := json.Marshal(m); err == nil {
			metricsRaw = string(b)
		}
	}
	now := store.NowISO()
	row := store.PlaybookRefRow{
		ID:             newUUID(),
		ProductID:      optStringPtr(obj, "productId"),
		Tier:           tier,
		Platform:       normalizePlaybookPlatform(strField(obj, "platform")),
		Title:          title,
		Author:         strings.TrimSpace(strField(obj, "author")),
		URL:            rawURL,
		LocalMediaPath: strings.TrimSpace(strField(obj, "localMediaPath")),
		CoverURL:       strings.TrimSpace(strField(obj, "coverUrl")),
		Transcript:     strings.TrimSpace(strField(obj, "transcript")),
		CommentsText:   strings.TrimSpace(strField(obj, "commentsText")),
		MetricsJSON:    metricsRaw,
		ShellStatus:    "pending",
		ExternalID:     strings.TrimSpace(strField(obj, "externalId")),
		CreatedAt:      now,
		UpdatedAt:      now,
	}
	if tier == "own_mother" {
		row.ShellStatus = "shootable"
		row.MatchScore = 100
		row.ShellReason = "自家已验证起量母片，可直接放大裂变前 3 秒钩子"
	}
	if err := s.Store.InsertPlaybookReference(row); err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	writeOK(w, refRowToDTO(row))
}

func (s *Server) handlePlaybookDeleteRef(w http.ResponseWriter, args []json.RawMessage) {
	id := strings.TrimSpace(argString(args, 0))
	if id == "" {
		id = strings.TrimSpace(strField(argObject(args, 0), "id"))
	}
	if err := s.Store.SoftDeletePlaybookReference(id, store.NowISO()); errors.Is(err, sql.ErrNoRows) {
		s.writeErr(w, "ERR_NOT_FOUND", "参考片不存在。")
		return
	} else if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	writeOK(w, map[string]any{"deletedId": id, "trashKind": "reference"})
}

func parseOptFloat(s string) *float64 {
	clean := strings.TrimSpace(strings.TrimSuffix(strings.ReplaceAll(s, ",", ""), "%"))
	if clean == "" {
		return nil
	}
	v, err := strconv.ParseFloat(clean, 64)
	if err != nil {
		return nil
	}
	return &v
}

func parseOptInt64(s string) *int64 {
	clean := strings.TrimSpace(strings.ReplaceAll(s, ",", ""))
	if clean == "" {
		return nil
	}
	if f, err := strconv.ParseFloat(clean, 64); err == nil {
		n := int64(f)
		return &n
	}
	return nil
}

// handlePlaybookImportRefsCSV imports competitor/own-report CSV rows directly
// into the three-tier sourcing pool so teams can paste exports from ad tools.
func (s *Server) handlePlaybookImportRefsCSV(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	csvText := strings.TrimSpace(strField(obj, "csvText"))
	if csvText == "" {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "CSV 内容不能为空。")
		return
	}
	tier := strFieldDef(obj, "tier", "competitor")
	if !validRefTiers[tier] {
		tier = "competitor"
	}
	platform := normalizePlaybookPlatform(strField(obj, "platform"))
	productID := optStringPtr(obj, "productId")

	reader := csv.NewReader(strings.NewReader(csvText))
	reader.FieldsPerRecord = -1
	records, err := reader.ReadAll()
	if err != nil || len(records) < 2 {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "CSV 至少需要表头行和一行数据。")
		return
	}
	colIdx := map[string]int{}
	for i, h := range records[0] {
		key := strings.ToLower(strings.TrimSpace(strings.TrimPrefix(h, "\ufeff")))
		colIdx[key] = i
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

	now := store.NowISO()
	imported := 0
	for _, row := range records[1:] {
		title := pick(row, "title", "标题", "视频标题", "素材名称")
		link := pick(row, "url", "链接", "视频链接")
		if title == "" && link == "" {
			continue
		}
		if title == "" {
			title = link
		}
		metrics := playbookRefMetrics{
			Impressions:    parseOptInt64(pick(row, "impressions", "曝光", "曝光量")),
			Views:          parseOptInt64(pick(row, "views", "播放", "播放量")),
			Likes:          parseOptInt64(pick(row, "likes", "点赞", "点赞数")),
			Comments:       parseOptInt64(pick(row, "comments", "评论", "评论数")),
			Shares:         parseOptInt64(pick(row, "shares", "转发", "分享")),
			Hold3sRate:     parseOptFloat(pick(row, "hold3s", "3秒完播", "3秒留存")),
			CompletionRate: parseOptFloat(pick(row, "completion", "完播率")),
		}
		mb, _ := json.Marshal(metrics)
		status, score, reason := "pending", 0, ""
		if tier == "own_mother" {
			status, score, reason = "shootable", 100, "导入自营起量母片"
		}
		if err := s.Store.InsertPlaybookReference(store.PlaybookRefRow{
			ID: newUUID(), ProductID: productID, Tier: tier, Platform: platform,
			Title: title, Author: pick(row, "author", "作者", "竞品", "账号"),
			URL: link, Transcript: pick(row, "transcript", "逐字稿", "口播", "文案"),
			CommentsText: pick(row, "comments", "评论", "热评"),
			MetricsJSON:  string(mb), ShellStatus: status, ShellReason: reason, MatchScore: score,
			CreatedAt: now, UpdatedAt: now,
		}); err == nil {
			imported++
		}
	}
	writeOK(w, map[string]any{"imported": imported})
}

func (s *Server) loadProductContextForAI(productID string) (map[string]any, map[string]playbook.Fact, error) {
	prod, err := s.Store.GetPlaybookProduct(productID)
	if err != nil {
		return nil, nil, err
	}
	factRows, err := s.Store.ListPlaybookFacts(productID)
	if err != nil {
		return nil, nil, err
	}
	factMap := map[string]playbook.Fact{}
	factsList := []playbook.MatrixFact{}
	for _, r := range factRows {
		def, _ := playbook.FieldOf(r.FieldKey)
		factMap[r.FieldKey] = playbook.Fact{Field: r.FieldKey, Value: r.ValueText, Status: r.Status, Source: r.SourceNote}
		factsList = append(factsList, playbook.MatrixFact{
			Field: r.FieldKey, Label: def.Label, Value: r.ValueText, Status: r.Status,
		})
	}
	return map[string]any{
		"product":        prod.Name,
		"market":         prod.Market,
		"platform":       prod.Platform,
		"audienceNote":   prod.AudienceNote,
		"allowedFormats": prod.AllowedFormats,
		"blockedFormats": prod.BlockedFormats,
		"facts":          factsList,
	}, factMap, nil
}

// handlePlaybookAIScreenRefs runs AI screening against the product's Fact
// Register and allowed/blocked shooting shells.
func (s *Server) handlePlaybookAIScreenRefs(ctx context.Context, w http.ResponseWriter, args []json.RawMessage) {
	productID := strings.TrimSpace(argString(args, 0))
	opts := argObject(args, 1)
	if productID == "" {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "请先选择一个商品档案再执行 AI 筛选。")
		return
	}
	if !s.directorRecipientAllowed(w, strField(opts, "destination")) {
		return
	}
	prodCtx, _, err := s.loadProductContextForAI(productID)
	if errors.Is(err, sql.ErrNoRows) {
		s.writeErr(w, "ERR_NOT_FOUND", "商品档案不存在。")
		return
	}
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	rows, err := s.Store.ListPlaybookReferences(productID, strField(opts, "tier"), "")
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	batch := []map[string]any{}
	byID := map[string]store.PlaybookRefRow{}
	for _, r := range rows {
		if r.Tier == "own_mother" || len(batch) >= 20 {
			continue
		}
		byID[r.ID] = r
		batch = append(batch, map[string]any{
			"id": r.ID, "tier": r.Tier, "title": r.Title, "author": r.Author,
			"transcript": truncateText(r.Transcript, 400), "metrics": json.RawMessage(r.MetricsJSON),
		})
	}
	if len(batch) == 0 {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "当前列表没有可筛选的竞品或跨类目参考片。")
		return
	}
	payload, _ := json.Marshal(map[string]any{"productContext": prodCtx, "references": batch})
	raw, err := s.AI.CompleteDeclaredUtilityLimited(ctx, strField(opts, "destination"),
		playbook.ScreenInstructions,
		string(payload)+"\n\n严格输出 JSON 对象，不要 Markdown 围栏。", 3500)
	if err != nil {
		s.writeErr(w, "ERR_AI", err.Error())
		return
	}
	results, err := playbook.ReadScreenResults(raw)
	if err != nil {
		s.writeErr(w, "ERR_AI", err.Error())
		return
	}
	updated, now := 0, store.NowISO()
	for _, res := range results {
		row, ok := byID[res.ID]
		if !ok {
			continue
		}
		row.ShellStatus = res.ShellStatus
		row.ShellReason = res.Reason
		row.MatchScore = res.MatchScore
		row.UpdatedAt = now
		if s.Store.UpdatePlaybookReference(row) == nil {
			updated++
		}
	}
	writeOK(w, map[string]any{"updated": updated})
}

// handlePlaybookAIBreakdownRef delegates reference deconstruction to the
// confirmed online AI (attaching local video directly when provided).
func (s *Server) handlePlaybookAIBreakdownRef(ctx context.Context, w http.ResponseWriter, args []json.RawMessage) {
	refID := strings.TrimSpace(argString(args, 0))
	opts := argObject(args, 1)
	if refID == "" {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "缺少参考片 ID。")
		return
	}
	if !s.directorRecipientAllowed(w, strField(opts, "destination")) {
		return
	}
	row, err := s.Store.GetPlaybookReference(refID)
	if errors.Is(err, sql.ErrNoRows) {
		s.writeErr(w, "ERR_NOT_FOUND", "参考片不存在。")
		return
	}
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	productID := strings.TrimSpace(strField(opts, "productId"))
	if productID == "" && row.ProductID != nil {
		productID = *row.ProductID
	}
	var prodCtx map[string]any
	if productID != "" {
		prodCtx, _, _ = s.loadProductContextForAI(productID)
	}

	var attachments []ai.MediaAttachment
	if strings.TrimSpace(row.LocalMediaPath) != "" {
		att, err := ai.LoadLocalAttachment(row.LocalMediaPath)
		if err != nil {
			s.writeErr(w, "ERR_INVALID_ARGUMENT", err.Error())
			return
		}
		attachments = append(attachments, att)
	}
	if len(attachments) == 0 && strings.TrimSpace(row.Transcript) == "" && strings.TrimSpace(row.CommentsText) == "" {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "请至少附上本地视频文件、逐字稿或热评文本，不能只凭标题盲拆。")
		return
	}
	payload, _ := json.Marshal(map[string]any{
		"productContext": prodCtx,
		"reference": map[string]any{
			"tier": row.Tier, "platform": row.Platform, "title": row.Title,
			"author": row.Author, "transcript": truncateText(row.Transcript, 6000),
			"comments": truncateText(row.CommentsText, 3000), "hasVideo": len(attachments) > 0,
		},
	})
	raw, err := s.AI.CompleteDeclaredUtilityMultimodal(ctx, strField(opts, "destination"),
		playbook.BreakdownInstructions,
		string(payload)+"\n\n严格输出一个 JSON 对象，不要 Markdown 围栏。", attachments, 4500)
	if err != nil {
		s.writeErr(w, "ERR_AI", err.Error())
		return
	}
	bd, err := playbook.ReadBreakdown(raw)
	if err != nil {
		s.writeErr(w, "ERR_AI", err.Error())
		return
	}
	bd.SuggestedCorpus = playbook.ExtractCorpusCandidates(bd)
	b, _ := json.Marshal(bd)
	row.BreakdownJSON = string(b)
	row.ShellStatus = bd.ShellStatus
	if bd.ShellReason != "" {
		row.ShellReason = bd.ShellReason
	}
	row.UpdatedAt = store.NowISO()
	if err := s.Store.UpdatePlaybookReference(row); err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	if err := s.ensureLayout(); err == nil {
		_, _ = workspace.ExportBreakdown(s.Store.WorkspaceRoot, "videos",
			row.Title+"_5层骨相拆片", renderBreakdownMarkdown(row.Title, bd))
	}
	writeOK(w, refRowToDTO(row))
}

func truncateText(s string, maxRunes int) string {
	r := []rune(strings.TrimSpace(s))
	if len(r) <= maxRunes {
		return string(r)
	}
	return string(r[:maxRunes])
}
