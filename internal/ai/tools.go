package ai

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"mediadesk-go/internal/store"
)

type ApplyAction struct {
	Kind           string `json:"kind"`
	ProjectID      string `json:"projectId"`
	VersionRelPath string `json:"versionRelPath"`
	Label          string `json:"label"`
	CharCount      int    `json:"charCount"`
}

type toolHandler func(ctx context.Context, args map[string]any) (string, *ApplyAction, error)

func (s *Service) toolDefinitions() []ToolDef {
	defs := []struct {
		name, desc string
		props      map[string]any
		required   []string
	}{
		{"list_projects", "列出全部项目（id/标题/阶段）", map[string]any{}, nil},
		{"get_project_script", "读取项目主稿全文", map[string]any{"projectId": strProp()}, []string{"projectId"}},
		{"create_project", "新建项目（自动建文件夹与空主稿）", map[string]any{"title": strProp(), "goal": strProp(), "accountId": strProp()}, []string{"title"}},
		{"save_script_version", "把给定内容保存为项目的新版本快照并返回可应用动作", map[string]any{"projectId": strProp(), "content": strProp(), "label": strProp()}, []string{"projectId", "content"}},
		{"list_accounts", "列出账号档案", map[string]any{}, nil},
		{"search_references", "按关键词搜索参考素材", map[string]any{"keyword": strProp(), "limit": numProp()}, nil},
		{"import_reference_text", "把一段文本存为手动参考条目", map[string]any{"text": strProp(), "title": strProp(), "url": strProp()}, []string{"text"}},
		{"deconstruct_reference", "拆解一条参考素材并存入拆解结果", map[string]any{"referenceId": strProp()}, []string{"referenceId"}},
		{"generate_script_variants", "按三种角度为项目生成口播变体版本", map[string]any{"projectId": strProp()}, []string{"projectId"}},
		{"deai_rewrite_script", "对主稿做去 AI 味重写并存为新版本", map[string]any{"projectId": strProp(), "content": strProp()}, []string{"projectId"}},
		{"generate_prep_docs", "为项目生成提词稿与拍摄清单文件", map[string]any{"projectId": strProp()}, []string{"projectId"}},
		{"resolve_share_link", "解析分享链接为结构化内容", map[string]any{"url": strProp()}, []string{"url"}},
		{"get_deep_breakdown", "生成并读取参考素材的深度拆解", map[string]any{"referenceId": strProp()}, []string{"referenceId"}},
		{"scan_compliance", "扫描稿件中的绝对化/风险用语", map[string]any{"projectId": strProp(), "content": strProp()}, nil},
		{"score_viral", "按五维标准评估稿件爆款潜力", map[string]any{"projectId": strProp(), "content": strProp()}, nil},
		{"create_card_deck", "把项目主稿拆成贴图卡片组", map[string]any{"projectId": strProp(), "themeId": strProp(), "count": numProp()}, []string{"projectId"}},
		{"transcribe_media", "对素材运行语音转写并保存字幕", map[string]any{"assetId": strProp()}, []string{"assetId"}},
		{"generate_cover_image", "根据项目与提示词生成封面/配图并存为素材", map[string]any{"projectId": strProp(), "prompt": strProp(), "aspectRatio": strProp(), "kind": strProp()}, []string{"projectId"}},
		{"export_jianying_draft", "导出剪映草稿包", map[string]any{"projectId": strProp()}, []string{"projectId"}},
		{"format_wechat_article", "按公众号主题把主稿渲染为 HTML", map[string]any{"projectId": strProp(), "themeId": strProp()}, []string{"projectId"}},
		{"create_platform_export_pack", "为指定平台生成发布导出包", map[string]any{"projectId": strProp(), "platform": strProp()}, []string{"projectId", "platform"}},
		{"analyze_publish_review", "对一条已发布记录做数据复盘分析", map[string]any{"recordId": strProp()}, []string{"recordId"}},
	}
	out := []ToolDef{}
	for _, d := range defs {
		schema := map[string]any{"type": "object", "properties": d.props}
		if len(d.required) > 0 {
			schema["required"] = d.required
		}
		params, _ := json.Marshal(schema)
		out = append(out, ToolDef{Name: d.name, Description: d.desc, Parameters: params})
	}
	return out
}

func strProp() map[string]any { return map[string]any{"type": "string"} }
func numProp() map[string]any { return map[string]any{"type": "number"} }

