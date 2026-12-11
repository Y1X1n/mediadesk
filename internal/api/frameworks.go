package api

import (
	"context"
	"database/sql"
	_ "embed"
	"encoding/json"
	"fmt"
	"net/http"
	"regexp"
	"strings"

	"mediadesk-go/internal/store"
)

//go:embed frameworks_builtins.json
var builtinFrameworksJSON []byte

type FrameworkSlot struct {
	StepNo         int    `json:"stepNo"`
	Name           string `json:"name"`
	Pct            int    `json:"pct"`
	RoleTag        string `json:"roleTag"`
	Formula        string `json:"formula"`
	WritingTips    string `json:"writingTips"`
	ExampleSnippet string `json:"exampleSnippet"`
}

type RequiredFact struct {
	Key         string `json:"key"`
	Label       string `json:"label"`
	Placeholder string `json:"placeholder"`
	Required    bool   `json:"required"`
}

type CopyFramework struct {
	ID                string          `json:"id"`
	Name              string          `json:"name"`
	Category          string          `json:"category"`
	Summary           string          `json:"summary"`
	PlatformFit       []string        `json:"platformFit"`
	TargetDurationSec int             `json:"targetDurationSec"`
	Slots             []FrameworkSlot `json:"slots"`
	RequiredFacts     []RequiredFact  `json:"requiredFacts"`
	Constraints       []string        `json:"constraints"`
	IsBuiltin         bool            `json:"isBuiltin"`
	SourceRefID       *string         `json:"sourceRefId"`
	UsageCount        int             `json:"usageCount"`
	CreatedAt         string          `json:"createdAt"`
	UpdatedAt         string          `json:"updatedAt"`
}

var frameworkCategories = map[string]string{
	"pain_reversal":  "痛点反转",
	"case_demo":      "案例实操",
	"checklist":      "清单盘点",
	"story_empathy":  "故事共鸣",
	"opinion_debate": "观点争议",
	"store_local":    "门店/同城引流",
	"compare_review": "对比测评",
	"long_article":   "公众号深度长文",
}

var frameworkRoleTags = map[string]bool{
	"hook": true, "pain": true, "proof": true, "method": true, "turn": true, "cta": true,
}

const frameworkColumns = `id, name, category, summary, platform_fit_json, target_duration_sec,
	slots_json, required_facts_json, constraints_json, is_builtin, source_ref_id, usage_count, created_at, updated_at`

func scanFramework(row interface{ Scan(dest ...any) error }) (CopyFramework, error) {
	var f CopyFramework
	var platformFitRaw, slotsRaw, factsRaw, constraintsRaw string
	var isBuiltin, usageCount, duration int
	var sourceRef sql.NullString
	err := row.Scan(&f.ID, &f.Name, &f.Category, &f.Summary, &platformFitRaw, &duration,
		&slotsRaw, &factsRaw, &constraintsRaw, &isBuiltin, &sourceRef, &usageCount, &f.CreatedAt, &f.UpdatedAt)
	if err != nil {
		return f, err
	}
	f.TargetDurationSec = duration
	f.IsBuiltin = isBuiltin != 0
	f.UsageCount = usageCount
	f.SourceRefID = scanNullableString(sourceRef)
	_ = json.Unmarshal([]byte(platformFitRaw), &f.PlatformFit)
	_ = json.Unmarshal([]byte(slotsRaw), &f.Slots)
	_ = json.Unmarshal([]byte(factsRaw), &f.RequiredFacts)
	_ = json.Unmarshal([]byte(constraintsRaw), &f.Constraints)
	if f.PlatformFit == nil {
		f.PlatformFit = []string{}
	}
	if f.Constraints == nil {
		f.Constraints = []string{}
	}
	return f, nil
}

func (s *Server) getFramework(id string) (CopyFramework, error) {
	return scanFramework(s.Store.DB.QueryRow(
		`SELECT `+frameworkColumns+` FROM copy_frameworks WHERE id = ?`, id))
}

