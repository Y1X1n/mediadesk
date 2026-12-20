package api

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"time"

	"mediadesk-go/internal/playbook"
	"mediadesk-go/internal/store"
	"mediadesk-go/internal/workspace"
)

func (s *Server) ensureLayout() error {
	return workspace.EnsureLayout(s.Store.WorkspaceRoot)
}

// productRules parses the stored editable SOP rule set, returning defaults
// when a product has never customized it.
func (s *Server) productRules(prod store.PlaybookProductRow) playbook.ProductRules {
	raw := strings.TrimSpace(prod.RulesJSON)
	if raw != "" && raw != "{}" {
		var parsed playbook.ProductRules
		if json.Unmarshal([]byte(raw), &parsed) == nil {
			if norm, problem := playbook.NormalizeRules(parsed); problem == "" {
				return norm
			}
		}
	}
	rules := playbook.DefaultProductRules()
	if len(prod.AllowedFormats) > 0 {
		rules.AllowedFormats = append([]string{}, prod.AllowedFormats...)
	}
	if len(prod.BlockedFormats) > 0 {
		rules.BlockedFormats = append([]string{}, prod.BlockedFormats...)
	}
	return rules
}

func (s *Server) rulesForProductID(productID string) (store.PlaybookProductRow, playbook.ProductRules, error) {
	prod, err := s.Store.GetPlaybookProduct(productID)
	if err != nil {
		return prod, playbook.ProductRules{}, err
	}
	return prod, s.productRules(prod), nil
}

func productIDArg(args []json.RawMessage) string {
	if len(args) == 0 {
		return ""
	}
	if raw := strings.TrimSpace(argString(args, 0)); raw != "" {
		return raw
	}
	return strings.TrimSpace(strField(argObject(args, 0), "productId"))
}

func (s *Server) productRulesDTO(productID string, rules playbook.ProductRules) map[string]any {
	return map[string]any{
		"productId":       productID,
		"rules":           rules,
		"defaultRules":    playbook.DefaultProductRules(),
		"allowGreetings":  true,
		"unlimitedLength": true,
		"policyNote":      "允许自然口播问候语；不限字数，口播秒数仅作参考提示；仅 5 道底线门禁可阻断。",
	}
}

func (s *Server) handlePlaybookGetRules(w http.ResponseWriter, args []json.RawMessage) {
	productID := productIDArg(args)
	if productID == "" {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "缺少商品档案 ID。")
		return
	}
	_, rules, err := s.rulesForProductID(productID)
	if errors.Is(err, sql.ErrNoRows) {
		s.writeErr(w, "ERR_NOT_FOUND", "商品档案不存在。")
		return
	}
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	writeOK(w, s.productRulesDTO(productID, rules))
}

func decodeRulesArgs(args []json.RawMessage) (string, playbook.ProductRules) {
	var productID string
	var r playbook.ProductRules
	if len(args) >= 2 {
		productID = strings.TrimSpace(argString(args, 0))
		second := argObject(args, 1)
		if inner, ok := second["rules"]; ok {
			b, _ := json.Marshal(inner)
			_ = json.Unmarshal(b, &r)
		} else {
			b, _ := json.Marshal(second)
			_ = json.Unmarshal(b, &r)
		}
		return productID, r
	}
	obj := argObject(args, 0)
	productID = strings.TrimSpace(strField(obj, "productId"))
	if inner, ok := obj["rules"]; ok {
		b, _ := json.Marshal(inner)
		_ = json.Unmarshal(b, &r)
	} else {
		b, _ := json.Marshal(obj)
		_ = json.Unmarshal(b, &r)
	}
	return productID, r
}

func (s *Server) handlePlaybookUpdateRules(w http.ResponseWriter, args []json.RawMessage) {
	productID, rules := decodeRulesArgs(args)
	if productID == "" {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "缺少商品档案 ID。")
		return
	}
	prod, err := s.Store.GetPlaybookProduct(productID)
	if errors.Is(err, sql.ErrNoRows) {
		s.writeErr(w, "ERR_NOT_FOUND", "商品档案不存在。")
		return
	}
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	norm, problem := playbook.NormalizeRules(rules)
	if problem != "" {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", problem)
		return
	}
	rb, _ := json.Marshal(norm)
	prod.RulesJSON = string(rb)
	prod.AllowedFormats = append([]string{}, norm.AllowedFormats...)
	prod.BlockedFormats = append([]string{}, norm.BlockedFormats...)
	prod.UpdatedAt = store.NowISO()
	if err := s.Store.UpdatePlaybookProduct(prod); err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	writeOK(w, s.productRulesDTO(productID, norm))
}

// ---------- Benchmark accounts (5 + 3 + 2 pool) ----------