func (s *Service) executeTool(ctx context.Context, name, argsJSON string) (string, *ApplyAction, error) {
	args := map[string]any{}
	_ = json.Unmarshal([]byte(argsJSON), &args)
	handlers := map[string]toolHandler{
		"list_projects":               s.toolListProjects,
		"get_project_script":          s.toolGetProjectScript,
		"create_project":              s.toolCreateProject,
		"save_script_version":         s.toolSaveScriptVersion,
		"list_accounts":               s.toolListAccounts,
		"search_references":           s.toolSearchReferences,
		"import_reference_text":       s.toolImportReferenceText,
		"deconstruct_reference":       s.toolDeconstructReference,
		"generate_script_variants":    s.toolGenerateVariants,
		"deai_rewrite_script":         s.toolDeaiRewrite,
		"generate_prep_docs":          s.toolGeneratePrepDocs,
		"resolve_share_link":          s.toolResolveShareLink,
		"get_deep_breakdown":          s.toolGetDeepBreakdown,
		"scan_compliance":             s.toolScanCompliance,
		"score_viral":                 s.toolScoreViral,
		"create_card_deck":            s.toolCreateCardDeck,
		"transcribe_media":            s.toolTranscribeMedia,
		"generate_cover_image":        s.toolGenerateCover,
		"export_jianying_draft":       s.toolExportJianying,
		"format_wechat_article":       s.toolFormatWechat,
		"create_platform_export_pack": s.toolCreateExportPack,
		"analyze_publish_review":      s.toolAnalyzeReview,
	}
	h, ok := handlers[name]
	if !ok {
		return "", nil, fmt.Errorf("未知工具：%s", name)
	}
	return h(ctx, args)
}

func argStr(args map[string]any, key string) string {
	if v, ok := args[key].(string); ok {
		return v
	}
	return ""
}

func jsonTextOut(v any) string {
	data, _ := json.Marshal(v)
	return string(data)
}

func (s *Service) toolListProjects(ctx context.Context, args map[string]any) (string, *ApplyAction, error) {
	rows, err := s.Store.DB.Query(`SELECT id, title, stage FROM projects ORDER BY updated_at DESC LIMIT 200`)
	if err != nil {
		return "", nil, err
	}
	defer rows.Close()
	items := []map[string]any{}
	for rows.Next() {
		var id, title, stage string
		if rows.Scan(&id, &title, &stage) == nil {
			items = append(items, map[string]any{"id": id, "title": title, "stage": stage})
		}
	}
	return jsonTextOut(items), nil, nil
}

func (s *Service) toolGetProjectScript(ctx context.Context, args map[string]any) (string, *ApplyAction, error) {
	content, _, err := s.readScript(argStr(args, "projectId"))
	if err != nil {
		return "", nil, err
	}
	return content, nil, nil
}

func (s *Service) toolCreateProject(ctx context.Context, args map[string]any) (string, *ApplyAction, error) {
	title := strings.TrimSpace(argStr(args, "title"))
	if title == "" {
		return "", nil, fmt.Errorf("项目标题不能为空")
	}
	now := time.Now()
	folderRel := buildFolderName(newUUID(), title, now)
	p := projectInfo{ID: newUUID(), Title: title, Goal: argStr(args, "goal"), FolderRelPath: folderRel}
	if v := argStr(args, "accountId"); v != "" {
		p.AccountID = &v
	}
	dir, err := s.projectDir(folderRel)
	if err != nil {
		return "", nil, err
	}
	for _, sub := range []string{"versions", "media", "exports"} {
		_ = os.MkdirAll(filepath.Join(dir, sub), 0o755)
	}
	meta := map[string]any{
		"id": p.ID, "title": p.Title, "stage": "idea", "goal": p.Goal,
		"accountId": p.AccountID, "folderRelPath": folderRel,
		"sourceRefId": nil, "sourceAngleId": nil,
		"createdAt": store.NowISO(), "updatedAt": store.NowISO(),
	}
	metaJSON, _ := json.MarshalIndent(meta, "", "  ")
	_ = os.WriteFile(filepath.Join(dir, "project.json"), append(metaJSON, '\n'), 0o644)
	_ = os.WriteFile(filepath.Join(dir, "script.md"), nil, 0o644)
	nowISO := store.NowISO()
	var accountIDPtr any
	if p.AccountID != nil {
		accountIDPtr = *p.AccountID
	}
	if _, err := s.Store.DB.Exec(
		`INSERT INTO projects (id, account_id, title, stage, goal, folder_rel_path, source_ref_id, source_angle_id, tags_json, script_updated_at, platform, origin_mode, copy_step, created_at, updated_at)
		 VALUES (?, ?, ?, 'idea', ?, ?, NULL, NULL, '[]', NULL, 'douyin', 'manual', 'input', ?, ?)`,
		p.ID, accountIDPtr, title, p.Goal, folderRel, nowISO, nowISO); err != nil {
		return "", nil, err
	}
	return jsonTextOut(map[string]any{"id": p.ID, "title": title, "folderRelPath": folderRel}), nil, nil
}