func (s *Server) ensureFrameworkBuiltins() error {
	var builtins []struct {
		ID                string          `json:"id"`
		Name              string          `json:"name"`
		Category          string          `json:"category"`
		Summary           string          `json:"summary"`
		PlatformFit       []string        `json:"platformFit"`
		TargetDurationSec int             `json:"targetDurationSec"`
		Slots             []FrameworkSlot `json:"slots"`
		RequiredFacts     []RequiredFact  `json:"requiredFacts"`
		Constraints       []string        `json:"constraints"`
	}
	if err := json.Unmarshal(builtinFrameworksJSON, &builtins); err != nil {
		return err
	}
	now := store.NowISO()
	for _, b := range builtins {
		platformFit, _ := json.Marshal(b.PlatformFit)
		slots, _ := json.Marshal(b.Slots)
		facts, _ := json.Marshal(b.RequiredFacts)
		constraints, _ := json.Marshal(b.Constraints)
		if _, err := s.Store.DB.Exec(
			`INSERT OR IGNORE INTO copy_frameworks
			 (id, name, category, summary, platform_fit_json, target_duration_sec, slots_json,
			  required_facts_json, constraints_json, is_builtin, source_ref_id, usage_count, created_at, updated_at)
			 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, NULL, 0, ?, ?)`,
			b.ID, b.Name, b.Category, b.Summary, string(platformFit), b.TargetDurationSec,
			string(slots), string(facts), string(constraints), now, now); err != nil {
			return err
		}
	}
	return nil
}

func validateFrameworkDraft(f CopyFramework) error {
	if len([]rune(f.Name)) < 2 {
		return fmt.Errorf("框架名称至少 2 个字符")
	}
	if _, ok := frameworkCategories[f.Category]; !ok {
		return fmt.Errorf("框架分类不合法：%s", f.Category)
	}
	if strings.TrimSpace(f.Summary) == "" {
		return fmt.Errorf("框架简介必填")
	}
	if len(f.PlatformFit) == 0 {
		return fmt.Errorf("至少选择一个适配平台")
	}
	for _, p := range f.PlatformFit {
		if strings.TrimSpace(p) == "" {
			return fmt.Errorf("适配平台不能为空")
		}
	}
	if f.TargetDurationSec <= 0 {
		return fmt.Errorf("目标时长必须为正数")
	}
	if len(f.Slots) < 3 || len(f.Slots) > 7 {
		return fmt.Errorf("框架槽位须为 3–7 段")
	}
	sum := 0
	for i, slot := range f.Slots {
		if slot.StepNo != i+1 {
			return fmt.Errorf("槽位序号须从 1 连续递增")
		}
		if strings.TrimSpace(slot.Name) == "" {
			return fmt.Errorf("槽位名称必填")
		}
		if slot.Pct < 5 || slot.Pct > 60 {
			return fmt.Errorf("槽位「%s」占比须在 5–60", slot.Name)
		}
		if !frameworkRoleTags[slot.RoleTag] {
			return fmt.Errorf("槽位「%s」角色不合法", slot.Name)
		}
		if len([]rune(slot.Formula)) < 4 {
			return fmt.Errorf("槽位「%s」公式至少 4 个字符", slot.Name)
		}
		sum += slot.Pct
	}
	if sum != 100 {
		return fmt.Errorf("框架槽位时长占比合计必须为 100（当前 %d）", sum)
	}
	if len(f.RequiredFacts) < 2 {
		return fmt.Errorf("必填真实事实至少 2 项")
	}
	for _, fact := range f.RequiredFacts {
		if strings.TrimSpace(fact.Key) == "" || strings.TrimSpace(fact.Label) == "" || strings.TrimSpace(fact.Placeholder) == "" {
			return fmt.Errorf("真实事实的键/标签/占位提示均必填")
		}
	}
	return nil
}

func parseFrameworkDraft(obj map[string]any) (CopyFramework, error) {
	var f CopyFramework
	f.Name = strings.TrimSpace(strField(obj, "name"))
	f.Category = strField(obj, "category")
	f.Summary = strings.TrimSpace(strField(obj, "summary"))
	switch v := obj["targetDurationSec"].(type) {
	case float64:
		f.TargetDurationSec = int(v)
	case int:
		f.TargetDurationSec = v
	case int64:
		f.TargetDurationSec = int(v)
	}
	if raw, ok := obj["platformFit"]; ok {
		data, _ := json.Marshal(raw)
		_ = json.Unmarshal(data, &f.PlatformFit)
	}
	if raw, ok := obj["slots"]; ok {
		data, _ := json.Marshal(raw)
		_ = json.Unmarshal(data, &f.Slots)
	}
	if raw, ok := obj["requiredFacts"]; ok {
		data, _ := json.Marshal(raw)
		_ = json.Unmarshal(data, &f.RequiredFacts)
	}
	if raw, ok := obj["constraints"]; ok {
		data, _ := json.Marshal(raw)
		_ = json.Unmarshal(data, &f.Constraints)
	}
	if f.PlatformFit == nil {
		f.PlatformFit = []string{}
	}
	if f.Constraints == nil {
		f.Constraints = []string{}
	}
	return f, validateFrameworkDraft(f)
}