func accountRowToDTO(r store.PlaybookAccountRow) map[string]any {
	var ct any = map[string]any{}
	if strings.TrimSpace(r.CTJSON) != "" {
		_ = json.Unmarshal([]byte(r.CTJSON), &ct)
	}
	var works any = []any{}
	if strings.TrimSpace(r.RecentWorksJSON) != "" {
		_ = json.Unmarshal([]byte(r.RecentWorksJSON), &works)
	}
	return map[string]any{
		"id": r.ID, "productId": r.ProductID, "platform": r.Platform, "poolGroup": r.PoolGroup,
		"handle": r.Handle, "displayName": r.DisplayName, "profileUrl": r.ProfileURL,
		"followerCount": r.FollowerCount, "grade": r.Grade, "ct": ct,
		"recentWorks": works, "notes": r.Notes, "createdAt": r.CreatedAt, "updatedAt": r.UpdatedAt,
	}
}

func accountPoolCounts(rows []store.PlaybookAccountRow) map[string]int {
	counts := map[string]int{"all": len(rows), "core_peer": 0, "adjacent": 0, "dark_horse": 0, "A": 0, "B": 0, "C": 0, "pending": 0}
	for _, r := range rows {
		counts[r.PoolGroup]++
		counts[r.Grade]++
	}
	return counts
}

func (s *Server) handlePlaybookListAccounts(w http.ResponseWriter, args []json.RawMessage) {
	filter := argObject(args, 0)
	productID := strField(filter, "productId")
	poolGroup := strField(filter, "poolGroup")
	rows, err := s.Store.ListPlaybookAccounts(productID, poolGroup)
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	all, _ := s.Store.ListPlaybookAccounts(productID, "")
	items := make([]map[string]any, 0, len(rows))
	for _, r := range rows {
		items = append(items, accountRowToDTO(r))
	}
	writeOK(w, map[string]any{
		"items": items, "counts": accountPoolCounts(all),
		"poolPlan":         map[string]int{"core_peer": 5, "adjacent": 3, "dark_horse": 2},
		"eliminationRules": playbook.AccountEliminationRules(),
	})
}

func numField(obj map[string]any, key string) (float64, bool) {
	switch v := obj[key].(type) {
	case float64:
		return v, true
	case int:
		return float64(v), true
	case int64:
		return float64(v), true
	case json.Number:
		f, err := v.Float64()
		return f, err == nil
	}
	return 0, false
}

func marshalField(obj map[string]any, key, fallback string) string {
	v, ok := obj[key]
	if !ok || v == nil {
		return fallback
	}
	b, err := json.Marshal(v)
	if err != nil {
		return fallback
	}
	return string(b)
}

func (s *Server) handlePlaybookSaveAccount(w http.ResponseWriter, args []json.RawMessage) {
	var productID string
	var obj map[string]any
	if len(args) >= 2 && strings.TrimSpace(argString(args, 0)) != "" {
		productID = strings.TrimSpace(argString(args, 0))
		obj = argObject(args, 1)
	} else {
		obj = argObject(args, 0)
		productID = strings.TrimSpace(strField(obj, "productId"))
	}
	now := store.NowISO()
	accountID := strings.TrimSpace(strField(obj, "id"))
	var existing store.PlaybookAccountRow
	if accountID != "" {
		row, err := s.Store.GetPlaybookAccount(accountID)
		if errors.Is(err, sql.ErrNoRows) {
			s.writeErr(w, "ERR_NOT_FOUND", "对标账号不存在。")
			return
		}
		if err != nil {
			s.writeErr(w, "ERR_DB", err.Error())
			return
		}
		existing = row
		if productID == "" {
			productID = existing.ProductID
		}
	}
	if productID == "" {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "缺少商品档案 ID。")
		return
	}
	if _, err := s.Store.GetPlaybookProduct(productID); errors.Is(err, sql.ErrNoRows) {
		s.writeErr(w, "ERR_NOT_FOUND", "商品档案不存在。")
		return
	} else if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	poolGroup := strings.TrimSpace(strFieldDef(obj, "poolGroup", existing.PoolGroup))
	if poolGroup == "" {
		poolGroup = "core_peer"
	}
	if poolGroup != "core_peer" && poolGroup != "adjacent" && poolGroup != "dark_horse" {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "账号分组只能是 core_peer / adjacent / dark_horse。")
		return
	}
	grade := strings.ToUpper(strings.TrimSpace(strFieldDef(obj, "grade", existing.Grade)))
	if grade == "" {
		grade = "pending"
	}
	if grade != "A" && grade != "B" && grade != "C" && grade != "pending" {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "账号评级只能是 A / B / C / pending。")
		return
	}
	row := existing
	if accountID == "" {
		row.ID = newUUID()
		row.ProductID = productID
		row.CreatedAt = now
		row.CTJSON = "{}"
		row.RecentWorksJSON = "[]"
	}
	if _, ok := obj["platform"]; ok || accountID == "" {
		row.Platform = normalizePlaybookPlatform(strField(obj, "platform"))
	}
	if _, ok := obj["handle"]; ok {
		row.Handle = strings.TrimSpace(strField(obj, "handle"))
	}
	if _, ok := obj["displayName"]; ok {
		row.DisplayName = strings.TrimSpace(strField(obj, "displayName"))
	}
	if _, ok := obj["profileUrl"]; ok {
		row.ProfileURL = strings.TrimSpace(strField(obj, "profileUrl"))
	}
	if f, ok := numField(obj, "followerCount"); ok {
		row.FollowerCount = int64(f)
	}
	if _, ok := obj["notes"]; ok {
		row.Notes = strings.TrimSpace(strField(obj, "notes"))
	}
	row.PoolGroup = poolGroup
	row.Grade = grade
	row.RecentWorksJSON = marshalField(obj, "recentWorks", row.RecentWorksJSON)
	row.CTJSON = marshalField(obj, "ct", row.CTJSON)
	if row.DisplayName == "" {
		row.DisplayName = row.Handle
	}
	if row.DisplayName == "" {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "请填写对标账号名称。")
		return
	}
	row.UpdatedAt = now
	var err error
	if accountID == "" {
		err = s.Store.InsertPlaybookAccount(row)
	} else {
		err = s.Store.UpdatePlaybookAccount(row)
	}
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	writeOK(w, map[string]any{"account": accountRowToDTO(row)})
}

