package api

import (
	"context"
	_ "embed"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"time"

	"mediadesk-go/internal/ai"
)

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
	if !s.startFrameworkRun(projectID) {
		s.writeErr(w, "ERR_CONFLICT", "该项目正在生成中，请勿重复提交。")
		return
	}
	defer s.endFrameworkRun(projectID)
	master, err := s.readMasterScript(projectID, projectRow.FolderRelPath)
	original, stamp := master.Text, master.UpdatedAt
	if err != nil {
		s.writeErr(w, "ERR_IO", err.Error())
		return
	}
	var account *Account
	accountID := strField(obj, "accountId")
	if accountID == "" && projectRow.AccountID != nil {
		accountID = *projectRow.AccountID
	}
	if accountID != "" {
		acc, err := s.getAccount(accountID)
		if err != nil {
			s.writeErr(w, "ERR_INVALID_ARGUMENT", "所选人设不存在，请重新选择。")
			return
		}
		account = &acc
	}
	fctx := context.Background()
	if pid := strField(obj, "productId"); pid != "" {
		if _, rules, rerr := s.rulesForProductID(pid); rerr == nil {
			fctx = ai.WithSOP(fctx, &rules)
		}
	}
	generated, _, err := s.AI.CompleteJSON(fctx, "chat",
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
	versions := []frameworkCandidate{}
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
		versions = append(versions, frameworkCandidate{Label: truncateRunes(label, 60), FullText: fullText, CharCount: jsCharCount(fullText)})
	}
	preview := &frameworkPreview{ID: newUUID(), ProjectID: projectID, FrameworkID: frameworkID, Versions: versions, HadScript: original != "", base: original, stamp: stamp, revision: master.Revision, project: projectRow.Project, framework: framework, facts: facts, account: account, Expires: time.Now().Add(30 * time.Minute)}
	if err := s.stageFrameworkPreview(preview); err != nil {
		s.writeErr(w, "ERR_CONFLICT", err.Error())
		return
	}
	writeOK(w, preview)
}