func categoryOfReference(platform, text string) string {
	if platform == "wechat" {
		return "long_article"
	}
	rules := []struct {
		pattern string
		cat     string
	}{
		{`门店|同城|到店|老板`, "store_local"},
		{`对比|测评|横评`, "compare_review"},
		{`争议|观点|站队`, "opinion_debate"},
		{`清单|步骤|三点`, "checklist"},
		{`故事|踩坑|经历`, "story_empathy"},
		{`痛点|反差`, "pain_reversal"},
	}
	for _, rule := range rules {
		if regexp.MustCompile(rule.pattern).MatchString(text) {
			return rule.cat
		}
	}
	return "case_demo"
}

func normalizePct(values []int) []int {
	if len(values) == 0 {
		return []int{}
	}
	result := make([]int, len(values))
	for i, v := range values {
		if v < 5 {
			v = 5
		}
		if v > 60 {
			v = 60
		}
		result[i] = v
	}
	sum := 0
	for _, v := range result {
		sum += v
	}
	extremeIdx := func(findMin bool) int {
		idx := 0
		for i := range result {
			if (findMin && result[i] < result[idx]) || (!findMin && result[i] > result[idx]) {
				idx = i
			}
		}
		return idx
	}
	for guard := 0; sum != 100 && guard < 500; guard++ {
		if sum < 100 {
			idx := extremeIdx(true)
			if result[idx] < 60 {
				result[idx]++
				sum++
			} else {
				break
			}
		} else {
			idx := extremeIdx(false)
			if result[idx] > 5 {
				result[idx]--
				sum--
			} else {
				break
			}
		}
	}
	return result
}

func (s *Server) handleFrameworksList(w http.ResponseWriter, args []json.RawMessage) {
	if err := s.ensureFrameworkBuiltins(); err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	obj := argObject(args, 0)
	category := strField(obj, "category")
	platform := strField(obj, "platform")
	keyword := strings.TrimSpace(strField(obj, "keyword"))
	query := `SELECT ` + frameworkColumns + ` FROM copy_frameworks`
	conds := []string{}
	params := []any{}
	if category != "" {
		conds = append(conds, "category = ?")
		params = append(params, category)
	}
	if keyword != "" {
		conds = append(conds, "(name LIKE ? ESCAPE '\\' OR summary LIKE ? ESCAPE '\\')")
		like := "%" + likeEscape(keyword) + "%"
		params = append(params, like, like)
	}
	if len(conds) > 0 {
		query += " WHERE " + strings.Join(conds, " AND ")
	}
	query += " ORDER BY is_builtin DESC, usage_count DESC, updated_at DESC"
	rows, err := s.Store.DB.Query(query, params...)
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	defer rows.Close()
	out := []CopyFramework{}
	for rows.Next() {
		f, err := scanFramework(rows)
		if err != nil {
			s.writeErr(w, "ERR_DB", err.Error())
			return
		}
		if platform != "" {
			found := false
			for _, p := range f.PlatformFit {
				if p == platform {
					found = true
				}
			}
			if !found {
				continue
			}
		}
		out = append(out, f)
	}
	writeOK(w, out)
}

func (s *Server) handleFrameworkGet(w http.ResponseWriter, args []json.RawMessage) {
	if err := s.ensureFrameworkBuiltins(); err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	id := argString(args, 0)
	if id == "" {
		id = strField(argObject(args, 0), "id")
	}
	f, err := s.getFramework(id)
	if err != nil {
		s.writeErr(w, "ERR_NOT_FOUND", "文案框架不存在。")
		return
	}
	writeOK(w, f)
}

