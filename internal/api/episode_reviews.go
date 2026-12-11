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

	"mediadesk-go/internal/analytics"
	"mediadesk-go/internal/store"
)

// ---------- episode reviews (upstream maitian/review.ts 的 Go 移植，数据源映射到 Go v5 表) ----------

type ReviewSnapshotRow struct {
	Platform       string  `json:"platform"`
	PlatformItemID string  `json:"platformItemId"`
	Title          string  `json:"title"`
	PublishedAt    *string `json:"publishedAt"`
	Views          *int64  `json:"views"`
	Likes          *int64  `json:"likes"`
	Collects       *int64  `json:"collects"`
	Comments       *int64  `json:"comments"`
	Shares         *int64  `json:"shares"`
}

type loadedReviewRow struct {
	ReviewSnapshotRow
	Days      int
	CreatedAt time.Time
}

type PlatformReviewSlice struct {
	Platform       string   `json:"platform"`
	Label          string   `json:"label"`
	Views          int64    `json:"views"`
	SharePct       float64  `json:"sharePct"`
	EngagementRate *float64 `json:"engagementRate"`
	DeltaPct       *float64 `json:"deltaPct"`
}

type EpisodeReviewSummary struct {
	MilestoneDay       int                   `json:"milestoneDay"`
	GeneratedAt        string                `json:"generatedAt"`
	WorkCount          int                   `json:"workCount"`
	TotalViews         int64                 `json:"totalViews"`
	Platforms          []PlatformReviewSlice `json:"platforms"`
	TopWorks           []map[string]any      `json:"topWorks"`
	PreviousTotalViews int64                 `json:"previousTotalViews"`
	DeltaPct           *float64              `json:"deltaPct"`
	Diagnosis          *ReviewDiagnosis      `json:"diagnosis,omitempty"`
}

// ReviewDiagnosis is distilled from the short-video-ads-master playbook:
// lifecycle stage (learning/growth/decay) + creative bottlenecks + advice.
type ReviewDiagnosis struct {
	Stage       string   `json:"stage"`
	StageLabel  string   `json:"stageLabel"`
	Bottlenecks []string `json:"bottlenecks"`
	Advice      []string `json:"advice"`
	DecayRatio  *float64 `json:"decayRatio,omitempty"`
}

var reviewPlatformLabels = map[string]string{
	"douyin": "抖音", "xiaohongshu": "小红书", "bilibili": "B站", "channels": "视频号",
	"wechat": "公众号", "youtube": "YouTube", "x": "X",
}

func reviewSum(v *int64) int64 {
	if v == nil {
		return 0
	}
	return *v
}

// buildReviewSummary 同龄复盘纯算法：按平台汇总播放占比、互动率，并与上一期同天数据比较涨跌幅。
func buildReviewSummary(current, previous []ReviewSnapshotRow, milestoneDay int, generatedAt time.Time) EpisodeReviewSummary {
	var totalViews int64
	for _, row := range current {
		totalViews += reviewSum(row.Views)
	}
	platformSet := map[string]bool{}
	for _, row := range current {
		platformSet[row.Platform] = true
	}
	slices := []PlatformReviewSlice{}
	for platform := range platformSet {
		var views, likes, comments, shares, previousViews int64
		for _, row := range current {
			if row.Platform == platform {
				views += reviewSum(row.Views)
				likes += reviewSum(row.Likes)
				comments += reviewSum(row.Comments)
				shares += reviewSum(row.Shares)
			}
		}
		for _, row := range previous {
			if row.Platform == platform {
				previousViews += reviewSum(row.Views)
			}
		}
		sharePct := 0.0
		if totalViews > 0 {
			sharePct = round1(float64(views) / float64(totalViews) * 100)
		}
		var engagementRate *float64
		if views > 0 {
			v := round2(float64(likes+comments+shares) / float64(views) * 100)
			engagementRate = &v
		}
		var deltaPct *float64
		if previousViews > 0 {
			v := round1(float64(views-previousViews) / float64(previousViews) * 100)
			deltaPct = &v
		}
		label := reviewPlatformLabels[platform]
		if label == "" {
			label = platform
		}
		slices = append(slices, PlatformReviewSlice{
			Platform: platform, Label: label, Views: views, SharePct: sharePct,
			EngagementRate: engagementRate, DeltaPct: deltaPct,
		})
	}
	sort.SliceStable(slices, func(i, j int) bool { return slices[i].Views > slices[j].Views })
	var previousTotalViews int64
	for _, row := range previous {
		previousTotalViews += reviewSum(row.Views)
	}
	sorted := append([]ReviewSnapshotRow{}, current...)
	sort.SliceStable(sorted, func(i, j int) bool { return reviewSum(sorted[i].Views) > reviewSum(sorted[j].Views) })
	topWorks := []map[string]any{}
	for _, row := range sorted {
		if row.Views == nil {
			continue
		}
		topWorks = append(topWorks, map[string]any{"platform": row.Platform, "title": row.Title, "views": row.Views})
		if len(topWorks) >= 5 {
			break
		}
	}
	worksSet := map[string]bool{}
	for _, row := range current {
		worksSet[row.Platform+":"+row.PlatformItemID] = true
	}
	var deltaPct *float64
	if previousTotalViews > 0 {
		v := round1(float64(totalViews-previousTotalViews) / float64(previousTotalViews) * 100)
		deltaPct = &v
	}
	return EpisodeReviewSummary{
		MilestoneDay: milestoneDay, GeneratedAt: generatedAt.UTC().Format("2006-01-02T15:04:05.000Z"),
		WorkCount: len(worksSet), TotalViews: totalViews, Platforms: slices,
		TopWorks: topWorks, PreviousTotalViews: previousTotalViews, DeltaPct: deltaPct,
	}
}