func buildFolderName(id, title string, at time.Time) string {
	short := strings.ReplaceAll(id, "-", "")
	if len(short) > 8 {
		short = short[:8]
	}
	return fmt.Sprintf("%04d%02d%02d_%s_%s", at.Year(), int(at.Month()), at.Day(), short, sanitizeSegmentAI(title, "project"))
}

func (s *Service) toolSaveScriptVersion(ctx context.Context, args map[string]any) (string, *ApplyAction, error) {
	projectID := argStr(args, "projectId")
	content := argStr(args, "content")
	label := argStr(args, "label")
	if label == "" {
		label = "副驾保存"
	}
	version, err := s.SaveVersionOnly(projectID, content, "ai", label)
	if err != nil {
		return "", nil, err
	}
	action := &ApplyAction{
		Kind: "apply_script", ProjectID: projectID,
		VersionRelPath: version["relPath"].(string), Label: label,
		CharCount: version["charCount"].(int),
	}
	return jsonTextOut(version), action, nil
}

func (s *Service) toolListAccounts(ctx context.Context, args map[string]any) (string, *ApplyAction, error) {
	rows, err := s.Store.DB.Query(`SELECT id, name, mode FROM accounts ORDER BY created_at`)
	if err != nil {
		return "", nil, err
	}
	defer rows.Close()
	items := []map[string]any{}
	for rows.Next() {
		var id, name, mode string
		if rows.Scan(&id, &name, &mode) == nil {
			items = append(items, map[string]any{"id": id, "name": name, "mode": mode})
		}
	}
	return jsonTextOut(items), nil, nil
}

func (s *Service) toolSearchReferences(ctx context.Context, args map[string]any) (string, *ApplyAction, error) {
	keyword := strings.ToLower(argStr(args, "keyword"))
	limit := 20
	if v, ok := args["limit"].(float64); ok && v > 0 {
		limit = int(v)
	}
	rows, err := s.Store.DB.Query(
		`SELECT id, title, COALESCE(url,''), likes, views FROM references_items ORDER BY created_at DESC LIMIT 500`)
	if err != nil {
		return "", nil, err
	}
	defer rows.Close()
	items := []map[string]any{}
	for rows.Next() {
		var id, title, url string
		var likes, views sql.NullInt64
		if rows.Scan(&id, &title, &url, &likes, &views) != nil {
			continue
		}
		if keyword != "" && !strings.Contains(strings.ToLower(title), keyword) {
			continue
		}
		items = append(items, map[string]any{"id": id, "title": title, "url": url, "likes": nullIntVal(likes), "views": nullIntVal(views)})
		if len(items) >= limit {
			break
		}
	}
	return jsonTextOut(items), nil, nil
}

func nullIntVal(v sql.NullInt64) any {
	if !v.Valid {
		return nil
	}
	return v.Int64
}

func (s *Service) toolImportReferenceText(ctx context.Context, args map[string]any) (string, *ApplyAction, error) {
	text := strings.TrimSpace(argStr(args, "text"))
	if text == "" {
		return "", nil, fmt.Errorf("参考正文不能为空")
	}
	title := argStr(args, "title")
	if title == "" {
		title = strings.SplitN(text, "\n", 2)[0]
	}
	title = truncateRunes(title, 160)
	id := newUUID()
	now := store.NowISO()
	var urlPtr any
	if u := argStr(args, "url"); u != "" {
		urlPtr = u
	}
	if _, err := s.Store.DB.Exec(
		`INSERT INTO references_items (id, account_id, source, source_item_id, url, title, author, published_at, observed_at, views, likes, comments, shares, fans, content_text, is_starred, deconstruct_json, created_at, updated_at, platform, category, cover_url, duration_sec, collects, status, comment_analysis_json, deep_breakdown_json)
		 VALUES (?, NULL, 'manual', NULL, ?, ?, '', NULL, ?, NULL, NULL, NULL, NULL, NULL, ?, 0, NULL, ?, ?, 'web', '待分类', NULL, NULL, NULL, 'active', NULL, NULL)`,
		id, urlPtr, title, now, text, now, now); err != nil {
		return "", nil, err
	}
	return jsonTextOut(map[string]any{"id": id, "title": title}), nil, nil
}