func (s *Server) insertFramework(f CopyFramework, sourceRefID *string) (CopyFramework, error) {
	platformFit, _ := json.Marshal(f.PlatformFit)
	slots, _ := json.Marshal(f.Slots)
	facts, _ := json.Marshal(f.RequiredFacts)
	constraints, _ := json.Marshal(f.Constraints)
	var sourceRef any
	if sourceRefID != nil {
		sourceRef = *sourceRefID
	}
	now := store.NowISO()
	if _, err := s.Store.DB.Exec(
		`INSERT INTO copy_frameworks
		 (id, name, category, summary, platform_fit_json, target_duration_sec, slots_json,
		  required_facts_json, constraints_json, is_builtin, source_ref_id, usage_count, created_at, updated_at)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 0, ?, ?)`,
		f.ID, f.Name, f.Category, f.Summary, string(platformFit), f.TargetDurationSec,
		string(slots), string(facts), string(constraints), sourceRef, now, now); err != nil {
		return CopyFramework{}, err
	}
	return s.getFramework(f.ID)
}

func (s *Server) handleFrameworkCreate(w http.ResponseWriter, args []json.RawMessage) {
	draft, err := parseFrameworkDraft(argObject(args, 0))
	if err != nil {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", err.Error())
		return
	}
	draft.ID = newUUID()
	created, err := s.insertFramework(draft, nil)
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	writeOK(w, created)
}

func (s *Server) handleFrameworkUpdate(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	id := strField(obj, "id")
	if id == "" {
		id = argString(args, 0)
		if len(args) > 1 {
			obj = argObject(args, 1)
		}
	}
	current, err := s.getFramework(id)
	if err != nil {
		s.writeErr(w, "ERR_NOT_FOUND", "文案框架不存在。")
		return
	}
	next := current
	merged := map[string]any{
		"name": next.Name, "category": next.Category, "summary": next.Summary,
		"platformFit": next.PlatformFit, "targetDurationSec": next.TargetDurationSec,
		"slots": next.Slots, "requiredFacts": next.RequiredFacts, "constraints": next.Constraints,
	}
	for key := range merged {
		if v, ok := obj[key]; ok {
			merged[key] = v
		}
	}
	draft, err := parseFrameworkDraft(merged)
	if err != nil {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", err.Error())
		return
	}
	platformFit, _ := json.Marshal(draft.PlatformFit)
	slots, _ := json.Marshal(draft.Slots)
	facts, _ := json.Marshal(draft.RequiredFacts)
	constraints, _ := json.Marshal(draft.Constraints)
	if _, err := s.Store.DB.Exec(
		`UPDATE copy_frameworks SET name = ?, category = ?, summary = ?, platform_fit_json = ?,
		 target_duration_sec = ?, slots_json = ?, required_facts_json = ?, constraints_json = ?, updated_at = ?
		 WHERE id = ?`,
		draft.Name, draft.Category, draft.Summary, string(platformFit), draft.TargetDurationSec,
		string(slots), string(facts), string(constraints), store.NowISO(), id); err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	updated, _ := s.getFramework(id)
	writeOK(w, updated)
}

func (s *Server) handleFrameworkDuplicate(w http.ResponseWriter, args []json.RawMessage) {
	id := argString(args, 0)
	if id == "" {
		id = strField(argObject(args, 0), "id")
	}
	source, err := s.getFramework(id)
	if err != nil {
		s.writeErr(w, "ERR_NOT_FOUND", "文案框架不存在。")
		return
	}
	draft := CopyFramework{
		ID: newUUID(), Name: source.Name + "（副本）", Category: source.Category,
		Summary: source.Summary, PlatformFit: source.PlatformFit,
		TargetDurationSec: source.TargetDurationSec, Slots: source.Slots,
		RequiredFacts: source.RequiredFacts, Constraints: source.Constraints,
	}
	if err := validateFrameworkDraft(draft); err != nil {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", err.Error())
		return
	}
	created, err := s.insertFramework(draft, nil)
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	writeOK(w, created)
}

func (s *Server) handleFrameworkDelete(w http.ResponseWriter, args []json.RawMessage) {
	id := argString(args, 0)
	if id == "" {
		id = strField(argObject(args, 0), "id")
	}
	f, err := s.getFramework(id)
	if err != nil {
		s.writeErr(w, "ERR_NOT_FOUND", "文案框架不存在。")
		return
	}
	if f.IsBuiltin {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "内置框架不可删除；请复制后再修改。")
		return
	}
	if _, err := s.Store.DB.Exec(`DELETE FROM copy_frameworks WHERE id = ?`, id); err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	writeOK(w, map[string]any{"deleted": true})
}