func (s *Server) handlePlaybookDeleteAccount(w http.ResponseWriter, args []json.RawMessage) {
	id := strings.TrimSpace(argString(args, 0))
	if id == "" {
		id = strings.TrimSpace(strField(argObject(args, 0), "id"))
	}
	if err := s.Store.SoftDeletePlaybookAccount(id, store.NowISO()); errors.Is(err, sql.ErrNoRows) {
		s.writeErr(w, "ERR_NOT_FOUND", "对标账号不存在。")
		return
	} else if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	writeOK(w, map[string]any{"deletedId": id, "trashKind": "account"})
}

func renderAccountCTMarkdown(acc store.PlaybookAccountRow, ct playbook.AccountCT) string {
	var b strings.Builder
	fmt.Fprintf(&b, "# 对标账号 7 维内容 CT：%s\n\n", acc.DisplayName)
	fmt.Fprintf(&b, "- 平台：%s\n- 账号：%s\n- 分组：%s\n- 粉丝数：%d\n- 可复刻评级：**%s**\n\n", acc.Platform, acc.Handle, acc.PoolGroup, acc.FollowerCount, ct.Grade)
	if ct.Summary != "" {
		fmt.Fprintf(&b, "> %s\n\n", ct.Summary)
	}
	b.WriteString("## 1. 出镜形态与去人设程度\n\n")
	fmt.Fprintf(&b, "- 形态：%s\n- 是否露脸：%v\n- 去人设程度：%s\n- 换普通人可复刻分：%d/100\n- 说明：%s\n\n",
		ct.PresenceMode.Form, ct.PresenceMode.FaceOnCamera, ct.PresenceMode.DepersonifyLevel, ct.PresenceMode.ReplicabilityScore, ct.PresenceMode.Note)
	writeDist := func(title string, items []playbook.AccountDistItem) {
		fmt.Fprintf(&b, "## %s\n\n", title)
		if len(items) == 0 {
			b.WriteString("- 暂无\n\n")
			return
		}
		for _, it := range items {
			fmt.Fprintf(&b, "- %s：%.0f%%", it.Name, it.Share)
			if it.Note != "" {
				fmt.Fprintf(&b, "（%s）", it.Note)
			}
			b.WriteString("\n")
		}
		b.WriteString("\n")
	}
	writeDist("2. 近 30 天高频痛点与卖点切口占比", ct.TopicAngles)
	writeDist("3. 高频视频结构分布占比", ct.StructureDist)
	writeDist("4. 高频视频外壳分布", ct.ShellDist)
	fmt.Fprintf(&b, "## 5. 近 30 天爆款命中模式\n\n- 发布数：%d\n- 高表现数：%d\n- 高表现占比：%.1f%%\n- 是否同中后段换前 3 秒赛马：%v\n- 说明：%s\n\n",
		ct.HitPattern.PublishedCount, ct.HitPattern.HitCount, ct.HitPattern.HitRate, ct.HitPattern.IsRacing, ct.HitPattern.RaceNote)
	b.WriteString("## 6. 高频视觉锤与开头文案句式库\n\n")
	for _, v := range ct.VisualAndCopyBank.VisualHooks {
		fmt.Fprintf(&b, "- 视觉锤：%s\n", v)
	}
	for _, v := range ct.VisualAndCopyBank.OpeningPatterns {
		fmt.Fprintf(&b, "- 开头句式：%s\n", v)
	}
	b.WriteString("\n## 7. 热评真实追问与差评缺口\n\n")
	for _, v := range ct.CommentPainGaps {
		fmt.Fprintf(&b, "- %s\n", v)
	}
	b.WriteString("\n## 五条一票淘汰红线\n\n")
	for _, v := range playbook.AccountEliminationRules() {
		fmt.Fprintf(&b, "- %s\n", v)
	}
	if len(ct.EliminationRisks) > 0 {
		b.WriteString("\n## 命中风险\n\n")
		for _, v := range ct.EliminationRisks {
			fmt.Fprintf(&b, "- %s\n", v)
		}
	}
	return b.String()
}

