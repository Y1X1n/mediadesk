package api

import (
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
	"hook_opening":   "钩子开场",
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
	keys := map[string]bool{}
	for _, fact := range f.RequiredFacts {
		if keys[strings.TrimSpace(fact.Key)] {
			return fmt.Errorf("真实事实的键不可重复")
		}
		keys[strings.TrimSpace(fact.Key)] = true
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
	if current.IsBuiltin {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "请先复制内置框架，再编辑副本。")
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
	updated, readErr := s.getFramework(id)
	if readErr != nil {
		s.writeErr(w, "ERR_DB", "保存后无法重新读取框架，请刷新确认。")
		return
	}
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