func (s *Server) handleFrameworkFromBreakdown(w http.ResponseWriter, args []json.RawMessage) {
	referenceID := argString(args, 0)
	if referenceID == "" {
		referenceID = strField(argObject(args, 0), "referenceId")
	}
	existing, err := scanFramework(s.Store.DB.QueryRow(
		`SELECT `+frameworkColumns+` FROM copy_frameworks WHERE source_ref_id = ? ORDER BY created_at DESC LIMIT 1`,
		referenceID))
	if err == nil {
		writeOK(w, existing)
		return
	}
	var platform, title, content string
	var deepRaw sql.NullString
	err = s.Store.DB.QueryRow(
		`SELECT platform, title, content_text, deep_breakdown_json FROM references_items WHERE id = ?`,
		referenceID).Scan(&platform, &title, &content, &deepRaw)
	if err != nil {
		s.writeErr(w, "ERR_NOT_FOUND", "素材不存在。")
		return
	}
	if !deepRaw.Valid || deepRaw.String == "" {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "该素材还没有完整的拆解报告，无法沉淀为框架。")
		return
	}
	var report map[string]any
	if json.Unmarshal([]byte(deepRaw.String), &report) != nil {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "该素材还没有完整的拆解报告，无法沉淀为框架。")
		return
	}
	structure, _ := report["structure"].([]any)
	if len(structure) == 0 {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "该素材拆解缺少结构段落，无法沉淀为框架。")
		return
	}
	if len(structure) > 7 {
		structure = structure[:7]
	}
	equal := make([]int, len(structure))
	for i := range equal {
		equal[i] = 100 / len(structure)
	}
	pcts := normalizePct(equal)
	slots := []FrameworkSlot{}
	for i, raw := range structure {
		item, _ := raw.(map[string]any)
		name := textOf(item["label"])
		if name == "" {
			name = fmt.Sprintf("段落 %d", i+1)
		}
		summary := textOf(item["summary"])
		technique := textOf(item["technique"])
		formula := strings.TrimSpace(technique)
		if formula == "" {
			formula = "「{" + name + "的关键事实}」——" + summary
		}
		if len([]rune(formula)) < 4 {
			formula += "（按结构展开）"
		}
		roleTag := "method"
		if i == 0 {
			roleTag = "hook"
		} else if i == len(structure)-1 {
			roleTag = "cta"
		}
		slots = append(slots, FrameworkSlot{
			StepNo: i + 1, Name: name, Pct: pcts[i], RoleTag: roleTag, Formula: formula,
			WritingTips:    strings.TrimSpace(technique + " " + summary),
			ExampleSnippet: truncateRunes(content, 180),
		})
	}
	facts := []RequiredFact{
		{Key: "case", Label: "真实案例", Placeholder: "填写你的真实案例", Required: true},
		{Key: "numbers", Label: "具体数字", Placeholder: "填写真实数字", Required: true},
	}
	summary := textOf(report["summary"])
	if summary == "" {
		summary = truncateRunes(content, 200)
	}
	constraints := []string{}
	for _, raw := range anySlice(report["risks"]) {
		if str, ok := raw.(string); ok && len(constraints) < 6 {
			constraints = append(constraints, str)
		}
	}
	platformFit := []string{platform}
	allowed := map[string]bool{"douyin": true, "xiaohongshu": true, "bilibili": true, "channels": true, "wechat": true, "youtube": true, "x": true}
	if !allowed[platform] {
		platformFit = []string{"douyin"}
	}
	draft := CopyFramework{
		ID: newUUID(), Name: truncateRunes(title+"（拆解沉淀）", 60),
		Category: categoryOfReference(platform, title+summary),
		Summary:  truncateRunes(summary, 200), PlatformFit: platformFit,
		TargetDurationSec: 60, Slots: slots, RequiredFacts: facts, Constraints: constraints,
	}
	if err := validateFrameworkDraft(draft); err != nil {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", err.Error())
		return
	}
	created, err := s.insertFramework(draft, &referenceID)
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	writeOK(w, created)
}

