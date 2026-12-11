package ai

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"strings"

	"mediadesk-go/internal/store"
)

// SuggestTitles generates six title variants for a project's script.
func (s *Service) SuggestTitles(ctx context.Context, projectID string) (map[string]any, error) {
	project, script, err := s.readScriptInfo(projectID)
	if err != nil {
		return nil, err
	}
	if strings.TrimSpace(script) == "" {
		return nil, fmt.Errorf("当前主稿为空，无法生成标题")
	}
	obj, _, err := s.CompleteJSON(ctx, "utility",
		"你是短视频标题策划。只输出 JSON：{\"titles\":[\"标题1\",\"标题2\",\"标题3\",\"标题4\",\"标题5\",\"标题6\"],\"digest\":\"一句话摘要\"}，6 条标题风格各异、长度适中、不超过 30 字，不要编造与正文无关的承诺。",
		fmt.Sprintf("项目：%s\n主稿：\n%s", project.Title, truncateRunes(script, 4000)), 2000)
	if err != nil {
		return nil, err
	}
	titles := strSliceAny(obj, "titles")
	if len(titles) != 6 {
		return nil, fmt.Errorf("模型返回了 %d 条标题，预期 6 条，请重试", len(titles))
	}
	digest := strFieldAny(obj, "digest")
	return map[string]any{"titles": titles, "digest": digest}, nil
}

// AnalyzePublishReview produces a structured review for a publish record.
func (s *Service) AnalyzePublishReview(ctx context.Context, recordID string) (map[string]any, error) {
	var projectID, platform, publishedURL, metricsRaw, reviewNotes, projectTitle string
	var accountName sql.NullString
	err := s.Store.DB.QueryRow(
		`SELECT pr.project_id, pr.platform, COALESCE(pr.published_url,''), pr.metrics_json, pr.review_notes, p.title, acct.name
		 FROM publish_records pr
		 LEFT JOIN projects p ON p.id = pr.project_id
		 LEFT JOIN accounts acct ON acct.id = p.account_id
		 WHERE pr.id = ?`, recordID).
		Scan(&projectID, &platform, &publishedURL, &metricsRaw, &reviewNotes, &projectTitle, &accountName)
	if err != nil {
		return nil, fmt.Errorf("发布记录不存在")
	}
	script, _, _ := s.readScript(projectID)
	var historyLines []string
	hrows, _ := s.Store.DB.Query(
		`SELECT p.title, pr.metrics_json, pr.review_notes FROM publish_records pr
		 JOIN projects p ON p.id = pr.project_id
		 WHERE pr.platform = ? AND pr.id <> ? ORDER BY pr.updated_at DESC LIMIT 10`, platform, recordID)
	if hrows != nil {
		for hrows.Next() {
			var t, m, n string
			if hrows.Scan(&t, &m, &n) == nil {
				historyLines = append(historyLines, fmt.Sprintf("- %s：%s%s", t, m, suffixNotes(n)))
			}
		}
		hrows.Close()
	}
	userPrompt := strings.Join([]string{
		"项目：" + projectTitle,
		"账号：" + nullStr(accountName),
		"平台：" + platform,
		"当前数据：" + metricsRaw,
		"发布链接：" + firstNonEmpty(publishedURL, "未填写"),
		"脚本节选：\n" + truncateRunes(script, 3000),
		"同平台历史：\n" + firstNonEmpty(strings.Join(historyLines, "\n"), "暂无同平台历史记录。"),
	}, "\n")
	obj, _, err := s.CompleteJSON(ctx, "utility",
		"你是内容数据复盘教练。根据真实发布数据与脚本结构，给出可执行洞察与可沉淀规律。严格输出 JSON（不要 Markdown 代码围栏）：{\"summary\":\"一句话总评\",\"insights\":[\"洞察1\",\"洞察2\"],\"rules\":[\"2-3 条可复用到下一条内容的具体规律\"]}。只基于给定数据，不编造。中文回答。",
		userPrompt, 2000)
	if err != nil {
		return nil, err
	}
	summary := strings.TrimSpace(strFieldAny(obj, "summary"))
	if summary == "" {
		return nil, fmt.Errorf("复盘结果缺少总评，请重试")
	}
	insights := strSliceAny(obj, "insights")
	if len(insights) == 0 {
		return nil, fmt.Errorf("复盘结果缺少洞察，请重试")
	}
	rules := strSliceAny(obj, "rules")
	if len(rules) == 0 {
		return nil, fmt.Errorf("复盘结果缺少可复用规律，请重试")
	}
	return map[string]any{"summary": summary, "insights": insights, "rules": rules}, nil
}