func parseReviewDate(value string) (time.Time, bool) {
	for _, layout := range []string{time.RFC3339, "2006-01-02T15:04:05.000Z", "2006-01-02"} {
		if t, err := time.Parse(layout, value); err == nil {
			return t, true
		}
	}
	return time.Time{}, false
}

func (s *Server) loadReviewSnapshots() ([]loadedReviewRow, error) {
	rows, err := s.Store.DB.Query(
		`SELECT c.platform, s.platform_item_id, w.title, w.published_at, s.stat_date,
		 s.views, s.likes, s.collects, s.comments, s.shares, s.collected_at
		 FROM work_metric_snapshots s
		 JOIN channel_works w ON w.channel_account_id = s.channel_account_id AND w.platform_item_id = s.platform_item_id
		 JOIN channel_accounts c ON c.id = s.channel_account_id
		 ORDER BY s.collected_at ASC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []loadedReviewRow{}
	for rows.Next() {
		var platform, itemID, title, statDate, collectedAt string
		var published sql.NullString
		var views, likes, collects, comments, shares sql.NullInt64
		if err := rows.Scan(&platform, &itemID, &title, &published, &statDate,
			&views, &likes, &collects, &comments, &shares, &collectedAt); err != nil {
			return nil, err
		}
		row := loadedReviewRow{Days: -1}
		row.Platform = platform
		row.PlatformItemID = itemID
		row.Title = title
		row.PublishedAt = scanNullableString(published)
		row.Views = nullIntPtrVal(views)
		row.Likes = nullIntPtrVal(likes)
		row.Collects = nullIntPtrVal(collects)
		row.Comments = nullIntPtrVal(comments)
		row.Shares = nullIntPtrVal(shares)
		if t, ok := parseReviewDate(collectedAt); ok {
			row.CreatedAt = t
		}
		if published.Valid {
			if pubTime, ok := parseReviewDate(published.String); ok {
				if statTime, ok := parseReviewDate(statDate); ok {
					days := int(statTime.Sub(pubTime).Hours() / 24)
					if days < 0 {
						days = 0
					}
					row.Days = days
				}
			}
		}
		out = append(out, row)
	}
	return out, rows.Err()
}

func nullIntPtrVal(v sql.NullInt64) *int64 {
	if !v.Valid {
		return nil
	}
	n := v.Int64
	return &n
}

func reviewCurrentRows(all []loadedReviewRow, milestoneDay int, now time.Time) []ReviewSnapshotRow {
	out := []ReviewSnapshotRow{}
	if milestoneDay != 0 {
		cutoff := now.Add(-7 * 24 * time.Hour)
		for _, row := range all {
			if row.Days == milestoneDay && !row.CreatedAt.Before(cutoff) {
				out = append(out, row.ReviewSnapshotRow)
			}
		}
		return out
	}
	cutoff := now.Add(-7 * 24 * time.Hour)
	latest := map[string]loadedReviewRow{}
	order := []string{}
	for _, row := range all {
		if row.PublishedAt == nil {
			continue
		}
		published, ok := parseReviewDate(*row.PublishedAt)
		if !ok || published.Before(cutoff) {
			continue
		}
		key := row.Platform + ":" + row.PlatformItemID
		if existing, ok := latest[key]; !ok || row.Days > existing.Days {
			if !ok {
				order = append(order, key)
			}
			latest[key] = row
		}
	}
	for _, key := range order {
		out = append(out, latest[key].ReviewSnapshotRow)
	}
	return out
}

func reviewPreviousRows(all []loadedReviewRow, current []ReviewSnapshotRow, milestoneDay int) []ReviewSnapshotRow {
	platformSet := map[string]bool{}
	for _, row := range current {
		platformSet[row.Platform] = true
	}
	previous := []ReviewSnapshotRow{}
	for platform := range platformSet {
		var earliest *time.Time
		currentIDs := map[string]bool{}
		for _, row := range current {
			if row.Platform != platform {
				continue
			}
			currentIDs[row.PlatformItemID] = true
			if row.PublishedAt != nil {
				if t, ok := parseReviewDate(*row.PublishedAt); ok {
					if earliest == nil || t.Before(*earliest) {
						tt := t
						earliest = &tt
					}
				}
			}
		}
		if earliest == nil {
			continue
		}
		candidates := []loadedReviewRow{}
		for _, row := range all {
			if row.Platform != platform || currentIDs[row.PlatformItemID] {
				continue
			}
			if milestoneDay != 0 && row.Days != milestoneDay {
				continue
			}
			if row.PublishedAt == nil {
				continue
			}
			published, ok := parseReviewDate(*row.PublishedAt)
			if !ok || !published.Before(*earliest) {
				continue
			}
			candidates = append(candidates, row)
		}
		sort.SliceStable(candidates, func(i, j int) bool {
			ti, _ := parseReviewDate(*candidates[i].PublishedAt)
			tj, _ := parseReviewDate(*candidates[j].PublishedAt)
			return tj.Before(ti)
		})
		if len(candidates) > 0 {
			previous = append(previous, candidates[0].ReviewSnapshotRow)
		}
	}
	return previous
}

// suggestRootCause derives a first-pass root-cause hypothesis from the
// deterministic summary (thresholds per docs/NEW-MEDIA-SOP.md review rules).
// EngagementRate is a percent value (e.g. 2.5 means 2.5%).
func suggestRootCause(summary EpisodeReviewSummary) string {
	if summary.Diagnosis != nil {
		switch summary.Diagnosis.Stage {
		case "decay":
			return "素材衰减（增速回落）：批量上新变体轮换，不要硬撑单条"
		case "learning":
			return "尚在学习期：先不动标题/封面/正文，只维护评论，下个节点再归因"
		}
	}
	if summary.DeltaPct != nil && *summary.DeltaPct <= -30 {
		return "同比明显下滑：优先排查封面标题与发布时间窗口"
	}
	for _, slice := range summary.Platforms {
		if slice.EngagementRate != nil && *slice.EngagementRate < 2.0 {
			return "互动率偏低（<2%）：优先排查开头钩子与结尾互动引导"
		}
	}
	if summary.TotalViews > 0 && len(summary.TopWorks) > 0 {
		if topViews, ok := summary.TopWorks[0]["views"].(*int64); ok && topViews != nil {
			if float64(*topViews)/float64(summary.TotalViews) > 0.6 {
				return "单点爆款依赖：头部作品占比过高，需要把有效选题系列化"
			}
		}
	}
	if summary.DeltaPct != nil && *summary.DeltaPct >= 0 {
		return "增长健康：保持节奏，复盘有效动作并沉淀为模板"
	}
	return "数据平稳：下个周期按封面/钩子/时机拆单篇根因"
}

func (s *Server) handleEpisodeReviewGenerate(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	milestoneDay := 0
	if v, ok := obj["milestoneDay"].(float64); ok {
		milestoneDay = int(v)
	} else if len(args) > 0 {
		var n int
		_ = json.Unmarshal(args[0], &n)
		milestoneDay = n
	}
	if milestoneDay != 0 && milestoneDay != 1 && milestoneDay != 3 && milestoneDay != 7 {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "复盘节点仅支持 1 / 3 / 7 天或 0（周报）。")
		return
	}
	projectID := strField(obj, "projectId")
	result, errCode, errMsg := s.generateEpisodeReviewInternal(milestoneDay, projectID, obj["notify"] == true)
	if errCode != "" {
		s.writeErr(w, errCode, errMsg)
		return
	}
	writeOK(w, result)
}

func (s *Server) generateEpisodeReviewInternal(milestoneDay int, projectID string, notify bool) (map[string]any, string, string) {
	all, err := s.loadReviewSnapshots()
	if err != nil {
		return nil, "ERR_DB", err.Error()
	}
	now := time.Now()
	current := reviewCurrentRows(all, milestoneDay, now)
	if len(current) == 0 {
		msg := fmt.Sprintf("还没有发布后第 %d 天的作品快照；请保持每日采集。", milestoneDay)
		if milestoneDay == 0 {
			msg = "近 7 天没有已发布作品的快照，无法生成周报。"
		}
		return nil, "ERR_NOT_FOUND", msg
	}
	previous := reviewPreviousRows(all, current, milestoneDay)
	summary := buildReviewSummary(current, previous, milestoneDay, now)
	summary.Diagnosis = diagnoseReview(current, all, milestoneDay, summary)

	var aiInsight map[string]any
	var aiError *string
	if s.AI != nil {
		summaryJSON, _ := json.MarshalIndent(summary, "", "  ")
		obj2, _, aerr := s.AI.CompleteJSON(context.Background(), "chat",
			"你是 MediaDesk 的编导复盘教练。根据真实同龄复盘数据给出结论、洞察与下一步动作。\n只使用给定数据，不编造播放量、粉丝或平台规则。\n输出严格 JSON：{\"conclusion\":\"\",\"insights\":[\"\"],\"actions\":[\"\"]}；insights 3-5 条，actions 2-5 条。",
			"复盘数据：\n"+string(summaryJSON), 2500)
		if aerr != nil {
			msg := aerr.Error()
			aiError = &msg
		} else {
			insights := anySlice(obj2["insights"])
			actions := anySlice(obj2["actions"])
			conclusion := textOf(obj2["conclusion"])
			valid := len([]rune(conclusion)) >= 10 && len(insights) >= 3 && len(insights) <= 5 && len(actions) >= 2 && len(actions) <= 5
			if valid {
				aiInsight = obj2
			} else {
				msg := "AI 返回的复盘洞察结构不完整，已保留确定性复盘。"
				aiError = &msg
			}
		}
	}
	notified := false
	if notify {
		var cfg map[string]any
		webhook := ""
		if ok, _ := s.Store.GetSetting("feishu.config", &cfg); ok && cfg != nil {
			if v, ok := cfg["webhook"].(string); ok {
				webhook = v
			}
		}
		if webhook != "" {
			dayLabel := fmt.Sprintf("%d", milestoneDay)
			if milestoneDay == 0 {
				dayLabel = "7"
			}
			deltaText := "暂无上一期数据"
			if summary.DeltaPct != nil {
				sign := "+"
				if *summary.DeltaPct < 0 {
					sign = ""
				}
				if *summary.DeltaPct == 0 {
					sign = ""
				}
				deltaText = fmt.Sprintf("%s%v%%", sign, *summary.DeltaPct)
			}
			lines := []string{
				fmt.Sprintf("第 %s 天复盘 · 总播放 %d", dayLabel, summary.TotalViews),
				"",
				fmt.Sprintf("作品数：%d", summary.WorkCount),
				fmt.Sprintf("总播放：%d", summary.TotalViews),
				"同龄对比：" + deltaText,
			}
			for _, slice := range summary.Platforms {
				lines = append(lines, fmt.Sprintf("- %s：%d 播放（%v%%）", slice.Label, slice.Views, slice.SharePct))
			}
			sent, _ := analytics.NotifyFeishu(strings.Join(lines, "\n"), webhook)
			notified = sent
		}
	}
	id := newUUID()
	nowISO := store.NowISO()
	var projectArg, insightArg any
	if projectID != "" {
		projectArg = projectID
	}
	if aiInsight != nil {
		data, _ := json.Marshal(aiInsight)
		insightArg = string(data)
	}
	summaryJSON, _ := json.Marshal(summary)
	notifiedInt := 0
	if notified {
		notifiedInt = 1
	}
	rootCause := suggestRootCause(summary)
	if _, err := s.Store.DB.Exec(
		`INSERT INTO episode_reviews (id, project_id, milestone_day, summary_json, ai_insight_json, notified_feishu, created_at, root_cause, next_action)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?, '')`,
		id, projectArg, milestoneDay, string(summaryJSON), insightArg, notifiedInt, nowISO, rootCause); err != nil {
		return nil, "ERR_DB", err.Error()
	}
	return map[string]any{
		"id": id, "projectId": projectArg, "milestoneDay": milestoneDay,
		"summary": summary, "aiInsight": aiInsight, "aiError": aiError,
		"notifiedFeishu": notified, "createdAt": nowISO,
		"rootCause": rootCause, "nextAction": "", "closedAt": nil,
	}, "", ""
}

func (s *Server) handleEpisodeReviewList(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	projectID := strField(obj, "projectId")
	query := `SELECT id, project_id, milestone_day, summary_json, ai_insight_json, notified_feishu, created_at, root_cause, next_action, closed_at
		FROM episode_reviews`
	params := []any{}
	if projectID != "" {
		query += " WHERE project_id = ?"
		params = append(params, projectID)
	}
	query += " ORDER BY created_at DESC"
	rows, err := s.Store.DB.Query(query, params...)
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	defer rows.Close()
	out := []map[string]any{}
	for rows.Next() {
		var id, summaryRaw, createdAt, rootCause, nextAction string
		var projID, insightRaw, closedRaw sql.NullString
		var milestoneDay, notifiedInt int
		if rows.Scan(&id, &projID, &milestoneDay, &summaryRaw, &insightRaw, &notifiedInt, &createdAt, &rootCause, &nextAction, &closedRaw) != nil {
			continue
		}
		var summary any
		_ = json.Unmarshal([]byte(summaryRaw), &summary)
		var insight any
		if insightRaw.Valid {
			_ = json.Unmarshal([]byte(insightRaw.String), &insight)
		}
		out = append(out, map[string]any{
			"id": id, "projectId": scanNullableString(projID), "milestoneDay": milestoneDay,
			"summary": summary, "aiInsight": insight,
			"notifiedFeishu": notifiedInt != 0, "createdAt": createdAt,
			"rootCause": rootCause, "nextAction": nextAction, "closedAt": scanNullableString(closedRaw),
		})
	}
	writeOK(w, out)
}

func (s *Server) handleEpisodeReviewUpdate(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	id := strField(obj, "id")
	if id == "" {
		id = argString(args, 0)
		if len(args) > 1 {
			obj = argObject(args, 1)
		}
	}
	if id == "" {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "缺少复盘记录 id。")
		return
	}
	sets := []string{}
	params := []any{}
	if v, present := obj["rootCause"]; present {
		if s, ok := v.(string); ok {
			sets = append(sets, "root_cause = ?")
			params = append(params, strings.TrimSpace(s))
		}
	}
	if v, present := obj["nextAction"]; present {
		if s, ok := v.(string); ok {
			sets = append(sets, "next_action = ?")
			params = append(params, strings.TrimSpace(s))
		}
	}
	if v, present := obj["closed"]; present {
		if v == true {
			sets = append(sets, "closed_at = ?")
			params = append(params, store.NowISO())
		} else {
			sets = append(sets, "closed_at = NULL")
		}
	}
	if len(sets) == 0 {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "没有可更新的字段。")
		return
	}
	params = append(params, id)
	res, err := s.Store.DB.Exec(`UPDATE episode_reviews SET `+strings.Join(sets, ", ")+` WHERE id = ?`, params...)
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	if n, _ := res.RowsAffected(); n == 0 {
		s.writeErr(w, "ERR_NOT_FOUND", "复盘记录不存在。")
		return
	}
	writeOK(w, map[string]any{"updated": true})
}

// workVelocityDecay compares per-day view velocity in the first 3 days
// after publish vs later snapshots, aggregated across works. Ratio < 0.4
// means late velocity collapsed to under 40% of early velocity.
func workVelocityDecay(all []loadedReviewRow) (float64, bool) {
	byWork := map[string][]loadedReviewRow{}
	for _, row := range all {
		if row.Views == nil || row.Days < 0 {
			continue
		}
		key := row.Platform + ":" + row.PlatformItemID
		byWork[key] = append(byWork[key], row)
	}
	var earlyRate, lateRate float64
	earlyWorks, lateWorks := 0, 0
	for _, rows := range byWork {
		sort.Slice(rows, func(i, j int) bool { return rows[i].Days < rows[j].Days })
		var earlySum, lateSum, earlyDays, lateDays float64
		for i := 1; i < len(rows); i++ {
			dd := float64(rows[i].Days - rows[i-1].Days)
			if dd <= 0 {
				continue
			}
			dv := float64(*rows[i].Views - *rows[i-1].Views)
			if dv < 0 {
				dv = 0
			}
			if rows[i-1].Days < 3 {
				earlySum += dv
				earlyDays += dd
			} else {
				lateSum += dv
				lateDays += dd
			}
		}
		if earlyDays > 0 {
			earlyRate += earlySum / earlyDays
			earlyWorks++
		}
		if lateDays > 0 {
			lateRate += lateSum / lateDays
			lateWorks++
		}
	}
	if earlyWorks == 0 || lateWorks == 0 || earlyRate <= 0 {
		return 0, false
	}
	return (lateRate / float64(lateWorks)) / (earlyRate / float64(earlyWorks)), true
}

// diagnoseReview distills the short-video-ads-master playbook into a
// deterministic stage + bottleneck diagnosis for one review generation.
func diagnoseReview(current []ReviewSnapshotRow, all []loadedReviewRow, milestoneDay int, summary EpisodeReviewSummary) *ReviewDiagnosis {
	diag := &ReviewDiagnosis{Bottlenecks: []string{}, Advice: []string{}}
	ratio, hasDecay := workVelocityDecay(all)
	if hasDecay {
		v := ratio
		diag.DecayRatio = &v
	}
	switch milestoneDay {
	case 1:
		diag.Stage, diag.StageLabel = "learning", "学习期"
	case 3:
		diag.Stage, diag.StageLabel = "growth", "成长期"
	default:
		if hasDecay && ratio < 0.4 {
			diag.Stage, diag.StageLabel = "decay", "衰减期"
		} else {
			diag.Stage, diag.StageLabel = "growth", "成长期"
		}
	}
	if milestoneDay == 3 && hasDecay && ratio < 0.4 {
		diag.Stage, diag.StageLabel = "decay", "衰减期"
	}
	// Bottlenecks from deterministic thresholds (same口径 as suggestRootCause).
	if summary.DeltaPct != nil && *summary.DeltaPct <= -30 {
		diag.Bottlenecks = append(diag.Bottlenecks, "封面标题/发布时间")
	}
	for _, slice := range summary.Platforms {
		if slice.EngagementRate != nil && *slice.EngagementRate < 2.0 {
			diag.Bottlenecks = append(diag.Bottlenecks, "开头钩子/互动引导")
			break
		}
	}
	if summary.TotalViews > 0 && len(summary.TopWorks) > 0 {
		if topViews, ok := summary.TopWorks[0]["views"].(*int64); ok && topViews != nil {
			if float64(*topViews)/float64(summary.TotalViews) > 0.6 {
				diag.Bottlenecks = append(diag.Bottlenecks, "选题分布（单点依赖）")
			}
		}
	}
	// Advice from the playbook.
	switch diag.Stage {
	case "learning":
		diag.Advice = append(diag.Advice, "学习期铁律：前 50 个互动内不要改标题、封面、正文和发布时间，只回复评论让样本跑完")
	case "decay":
		diag.Advice = append(diag.Advice, "素材衰减（7-14 天增速回落）：用框架批量生成 3 版变体轮换，不要硬撑单条")
	default:
		diag.Advice = append(diag.Advice, "保持当前节奏，把有效动作（标题/钩子/时机）沉淀为模板复用")
	}
	for _, b := range diag.Bottlenecks {
		switch b {
		case "封面标题/发布时间":
			diag.Advice = append(diag.Advice, "先改封面标题再看数据：同一个选题换 2 个封面标题小样测试，别急着改正文")
		case "开头钩子/互动引导":
			diag.Advice = append(diag.Advice, "强化前 3 秒钩子（痛点/悬念前置），结尾加明确提问引导评论")
		case "选题分布（单点依赖）":
			diag.Advice = append(diag.Advice, "把头部选题拆成系列（换人群/换场景续拍），降低单点依赖")
		}
	}
	diag.Advice = append(diag.Advice, "AI 出初稿 + 人工注入真人感（70/30），不要 AI 全自动直发")
	return diag
}