func anySlice(v any) []any {
	if arr, ok := v.([]any); ok {
		return arr
	}
	return []any{}
}

func buildFrameworkSystemPrompt(f CopyFramework, account *Account) string {
	persona := "未绑定账号人设：使用真实、克制、口语化的第一人称。"
	if account != nil {
		persona = strings.Join([]string{
			"账号：" + account.Name,
			"定位：" + valueOr(account.RoleDesc, "未填写"),
			"受众：" + valueOr(account.Audience, "未填写"),
			"语气：" + valueOr(account.ToneStyle, "未填写"),
			"口头禅：" + valueOr(strings.Join(account.Catchphrases, "、"), "无"),
			"禁忌词：" + valueOr(strings.Join(account.TabooWords, "、"), "无"),
			"必须严格遵守人设与禁忌词，不得套用其他账号语气。",
		}, "\n")
	}
	slotLines := []string{}
	for _, slot := range f.Slots {
		slotLines = append(slotLines, fmt.Sprintf("%d. %s（%d%%，%s）：%s\n   要点：%s",
			slot.StepNo, slot.Name, slot.Pct, slot.RoleTag, slot.Formula, slot.WritingTips))
	}
	constraintLines := []string{}
	for _, c := range f.Constraints {
		constraintLines = append(constraintLines, "- "+c)
	}
	return strings.Join([]string{
		"你是 MediaDesk 的资深短视频编导，唯一任务是把编导提供的真实事实填进指定文案框架，生成 3 版可直接开拍的完整口播稿。",
		fmt.Sprintf("框架：%s（%s）", f.Name, frameworkCategories[f.Category]),
		fmt.Sprintf("框架目标时长：%d 秒", f.TargetDurationSec),
		"框架槽位（占比必须保留，顺序不得改变）：\n" + strings.Join(slotLines, "\n"),
		"硬约束：\n" + strings.Join(constraintLines, "\n"),
		"账号人设：\n" + persona,
		"铁律：\n1. 只能使用用户提供的真实事实；绝不编造数字、案例、身份、资质与用户评价。事实不足时用中性表达绕开，不得虚构。\n2. 3 版必须是不同切入角（如：结果先行 / 踩坑复盘 / 反常识观点），但都严格套用同一框架槽位与占比。\n3. fullText 是完整分段口播稿：每段用「【步骤名 · pct%】」开头，下面写可直接念的口语文本；段落顺序与 framework.slots 完全一致。\n4. segments 数组必须逐段对应 slots，stepNo/name/pct 与框架一致，spokenText 是该段口播原文。\n5. 全文口语化、短句、有画面感；禁止 Markdown 表格、禁止“大家好”、禁止 AI 腔套话。",
		`只输出 JSON：{"versions":[{"label":"","angle":"","segments":[{"stepNo":1,"name":"","pct":0,"spokenText":""}],"fullText":""}]}`,
	}, "\n\n")
}

func valueOr(v, fallback string) string {
	if strings.TrimSpace(v) == "" {
		return fallback
	}
	return v
}

func buildFrameworkUserPrompt(project Project, f CopyFramework, facts map[string]string) string {
	lines := []string{}
	known := map[string]bool{}
	for _, fact := range f.RequiredFacts {
		known[fact.Key] = true
		value := strings.TrimSpace(facts[fact.Key])
		if value == "" {
			value = "未提供"
		}
		required := "可选"
		if fact.Required {
			required = "必填"
		}
		lines = append(lines, fmt.Sprintf("- %s（%s，%s）：%s", fact.Label, fact.Key, required, value))
	}
	extras := []string{}
	for key, value := range facts {
		if !known[key] {
			extras = append(extras, fmt.Sprintf("- %s：%s", key, value))
		}
	}
	factText := strings.Join(lines, "\n")
	if len(extras) > 0 {
		factText += "\n" + strings.Join(extras, "\n")
	}
	return strings.Join([]string{
		"项目标题：" + project.Title,
		"项目目标：" + valueOr(project.Goal, "未填写"),
		"真实事实（只能使用这些）：\n" + factText,
		fmt.Sprintf("请按框架生成 3 版脚本，每版 3 段以上，确保口播时长接近 %d 秒。", f.TargetDurationSec),
	}, "\n\n")
}