func (s *Server) handlePlaybookAnalyzeAccount(ctx context.Context, w http.ResponseWriter, args []json.RawMessage) {
	accountID := strings.TrimSpace(argString(args, 0))
	opts := argObject(args, 1)
	if accountID == "" {
		obj := argObject(args, 0)
		accountID = strings.TrimSpace(strField(obj, "accountId"))
		if accountID == "" {
			accountID = strings.TrimSpace(strField(obj, "id"))
		}
		if len(args) == 1 {
			opts = obj
		}
	}
	if !s.directorRecipientAllowed(w, strField(opts, "destination")) {
		return
	}
	acc, err := s.Store.GetPlaybookAccount(accountID)
	if errors.Is(err, sql.ErrNoRows) {
		s.writeErr(w, "ERR_NOT_FOUND", "对标账号不存在。")
		return
	}
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	if acc.DeletedAt != nil {
		s.writeErr(w, "ERR_NOT_FOUND", "对标账号已在回收站。")
		return
	}
	prod, rules, err := s.rulesForProductID(acc.ProductID)
	if err != nil {
		s.writeErr(w, "ERR_NOT_FOUND", "关联商品档案不存在。")
		return
	}
	prodCtx, _, _ := s.loadProductContextForAI(acc.ProductID)
	var works any = []any{}
	_ = json.Unmarshal([]byte(acc.RecentWorksJSON), &works)
	payload := map[string]any{
		"productContext": prodCtx,
		"account": map[string]any{
			"platform": acc.Platform, "poolGroup": acc.PoolGroup, "handle": acc.Handle,
			"displayName": acc.DisplayName, "profileUrl": acc.ProfileURL,
			"followerCount": acc.FollowerCount, "notes": acc.Notes, "recentWorks": works,
		},
		"sampleWorks": opts["samples"],
		"rules": map[string]any{
			"structures": rules.Structures, "hookTemplates": rules.HookTemplates,
			"allowedFormats": rules.AllowedFormats, "blockedFormats": rules.BlockedFormats,
		},
		"eliminationRules": playbook.AccountEliminationRules(),
	}
	payloadBytes, _ := json.Marshal(payload)
	raw, err := s.AI.CompleteDeclaredUtilityLimited(ctx, strField(opts, "destination"),
		playbook.AccountCTInstructions, string(payloadBytes)+"\n\n严格输出 JSON 对象，不要 Markdown 围栏。", 4500)
	if err != nil {
		s.writeErr(w, "ERR_AI", err.Error())
		return
	}
	ct, err := playbook.ReadAccountCT(raw)
	if err != nil {
		s.writeErr(w, "ERR_AI", err.Error())
		return
	}
	ctJSON, _ := json.Marshal(ct)
	now := store.NowISO()
	if err := s.Store.SavePlaybookAccountCT(acc.ID, ct.Grade, string(ctJSON), acc.RecentWorksJSON, acc.FollowerCount, now); err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	acc.Grade = ct.Grade
	acc.CTJSON = string(ctJSON)
	acc.UpdatedAt = now
	exportPath := ""
	if err := s.ensureLayout(); err == nil {
		name := fmt.Sprintf("%s_%s_7维CT", time.Now().Format("20060102"), acc.DisplayName)
		exportPath, _ = workspace.ExportBreakdown(s.Store.WorkspaceRoot, "accounts", name, renderAccountCTMarkdown(acc, ct))
	}
	writeOK(w, map[string]any{
		"account": accountRowToDTO(acc), "ct": ct, "grade": ct.Grade,
		"exportPath": exportPath, "productName": prod.Name,
	})
}