func suffixNotes(notes string) string {
	notes = strings.TrimSpace(notes)
	if notes == "" {
		return ""
	}
	return "｜备注：" + truncateRunes(notes, 200)
}

func nullStr(v sql.NullString) string {
	if !v.Valid {
		return "未关联"
	}
	if v.String == "" {
		return "未关联"
	}
	return v.String
}

func firstNonEmpty(a, b string) string {
	if strings.TrimSpace(a) != "" {
		return a
	}
	return b
}

// DiagnoseChannel asks the model for a structured channel diagnosis and persists it.
func (s *Service) DiagnoseChannel(ctx context.Context, channelID string) (map[string]any, error) {
	var platform, handleName string
	var followers sql.NullInt64
	err := s.Store.DB.QueryRow(
		`SELECT platform, handle_name, followers FROM channel_accounts WHERE id = ?`, channelID).
		Scan(&platform, &handleName, &followers)
	if err != nil {
		return nil, fmt.Errorf("渠道账号不存在")
	}
	var worksCount int
	var totalViews, totalLikes sql.NullInt64
	_ = s.Store.DB.QueryRow(
		`SELECT COUNT(*), COALESCE(SUM(views),0), COALESCE(SUM(likes),0) FROM channel_works WHERE channel_account_id = ? AND active = 1`,
		channelID).Scan(&worksCount, &totalViews, &totalLikes)
	var snapCount int
	_ = s.Store.DB.QueryRow(
		`SELECT COUNT(*) FROM channel_daily_snapshots WHERE channel_account_id = ?`, channelID).Scan(&snapCount)
	followersText := "未知"
	if followers.Valid {
		followersText = fmt.Sprintf("%d", followers.Int64)
	}
	userPrompt := fmt.Sprintf("平台：%s\n账号：%s\n当前粉丝：%s\n已采集作品：%d 条（总播放 %d，总点赞 %d）\n快照天数：%d\n\n只输出 JSON：{\"summary\":\"一句话诊断\",\"strengths\":[\"优势\"],\"risks\":[\"风险\"],\"actions\":[\"下一步行动\"]}，每项至多 3 条，只基于给定数据，不编造。",
		platform, handleName, followersText, worksCount, totalViews.Int64, totalLikes.Int64, snapCount)
	obj, _, err := s.CompleteJSON(ctx, "utility",
		"你是账号运营顾问。根据给定真实数据给出结构化诊断。", userPrompt, 2000)
	if err != nil {
		return nil, err
	}
	summary := strings.TrimSpace(strFieldAny(obj, "summary"))
	if summary == "" {
		return nil, fmt.Errorf("诊断结果缺少总评，请重试")
	}
	diagnosis := map[string]any{
		"summary":   summary,
		"strengths": strSliceAny(obj, "strengths"), "risks": strSliceAny(obj, "risks"),
		"actions": strSliceAny(obj, "actions"),
	}
	stored, _ := json.Marshal(diagnosis)
	if _, err := s.Store.DB.Exec(
		`UPDATE channel_accounts SET diagnosis_json = ?, updated_at = ? WHERE id = ?`,
		string(stored), store.NowISO(), channelID); err != nil {
		return nil, err
	}
	return diagnosis, nil
}