func (s *Server) handleFrameworkGenerate(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	projectID := strField(obj, "projectId")
	frameworkID := strField(obj, "frameworkId")
	facts := map[string]string{}
	if raw, ok := obj["facts"].(map[string]any); ok {
		for key, value := range raw {
			if str, ok := value.(string); ok {
				facts[key] = str
			}
		}
	}
	framework, err := s.getFramework(frameworkID)
	if err != nil {
		s.writeErr(w, "ERR_NOT_FOUND", "文案框架不存在。")
		return
	}
	projectRow, err := s.getProject(projectID)
	if err != nil {
		s.writeErr(w, "ERR_NOT_FOUND", "项目不存在。")
		return
	}
	missing := []string{}
	for _, fact := range framework.RequiredFacts {
		if fact.Required && strings.TrimSpace(facts[fact.Key]) == "" {
			missing = append(missing, fact.Label)
		}
	}
	if len(missing) > 0 {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "请先填写必填真实事实："+strings.Join(missing, "、"))
		return
	}
	if s.AI == nil {
		s.writeErr(w, "ERR_UNSUPPORTED", "AI 服务未初始化。")
		return
	}
	var account *Account
	accountID := strField(obj, "accountId")
	if accountID == "" && projectRow.AccountID != nil {
		accountID = *projectRow.AccountID
	}
	if accountID != "" {
		if acc, err := s.getAccount(accountID); err == nil {
			account = &acc
		}
	}
	generated, _, err := s.AI.CompleteJSON(context.Background(), "chat",
		buildFrameworkSystemPrompt(framework, account),
		buildFrameworkUserPrompt(projectRow.Project, framework, facts), 9000)
	if err != nil {
		s.writeErr(w, "ERR_IO", "框架生成失败："+err.Error())
		return
	}
	versionRaws := anySlice(generated["versions"])
	if len(versionRaws) != 3 {
		s.writeErr(w, "ERR_IO", fmt.Sprintf("框架生成失败：期望 3 版脚本，模型返回 %d 版。", len(versionRaws)))
		return
	}
	type genVersion struct {
		label, fullText string
	}
	versions := []genVersion{}
	for i, raw := range versionRaws {
		item, _ := raw.(map[string]any)
		label := textOf(item["label"])
		if label == "" {
			label = fmt.Sprintf("版本 %d", i+1)
		}
		fullText := strings.TrimSpace(textOf(item["fullText"]))
		if len([]rune(fullText)) < 50 {
			s.writeErr(w, "ERR_IO", fmt.Sprintf("框架生成失败：第 %d 版全文过短。", i+1))
			return
		}
		versions = append(versions, genVersion{label: label, fullText: fullText})
	}
	savedVersions := []map[string]any{}
	for i, ver := range versions {
		result, err := s.saveScriptInternal(projectID, ver.fullText, "ai",
			fmt.Sprintf("框架版%d·%s", i+1, ver.label), true, nil)
		if err != nil {
			s.writeErr(w, "ERR_IO", err.Error())
			return
		}
		entry := map[string]any{"label": ver.label, "charCount": jsCharCount(ver.fullText), "relPath": ""}
		if v, ok := result["version"].(map[string]any); ok {
			if rp, ok := v["relPath"].(string); ok {
				entry["relPath"] = rp
			}
			if lb, ok := v["label"].(string); ok {
				entry["label"] = lb
			}
		}
		savedVersions = append(savedVersions, entry)
	}
	// 主稿回到第 1 版（不新增版本行）
	_, _ = s.saveScriptInternal(projectID, versions[0].fullText, "human", "框架主稿", false, nil)
	factsJSON, _ := json.Marshal(facts)
	if _, err := s.Store.DB.Exec(
		`UPDATE projects SET framework_id = ?, fact_inputs_json = ?, updated_at = ? WHERE id = ?`,
		framework.ID, string(factsJSON), store.NowISO(), projectID); err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	_, _ = s.Store.DB.Exec(
		`UPDATE copy_frameworks SET usage_count = usage_count + 1, updated_at = ? WHERE id = ?`,
		store.NowISO(), framework.ID)
	updatedFramework, _ := s.getFramework(framework.ID)
	updatedProject, _ := s.getProject(projectID)
	writeOK(w, map[string]any{
		"framework": updatedFramework,
		"project":   updatedProject.Project,
		"versions":  savedVersions,
		"script":    versions[0].fullText,
	})
}