func (s *Service) toolDeconstructReference(ctx context.Context, args map[string]any) (string, *ApplyAction, error) {
	result, err := s.RunDeconstruct(ctx, argStr(args, "referenceId"))
	if err != nil {
		return "", nil, err
	}
	return jsonTextOut(result), nil, nil
}

func (s *Service) toolGenerateVariants(ctx context.Context, args map[string]any) (string, *ApplyAction, error) {
	projectID := argStr(args, "projectId")
	versions, err := s.GenerateVariants(ctx, projectID, "", nil)
	if err != nil {
		return "", nil, err
	}
	var action *ApplyAction
	if len(versions) > 0 {
		first := versions[0]
		action = &ApplyAction{
			Kind: "apply_script", ProjectID: projectID,
			VersionRelPath: first["relPath"].(string), Label: first["label"].(string),
			CharCount: first["charCount"].(int),
		}
	}
	return jsonTextOut(map[string]any{"versions": versions}), action, nil
}

func (s *Service) toolDeaiRewrite(ctx context.Context, args map[string]any) (string, *ApplyAction, error) {
	var contentPtr *string
	if v, ok := args["content"].(string); ok && v != "" {
		contentPtr = &v
	}
	result, err := s.DeaiRewrite(ctx, argStr(args, "projectId"), contentPtr)
	if err != nil {
		return "", nil, err
	}
	var action *ApplyAction
	if version, ok := result["version"].(map[string]any); ok {
		action = &ApplyAction{
			Kind: "apply_script", ProjectID: argStr(args, "projectId"),
			VersionRelPath: version["relPath"].(string), Label: version["label"].(string),
			CharCount: version["charCount"].(int),
		}
	}
	return jsonTextOut(result), action, nil
}

func (s *Service) toolGeneratePrepDocs(ctx context.Context, args map[string]any) (string, *ApplyAction, error) {
	result, err := s.GeneratePrepDocs(ctx, argStr(args, "projectId"))
	if err != nil {
		return "", nil, err
	}
	return jsonTextOut(result), nil, nil
}

func (s *Service) toolResolveShareLink(ctx context.Context, args map[string]any) (string, *ApplyAction, error) {
	result, err := s.ResolveShare(ctx, argStr(args, "url"), false)
	if err != nil {
		return "", nil, err
	}
	return jsonTextOut(result), nil, nil
}

func (s *Service) toolGetDeepBreakdown(ctx context.Context, args map[string]any) (string, *ApplyAction, error) {
	result, err := s.DeepBreakdown(ctx, argStr(args, "referenceId"))
	if err != nil {
		return "", nil, err
	}
	return jsonTextOut(result), nil, nil
}

var complianceTerms = []string{
	"根治", "特效", "百分百", "100%", "第一名", "唯一", "永久", "立竿见影", "包治",
	"无效退款", "稳赚", "躺赚", "暴富", "最强", "顶级", "官方推荐",
}

func (s *Service) toolScanCompliance(ctx context.Context, args map[string]any) (string, *ApplyAction, error) {
	text := argStr(args, "content")
	if text == "" {
		var err error
		text, _, err = s.readScript(argStr(args, "projectId"))
		if err != nil {
			return "", nil, err
		}
	}
	hits := []map[string]any{}
	for _, term := range complianceTerms {
		start := 0
		for {
			idx := strings.Index(text[start:], term)
			if idx < 0 {
				break
			}
			pos := start + idx
			prefix := text[:pos]
			runeIndex := len([]rune(prefix))
			hits = append(hits, map[string]any{
				"dimension": "绝对化/风险用语", "issue": fmt.Sprintf("命中风险词「%s」（位置约第 %d 字）", term, runeIndex),
				"suggestion":  "改为可验证的平实表述，避免绝对化承诺",
				"matchedText": term, "index": runeIndex,
			})
			start = pos + len(term)
		}
	}
	return jsonTextOut(map[string]any{"hits": hits, "risk": complianceRisk(len(hits))}), nil, nil
}

