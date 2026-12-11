package ai

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"strings"

	"mediadesk-go/internal/store"
)

type referenceBrief struct {
	ID        string
	Title     string
	Content   string
	AccountID *string
}

func (s *Service) getReferenceBrief(id string) (referenceBrief, error) {
	var ref referenceBrief
	var accountID sql.NullString
	var content sql.NullString
	err := s.Store.DB.QueryRow(
		`SELECT id, title, content_text, account_id FROM references_items WHERE id = ?`, id).
		Scan(&ref.ID, &ref.Title, &content, &accountID)
	if err != nil {
		return ref, fmt.Errorf("参考条目不存在")
	}
	ref.Content = content.String
	if accountID.Valid {
		ref.AccountID = &accountID.String
	}
	return ref, nil
}

func strFieldAny(obj map[string]any, key string) string {
	if v, ok := obj[key].(string); ok {
		return v
	}
	return ""
}

func strSliceAny(obj map[string]any, key string) []string {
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

// RunDeconstruct analyzes one reference into a structured breakdown and stores it.
func (s *Service) RunDeconstruct(ctx context.Context, referenceID string) (map[string]any, error) {
	ref, err := s.getReferenceBrief(referenceID)
	if err != nil {
		return nil, err
	}
	sourceText := strings.TrimSpace(ref.Content)
	if sourceText == "" {
		sourceText = ref.Title
	}
	obj, _, err := s.CompleteJSON(ctx, "chat",
		"你是短视频拆解师。只输出 JSON 对象，字段：hook(开头钩子原句或概括), structure(数组,每项{label:段落名,summary:该段在做什么,technique:用了什么手法}), emotionTurns(数组{ moment,emotion}), goldenLines(数组,金句原文), conversionDesign(转化设计说明), limitations(数组,局限与风险), takeaways(数组,可复用要点)。不要编造原文没有的信息。",
		fmt.Sprintf("标题：%s\n正文：\n%s", ref.Title, truncateRunes(sourceText, 8000)), 4000)
	if err != nil {
		return nil, err
	}
	hook := strings.TrimSpace(strFieldAny(obj, "hook"))
	if hook == "" {
		return nil, fmt.Errorf("拆解结果缺少 hook，请重试")
	}
	structure := []map[string]any{}
	if raw, ok := obj["structure"].([]any); ok {
		for _, item := range raw {
			m, _ := item.(map[string]any)
			if m == nil {
				continue
			}
			structure = append(structure, map[string]any{
				"label": strFieldAny(m, "label"), "summary": strFieldAny(m, "summary"),
				"technique": strFieldAny(m, "technique"),
			})
		}
	}
	if len(structure) == 0 {
		return nil, fmt.Errorf("拆解结果缺少结构段落，请重试")
	}
	emotions := []map[string]any{}
	if raw, ok := obj["emotionTurns"].([]any); ok {
		for _, item := range raw {
			m, _ := item.(map[string]any)
			if m != nil {
				emotions = append(emotions, map[string]any{
					"moment": strFieldAny(m, "moment"), "emotion": strFieldAny(m, "emotion"),
				})
			}
		}
	}
	result := map[string]any{
		"hook": hook, "structure": structure, "emotionTurns": emotions,
		"goldenLines":      strSliceAny(obj, "goldenLines"),
		"conversionDesign": strFieldAny(obj, "conversionDesign"),
		"limitations":      strSliceAny(obj, "limitations"), "takeaways": strSliceAny(obj, "takeaways"),
	}
	stored, _ := json.Marshal(result)
	if _, err := s.Store.DB.Exec(
		`UPDATE references_items SET deconstruct_json = ?, updated_at = ? WHERE id = ?`,
		string(stored), store.NowISO(), referenceID); err != nil {
		return nil, err
	}
	return result, nil
}

// ExtractAngles replaces a reference's angles with newly generated ones.
func (s *Service) ExtractAngles(ctx context.Context, referenceID string) ([]map[string]any, error) {
	ref, err := s.getReferenceBrief(referenceID)
	if err != nil {
		return nil, err
	}
	sourceText := strings.TrimSpace(ref.Content)
	if sourceText == "" {
		sourceText = ref.Title
	}
	obj, _, err := s.CompleteJSON(ctx, "chat",
		"你是选题角度策划。只输出 JSON：{\"angles\":[{\"statement\":\"一句可执行角度\",\"audience\":\"目标人群\",\"locator\":\"原文定位句\",\"limitations\":\"局限\",\"notes\":\"备注\"}]}，angles 至少 1 条，只基于原文提炼，不要编造原文没有的事实。",
		fmt.Sprintf("标题：%s\n正文：\n%s", ref.Title, truncateRunes(sourceText, 6000)), 3000)
	if err != nil {
		return nil, err
	}
	rawAngles, _ := obj["angles"].([]any)
	if len(rawAngles) == 0 {
		return nil, fmt.Errorf("模型未返回可用角度，请重试")
	}
	tx, err := s.Store.DB.Begin()
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	if _, err := tx.Exec(`DELETE FROM angles WHERE reference_id = ?`, referenceID); err != nil {
		return nil, err
	}
	now := store.NowISO()
	for _, item := range rawAngles {
		m, _ := item.(map[string]any)
		if m == nil {
			continue
		}
		statement := strings.TrimSpace(strFieldAny(m, "statement"))
		if statement == "" {
			continue
		}
		if _, err := tx.Exec(
			`INSERT INTO angles (id, reference_id, account_id, statement, audience, locator_text, limitations, notes, created_at)
			 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			newUUID(), referenceID, ref.AccountID, statement,
			strFieldAny(m, "audience"), strFieldAny(m, "locator"), strFieldAny(m, "limitations"),
			strFieldAny(m, "notes"), now); err != nil {
			return nil, err
		}
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	rows, err := s.Store.DB.Query(
		`SELECT id, reference_id, account_id, statement, audience, locator_text, limitations, notes, created_at
		 FROM angles WHERE reference_id = ? ORDER BY created_at`, referenceID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []map[string]any{}
	for rows.Next() {
		var id, statement, audience, locator, limitations, notes, createdAt string
		var refID, accountID sql.NullString
		if rows.Scan(&id, &refID, &accountID, &statement, &audience, &locator, &limitations, &notes, &createdAt) == nil {
			out = append(out, map[string]any{
				"id": id, "referenceId": nullStrVal(refID), "accountId": nullStrVal(accountID),
				"statement": statement, "audience": audience, "locatorText": locator,
				"limitations": limitations, "notes": notes, "createdAt": createdAt,
			})
		}
	}
	return out, nil
}

func nullStrVal(v sql.NullString) any {
	if !v.Valid {
		return nil
	}
	return v.String
}

// DeepBreakdown generates and stores a deeper free-form breakdown JSON.
func (s *Service) DeepBreakdown(ctx context.Context, referenceID string) (map[string]any, error) {
	ref, err := s.getReferenceBrief(referenceID)
	if err != nil {
		return nil, err
	}
	sourceText := strings.TrimSpace(ref.Content)
	if sourceText == "" {
		sourceText = ref.Title
	}
	obj, _, err := s.CompleteJSON(ctx, "chat",
		"你是资深内容策略师。只输出 JSON 对象：{\"summary\":\"一句话总评\",\"structure\":[{\"label\":\"段落\",\"summary\":\"作用\",\"technique\":\"手法\"}],\"insights\":[\"洞察\"],\"risks\":[\"风险\"],\"reusePlan\":[\"复用计划\"]}。只基于原文，不要编造。",
		fmt.Sprintf("标题：%s\n正文：\n%s", ref.Title, truncateRunes(sourceText, 8000)), 4000)
	if err != nil {
		return nil, err
	}
	stored, _ := json.Marshal(obj)
	if _, err := s.Store.DB.Exec(
		`UPDATE references_items SET deep_breakdown_json = ?, updated_at = ? WHERE id = ?`,
		string(stored), store.NowISO(), referenceID); err != nil {
		return nil, err
	}
	return obj, nil
}