func complianceRisk(n int) string {
	switch {
	case n == 0:
		return "clean"
	case n <= 2:
		return "low"
	case n <= 5:
		return "medium"
	default:
		return "high"
	}
}

func (s *Service) toolScoreViral(ctx context.Context, args map[string]any) (string, *ApplyAction, error) {
	text := argStr(args, "content")
	if text == "" {
		var err error
		text, _, err = s.readScript(argStr(args, "projectId"))
		if err != nil {
			return "", nil, err
		}
	}
	if strings.TrimSpace(text) == "" {
		return "", nil, fmt.Errorf("稿件为空，无法评分")
	}
	obj, _, err := s.CompleteJSON(ctx, "utility",
		"你是短视频爆款评审。只输出 JSON：{\"totalScore\":总分0-100,\"gradeLabel\":\"待打磨|可发布|潜力爆款|高爆款潜质\",\"estimatedSec\":预估时长秒,\"dimensions\":{\"hookPower\":{\"score\":0-100,\"comment\":\"\"},\"infoDensity\":{\"score\":0,\"comment\":\"\"},\"emotionArc\":{\"score\":0,\"comment\":\"\"},\"oralFluency\":{\"score\":0,\"comment\":\"\"},\"conversionCta\":{\"score\":0,\"comment\":\"\"}},\"actionableFixes\":[{\"dimension\":\"\",\"issue\":\"\",\"suggestion\":\"\"}]}。只基于给定稿子打分。",
		"稿子：\n"+truncateRunes(text, 6000), 2500)
	if err != nil {
		return "", nil, err
	}
	if _, ok := obj["totalScore"]; !ok {
		return "", nil, fmt.Errorf("评分结果缺少总分，请重试")
	}
	return jsonTextOut(obj), nil, nil
}

func (s *Service) toolCreateCardDeck(ctx context.Context, args map[string]any) (string, *ApplyAction, error) {
	projectID := argStr(args, "projectId")
	themeID := argStr(args, "themeId")
	if themeID == "" {
		themeID = "editorial_paper"
	}
	count := 4
	if v, ok := args["count"].(float64); ok {
		switch int(v) {
		case 4, 6, 8:
			count = int(v)
		}
	}
	project, script, err := s.readScriptInfo(projectID)
	if err != nil {
		return "", nil, err
	}
	if strings.TrimSpace(script) == "" {
		return "", nil, fmt.Errorf("当前主稿为空，无法拆卡")
	}
	slides, err := s.GenerateSlidesForText(ctx, script, count)
	if err != nil {
		return "", nil, err
	}
	now := store.NowISO()
	deckID := newUUID()
	slidesJSON, _ := json.Marshal(map[string]any{"slides": slides})
	title := project.Title
	if _, err := s.Store.DB.Exec(
		`INSERT INTO card_decks (id, project_id, account_id, title, deck_type, theme_id, publish_status, cards_json, export_dir_rel_path, created_at, updated_at)
		 VALUES (?, ?, NULL, ?, 'cards', ?, 'draft', ?, NULL, ?, ?)`,
		deckID, projectID, title, themeID, string(slidesJSON), now, now); err != nil {
		return "", nil, err
	}
	return jsonTextOut(map[string]any{"id": deckID, "title": title, "themeId": themeID, "slides": slides}), nil, nil
}

func (s *Service) toolTranscribeMedia(ctx context.Context, args map[string]any) (string, *ApplyAction, error) {
	if s.Host.Transcribe == nil {
		return "", nil, fmt.Errorf("转写服务未接入")
	}
	result, err := s.Host.Transcribe(ctx, argStr(args, "assetId"))
	if err != nil {
		return "", nil, err
	}
	return jsonTextOut(result), nil, nil
}

func (s *Service) toolGenerateCover(ctx context.Context, args map[string]any) (string, *ApplyAction, error) {
	kind := argStr(args, "kind")
	if kind == "" {
		kind = "cover"
	}
	aspect := argStr(args, "aspectRatio")
	if aspect == "" {
		aspect = "3:4"
	}
	asset, prompt, err := s.GenerateCover(ctx, argStr(args, "projectId"), argStr(args, "prompt"), aspect, kind)
	if err != nil {
		return "", nil, err
	}
	return jsonTextOut(map[string]any{"asset": asset, "prompt": prompt}), nil, nil
}

func (s *Service) toolExportJianying(ctx context.Context, args map[string]any) (string, *ApplyAction, error) {
	if s.Host.ExportJianying == nil {
		return "", nil, fmt.Errorf("剪映导出未接入")
	}
	result, err := s.Host.ExportJianying(ctx, argStr(args, "projectId"), false)
	if err != nil {
		return "", nil, err
	}
	return jsonTextOut(result), nil, nil
}

func (s *Service) toolFormatWechat(ctx context.Context, args map[string]any) (string, *ApplyAction, error) {
	if s.Host.RenderWechat == nil {
		return "", nil, fmt.Errorf("公众号渲染未接入")
	}
	result, err := s.Host.RenderWechat(ctx, argStr(args, "projectId"), argStr(args, "themeId"))
	if err != nil {
		return "", nil, err
	}
	return jsonTextOut(result), nil, nil
}

func (s *Service) toolCreateExportPack(ctx context.Context, args map[string]any) (string, *ApplyAction, error) {
	if s.Host.ExportPlatform == nil {
		return "", nil, fmt.Errorf("平台导出包未接入")
	}
	result, err := s.Host.ExportPlatform(ctx, argStr(args, "projectId"), argStr(args, "platform"))
	if err != nil {
		return "", nil, err
	}
	return jsonTextOut(result), nil, nil
}

func (s *Service) toolAnalyzeReview(ctx context.Context, args map[string]any) (string, *ApplyAction, error) {
	result, err := s.AnalyzePublishReview(ctx, argStr(args, "recordId"))
	if err != nil {
		return "", nil, err
	}
	return jsonTextOut(result), nil, nil
}

// ComplianceHit is one lexicon hit in scanned copy, shaped for the
// frontend compliance workflow (ids are stable within a single scan).
type ComplianceHit struct {
	ID              string `json:"id"`
	Start           int    `json:"start"`
	End             int    `json:"end"`
	MatchedText     string `json:"matchedText"`
	Category        string `json:"category"`
	Severity        string `json:"severity"`
	Reason          string `json:"reason"`
	SafeReplacement string `json:"safeReplacement"`
	Source          string `json:"source"`
}

var complianceSafeReplacements = map[string]string{
	"根治": "改善", "特效": "见效", "百分百": "很大程度", "100%": "几乎全部",
	"第一名": "排名靠前", "唯一": "少有", "永久": "长期", "立竿见影": "较快见效",
	"包治": "针对性改善", "无效退款": "不承诺退款结果", "稳赚": "有机会获益",
	"躺赚": "省力获益", "暴富": "快速增收", "最强": "很强", "顶级": "优质",
	"官方推荐": "受到推荐",
}

var complianceHighSeverity = map[string]bool{
	"根治": true, "包治": true, "百分百": true, "100%": true, "无效退款": true,
}

// ScanComplianceHits scans text for absolute/risky marketing claims.
// Start/End are rune indices; hits are sorted by start with sequential ids.
func ScanComplianceHits(text string) []ComplianceHit {
	runes := []rune(text)
	type rawHit struct {
		start, end int
		term       string
	}
	raw := []rawHit{}
	for _, term := range complianceTerms {
		termRunes := []rune(term)
		for i := 0; i+len(termRunes) <= len(runes); i++ {
			match := true
			for j := range termRunes {
				if runes[i+j] != termRunes[j] {
					match = false
					break
				}
			}
			if match {
				raw = append(raw, rawHit{start: i, end: i + len(termRunes), term: term})
				i += len(termRunes) - 1
			}
		}
	}
	sort.Slice(raw, func(i, j int) bool { return raw[i].start < raw[j].start })
	hits := []ComplianceHit{}
	for idx, h := range raw {
		severity := "medium"
		if complianceHighSeverity[h.term] {
			severity = "high"
		}
		hits = append(hits, ComplianceHit{
			ID: fmt.Sprintf("c%d", idx), Start: h.start, End: h.end,
			MatchedText: h.term, Category: "绝对化/风险用语", Severity: severity,
			Reason:          fmt.Sprintf("命中风险词「%s」，改为可验证的平实表述", h.term),
			SafeReplacement: complianceSafeReplacements[h.term],
			Source:          "local",
		})
	}
	return hits
}
