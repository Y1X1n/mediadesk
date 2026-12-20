package api

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"net/http"
	"slices"
	"strings"
	"unicode/utf8"

	"mediadesk-go/internal/ai"
	"mediadesk-go/internal/corpus"
	"mediadesk-go/internal/director"
	"mediadesk-go/internal/store"
)

type directorBoardRecord struct {
	Clips       []director.Clip        `json:"clips,omitempty"`
	Goal        string                 `json:"goal,omitempty"`
	Selected    []string               `json:"selected,omitempty"`
	Choice      string                 `json:"choice,omitempty"`
	Proposal    *director.Proposal     `json:"proposal,omitempty"`
	Confirmed   string                 `json:"confirmed,omitempty"`
	Topics      []director.TopicOption `json:"topics,omitempty"`
	Assessments []director.Assessment  `json:"assessments,omitempty"`
}
type directorBoardAction struct {
	ID    string `json:"id"`
	Label string `json:"label"`
}
type directorBoardIssue struct {
	At      string `json:"at,omitempty"`
	Message string `json:"message"`
}
type directorBoardView struct {
	Clips              []director.Clip         `json:"clips,omitempty"`
	ProjectID          string                  `json:"projectId"`
	Title              string                  `json:"title"`
	Goal               string                  `json:"goal"`
	GoalOrigin         string                  `json:"goalOrigin,omitempty"`
	Audience           string                  `json:"audience,omitempty"`
	Revision           string                  `json:"revision"`
	State              string                  `json:"state"`
	Status             string                  `json:"status"`
	Actions            []directorBoardAction   `json:"actions"`
	Materials          []directorBoardMaterial `json:"materials"`
	Beats              []directorBoardBeat     `json:"beats"`
	Issues             []directorBoardIssue    `json:"issues"`
	Rules              []director.RuleCard     `json:"rules"`
	RuleSource         string                  `json:"ruleSource"`
	LegacyDraft        string                  `json:"legacyDraft,omitempty"`
	LegacyBeats        []directorBeat          `json:"legacyBeats,omitempty"`
	RuleCount          int                     `json:"ruleCount"`
	Topics             []directorBoardJudgment `json:"topics,omitempty"`
	Assessments        []directorBoardJudgment `json:"assessments,omitempty"`
	AnalysisTarget     *ai.UtilityDestination  `json:"analysisTarget,omitempty"`
	AnalysisHint       string                  `json:"analysisHint,omitempty"`
	AnalysisNeedsSetup bool                    `json:"analysisNeedsSetup,omitempty"`
}

func readDirectorBoard(q directorQuery, id string) (directorBoardRecord, error) {
	var out directorBoardRecord
	raw, err := store.DirectorWorkspace(q, id)
	if errors.Is(err, sql.ErrNoRows) {
		return out, nil
	}
	if err == nil {
		err = json.Unmarshal(raw, &out)
	}
	return out, err
}

func boardBasis(in directorBoardInputs, r directorBoardRecord) string {
	if r.Choice != "" {
		return director.Seal(in.Inputs.Snapshot(), in.Sources, in.sourceVersions, r.Proposal, r.Assessments, r.Topics, r.Choice)
	}
	if len(r.Assessments)+len(r.Topics) > 0 {
		return director.Seal(in.Inputs.Snapshot(), in.Sources, in.sourceVersions, r.Proposal, r.Assessments, r.Topics)
	}
	return director.Seal(in.Inputs.Snapshot(), in.Sources, in.sourceVersions, r.Proposal)
}

func makeDirectorBoardView(in directorBoardInputs, r directorBoardRecord, pack director.RulePack) directorBoardView {
	v := directorBoardView{ProjectID: in.ProjectID, Title: in.title, Goal: in.Intent, GoalOrigin: in.goalOrigin, Audience: in.audience, LegacyDraft: in.doc.Draft,
		RuleSource: pack.Source.Title, RuleCount: len(pack.Rules), Materials: in.materials, Beats: []directorBoardBeat{},
		Actions: []directorBoardAction{{"set_goal", "调整目标"}}, Issues: []directorBoardIssue{}, Rules: []director.RuleCard{},
		Revision: director.Seal(boardBasis(in, r), r.Confirmed, r.Goal, in.materials, r.Clips), Clips: r.Clips,
		State: "empty", Status: "结构尚未整理"}
	for _, beat := range in.doc.Beats {
		if beat.Move != "" || beat.Quote != "" {
			v.LegacyBeats = append(v.LegacyBeats, beat)
		}
	}
	if len(r.Selected) < 8 {
		v.Actions = append(v.Actions, directorBoardAction{"add_source", "选择素材"}, directorBoardAction{"import_source", "导入作品链接或字幕"})
	}
	if len(r.Selected) > 0 {
		v.Actions = append(v.Actions, directorBoardAction{"remove_source", "移除素材"})
	}
	if corpus.Normalize(in.Intent) == "" {
		v.State, v.Status = "need_intent", "还没有可沿用的项目目标"
		v.Issues = append(v.Issues, directorBoardIssue{Message: "补一句这条内容要解决的问题即可。"})
		return v
	}
	if in.doc.structureReady() {
		v.Actions = append(v.Actions, directorBoardAction{"organize", "复核历史拆解"})
	}
	if r.Proposal == nil {
		return v
	}
	result := director.ValidateStored(in.Inputs, *r.Proposal)
	v.State = string(result.State)
	if r.Proposal.Policy == director.EvidencePolicy {
		v.Beats = directorBoardBeats(in, *r.Proposal, result)
		v.Topics, v.Assessments = directorBoardJudgments(in, r, result)
		v.Materials = slices.Clone(in.materials)
		for i, material := range v.Materials {
			if _, ok := in.Sources[material.ID]; material.URL != "" && ok {
				v.Materials[i].Status = "已有正文"
			}
		}
	}
	if result.State == director.Review || result.State == director.NeedEvidence {
		v.Actions = append(v.Actions, directorBoardAction{"clear_structure", "撤下结构"})
		for i := range v.Beats {
			v.Beats[i].Actions = director.AvailableBeatActions(*r.Proposal, v.Beats[i].ID)
		}
	} else if result.State == director.NeedsRefresh {
		for i := range v.Beats {
			b := &v.Beats[i]
			if slices.Contains(result.StaleBeats, b.ID) {
				for _, action := range director.AvailableBeatActions(*r.Proposal, b.ID) {
					if action.ID == "remove_beat" {
						b.Actions = append(b.Actions, action)
					}
				}
			}
		}
	}
	switch result.State {
	case director.Review:
		if r.Confirmed == boardBasis(in, r) {
			v.State, v.Status = "confirmed", "结构已确认"
			for i := range v.Beats {
				v.Beats[i].Status = "已确认"
			}
			v.Actions = append(v.Actions, directorBoardAction{"open_draft", "去主稿"})
		} else {
			v.Status = "结构可确认"
			v.Actions = append(v.Actions, directorBoardAction{"confirm", "确认结构"})
		}
	case director.NeedEvidence:
		v.Status = "有结构草图，证据待补"
	case director.NeedsRefresh:
		v.Status = "材料、目标或规则有变化，请重新整理"
	default:
		v.Status = "现有结构未通过规则核验"
	}
	messages := map[string]string{
		"evidence_policy_changed":      "旧结构仍保留，请按当前材料和证据规则重新整理。",
		"visual_basis_missing":         "待核画面：字幕不能证明画面中展示过什么。",
		"result_basis_missing":         "已有引文不能证明这个结果。",
		"interpretation_basis_missing": "引文可以定位，但不足以核实这个判断。",
		"topic_signal_missing":         "方向还有待核的选题信号。",
		"reference_pattern_missing":    "没有已核对的结构片段。只有标题或全文，不等于已拆解的证据。",
		"own_fact_missing":             "这个节点缺本项目可回查的事实记录。",
		"causal_basis_missing":         "已有材料不足以证明因果关系。",
		"source_changed":               "原句所在材料有更新，用到它的段落需要再看。",
		"intent_or_rules_changed":      "目标、受众或规则有变化，旧结构不能确认。",
		"quote_not_found":              "没有在原材料找到这段引文。",
		"quote_is_ambiguous":           "原句出现多次，需要明确具体位置。",
		"source_not_selected":          "结构引用了不在当前项目中的材料。",
		"platform_not_allowed":         "结构引用了当前范围之外的数据源。",
	}
	for _, issue := range result.Issues {
		message := messages[issue.Code]
		if message == "" {
			message = "存在不符合当前项目或规则的结构项。"
		}
		v.Issues = append(v.Issues, directorBoardIssue{At: issue.At, Message: message})
	}
	selected := map[string]bool{}
	for _, id := range r.Proposal.RuleIDs {
		selected[id] = true
	}
	for _, rule := range pack.Rules {
		if selected[rule.ID] {
			v.Rules = append(v.Rules, rule)
		}
	}
	return v
}

func (s *Server) handleDirectorBoard(ctx context.Context, w http.ResponseWriter, args []json.RawMessage) {
	id := argString(args, 0)
	opts := argObject(args, 1)
	action := strField(opts, "action")
	pack, err := director.Rules()
	if err != nil {
		s.writeErr(w, "ERR_DB", "无法加载编导规则包。")
		return
	}
	if action == "analyze" {
		s.analyzeDirectorBoard(ctx, w, id, strField(opts, "revision"), strField(opts, "destination"), pack, opts["explore"] == true)
		return
	}
	setup := s.AI.UtilitySetup()
	s.directorMu.Lock()
	defer s.directorMu.Unlock()
	tx, err := s.Store.DB.Begin()
	if err != nil {
		s.directorLoadError(w, err)
		return
	}
	defer tx.Rollback()
	record, err := readDirectorBoard(tx, id)
	if err != nil {
		s.directorLoadError(w, err)
		return
	}
	in, err := s.readDirectorBoardInputs(tx, id, record, pack)
	if err != nil {
		s.directorLoadError(w, err)
		return
	}
	view := makeDirectorBoardView(in, record, pack)
	if action == "" {
		s.writeDirectorBoardView(w, in, record, pack, setup)
		return
	}
	if strField(opts, "revision") != view.Revision {
		s.writeErr(w, "ERR_CONFLICT", "项目或素材已更新，请重新载入编导工作台。")
		return
	}
	switch action {
	case "read_source":
		sourceID := strField(opts, "sourceId")
		source, exists := in.Sources[sourceID]
		if !exists || !slices.Contains(record.Selected, sourceID) || source.ProjectID != id || source.Text == "" {
			s.writeErr(w, "ERR_NOT_FOUND", "未找到当前项目已选择的有效正文。")
			return
		}
		writeOK(w, map[string]string{"text": source.Text})
		return
	case "save_clip", "delete_clip", "earlier_clip", "later_clip":
		clip := director.Clip{ID: strField(opts, "clipId"), Kind: strField(opts, "kind"), Source: strField(opts, "source"), Text: strField(opts, "text"), Anchor: strField(opts, "anchor")}
		record.Clips, err = director.EditNotebook(record.Clips, action, clip, newUUID())
		if err != nil {
			s.writeErr(w, "ERR_INVALID_ARGUMENT", err.Error())
			return
		}
	case "set_goal":
		goal := corpus.Normalize(strField(opts, "goal"))
		if goal == "" || utf8.RuneCountInString(goal) > 300 {
			s.writeErr(w, "ERR_INVALID_ARGUMENT", "请输入不超过 300 字的编导目标。")
			return
		}
		if goal == corpus.Normalize(in.Intent) {
			s.writeDirectorBoardView(w, in, record, pack, setup)
			return
		}
		record.Goal = goal
		record.Confirmed = ""
		in.Intent, in.goalOrigin = goal, "编导目标"
	case "organize":
		if strings.TrimSpace(in.Intent) == "" {
			s.writeErr(w, "ERR_INVALID_ARGUMENT", "先确定这条内容要解决的问题。")
			return
		}
		if !in.doc.structureReady() {
			s.writeErr(w, "ERR_INVALID_ARGUMENT", "没有已确认的历史拆解，请选择对标并使用在线模型分析。")
			return
		}
		p := reviewLegacyOutline(in)
		if record.Proposal == nil || director.Seal(record.Proposal) != director.Seal(p) {
			record.Confirmed = ""
		}
		record.Proposal = &p
		record.Choice = ""
		record.Assessments, record.Topics = nil, nil
	case "import_source":
		before := boardBasis(in, record)
		if err := importBoardSource(tx, opts, &record, in); err != nil {
			s.writeErr(w, "ERR_INVALID_ARGUMENT", err.Error())
			return
		}
		in, err = s.readDirectorBoardInputs(tx, id, record, pack)
		if err != nil {
			s.directorLoadError(w, err)
			return
		}
		if boardBasis(in, record) != before {
			record.Confirmed = ""
		}
	case "add_source", "remove_source":
		key := strField(opts, "sourceId")
		if action == "add_source" {
			if len(record.Selected) >= 8 {
				s.writeErr(w, "ERR_INVALID_ARGUMENT", "当前项目最多另选 8 条素材。")
				return
			}
			m, _, _, err := readBoardMaterial(tx, key)
			if errors.Is(err, sql.ErrNoRows) {
				s.writeErr(w, "ERR_NOT_FOUND", "这条素材已不可选，请重新查找。")
				return
			}
			if err != nil {
				s.directorLoadError(w, err)
				return
			}
			for _, item := range in.materials {
				if item.ID == key || item.URL != "" && corpus.Key(item.URL) == corpus.Key(m.URL) {
					s.writeErr(w, "ERR_INVALID_ARGUMENT", "这条素材已经在当前项目。")
					return
				}
			}
			record.Selected = append(record.Selected, key)
		} else {
			pos := slices.Index(record.Selected, key)
			if pos < 0 {
				s.writeErr(w, "ERR_INVALID_ARGUMENT", "只能移除在编导内另选的素材。")
				return
			}
			record.Selected = slices.Delete(record.Selected, pos, pos+1)
		}
		record.Confirmed = ""
		in, err = s.readDirectorBoardInputs(tx, id, record, pack)
		if err != nil {
			s.directorLoadError(w, err)
			return
		}
	case "clear_structure":
		record.Choice = ""
		record.Proposal, record.Assessments, record.Topics, record.Confirmed = nil, nil, nil, ""
	case "choose_topic":
		key := strField(opts, "topicId")
		if view.State != "confirmed" && view.State != string(director.Review) && view.State != string(director.NeedEvidence) ||
			key == "" || !slices.ContainsFunc(view.Topics, func(t directorBoardJudgment) bool { return t.Key == key }) {
			s.writeErr(w, "ERR_INVALID_ARGUMENT", "选题依据已变化，请重新核对方向。")
			return
		}
		if record.Choice != key {
			record.Choice, record.Confirmed = key, ""
		}
	case "move_up", "move_down", "remove_beat":
		beatID := strField(opts, "sourceId")
		editable := view.State == string(director.Review) || view.State == string(director.NeedEvidence) || view.State == "confirmed"
		if view.State == string(director.NeedsRefresh) && action == "remove_beat" {
			for _, b := range view.Beats {
				if b.ID == beatID && slices.ContainsFunc(b.Actions, func(a director.BeatAction) bool { return a.ID == action }) {
					editable = true
					break
				}
			}
		}
		if record.Proposal == nil || !editable {
			s.writeErr(w, "ERR_INVALID_ARGUMENT", "当前结构不能编辑，请先核对材料。")
			return
		}
		plan, ok := director.EditBeat(*record.Proposal, beatID, action)
		if !ok {
			s.writeErr(w, "ERR_INVALID_ARGUMENT", "这个调整会破坏段落依赖。")
			return
		}
		record.Proposal, record.Confirmed = &plan, ""
	case "open_draft":
		if view.State != "confirmed" {
			s.writeErr(w, "ERR_INVALID_ARGUMENT", "请先确认当前结构。")
			return
		}
		s.writeDirectorBoardView(w, in, record, pack, setup)
		return
	case "confirm":
		if view.State != string(director.Review) {
			s.writeErr(w, "ERR_INVALID_ARGUMENT", "当前结构尚不能确认，请先核对证据和版本。")
			return
		}
		record.Confirmed = boardBasis(in, record)
	default:
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "未知编导操作。")
		return
	}
	err = saveDirectorBoardRecord(tx, in, record, action == "organize" || action == "confirm" || action == "move_up" || action == "move_down" || action == "remove_beat")
	if err == nil {
		err = tx.Commit()
	}
	if err != nil {
		s.writeErr(w, "ERR_DB", "保存编导结构失败，旧结构未覆盖。")
		return
	}
	s.Broadcast("director", struct{}{})
	s.writeDirectorBoardView(w, in, record, pack, setup)
}

// Save evidence metadata only when the current material actually resolves it.
func persistBoardSpans(tx *sql.Tx, in directorBoardInputs, proposal *director.Proposal) error {
	if proposal == nil {
		return nil
	}
	review := director.ValidateStored(in.Inputs, *proposal)
	if review.State != director.Review && review.State != director.NeedEvidence {
		return nil
	}
	spans := make([]store.DirectorSpan, 0, len(review.Anchors))
	for _, e := range proposal.Evidence {
		if a, ok := review.Anchors[e.ID]; ok {
			spans = append(spans, store.DirectorSpan{EvidenceID: e.ID, SourceID: e.SourceID, SourceRevision: e.Revision, Role: string(e.Role),
				ExcerptHash: director.Seal(a.Match), StartMS: a.StartMS, EndMS: a.EndMS, Paragraph: a.Paragraph})
		}
	}
	return store.SaveDirectorSpans(tx, in.ProjectID, director.Seal(proposal), spans)
}
func (s *Server) writeDirectorBoardView(w http.ResponseWriter, in directorBoardInputs, record directorBoardRecord, pack director.RulePack, setup ai.UtilitySetup) {
	view := makeDirectorBoardView(in, record, pack)
	switch {
	case in.Intent == "":
	case !hasAnalyzableReference(in):
		view.AnalysisHint = "在「素材」里选择有正文的对标，或导入作品链接和字幕。只有标题还不能分析。"
	case setup.Target == nil:
		view.AnalysisNeedsSetup = true
		view.AnalysisHint = setup.Hint
	default:
		view.AnalysisTarget = setup.Target
		view.Actions = append(view.Actions, directorBoardAction{"analyze", "分析对标与结构"})
	}
	writeOK(w, view)
}

func saveDirectorBoardRecord(tx *sql.Tx, in directorBoardInputs, record directorBoardRecord, persist bool) error {
	raw, err := json.Marshal(record)
	if err == nil {
		err = store.SaveDirectorWorkspace(tx, in.ProjectID, raw)
	}
	if err == nil && persist {
		err = persistBoardSpans(tx, in, record.Proposal)
	}
	return err
}

type directorBoardJudgment struct {
	Lens     string                  `json:"lens,omitempty"`
	Key      string                  `json:"key,omitempty"`
	Chosen   bool                    `json:"chosen,omitempty"`
	Opening  string                  `json:"opening,omitempty"`
	Approach string                  `json:"approach,omitempty"`
	NeedsOwn string                  `json:"needsOwn,omitempty"`
	Title    string                  `json:"title"`
	Context  string                  `json:"context,omitempty"`
	Decision string                  `json:"decision"`
	Reason   string                  `json:"reason,omitempty"`
	Evidence []directorBoardEvidence `json:"evidence"`
}

func directorBoardJudgments(in directorBoardInputs, record directorBoardRecord, review director.ReviewResult) ([]directorBoardJudgment, []directorBoardJudgment) {
	used := map[string]director.Assessment{}
	for _, a := range record.Assessments {
		used[a.SourceID] = a
	}
	items := make(map[string]directorBoardMaterial, len(in.materials))
	for _, m := range in.materials {
		items[m.ID] = m
	}
	byID := make(map[string]director.Evidence, len(record.Proposal.Evidence))
	for _, e := range record.Proposal.Evidence {
		byID[e.ID] = e
	}
	anchor := func(ids []string) []directorBoardEvidence {
		result := []directorBoardEvidence{}
		for _, id := range ids {
			if a, ok := review.Anchors[id]; ok {
				m := items[byID[id].SourceID]
				result = append(result, newDirectorBoardEvidence(m, a))
			}
		}
		return result
	}
	topics, assessments := []directorBoardJudgment{}, []directorBoardJudgment{}
	if review.State == director.Review || review.State == director.NeedEvidence || review.State == director.NeedsRefresh {
		for _, t := range record.Topics {
			if evidence := anchor(t.EvidenceIDs); len(evidence) == len(t.EvidenceIDs) {
				key := director.Seal(t)
				status := "备选方向"
				if len(topics) == 0 {
					status = "主推方向"
				}
				if review.State == director.NeedsRefresh {
					key, status = "", "待复核"
				}
				topics = append(topics, directorBoardJudgment{Lens: t.Lens, Key: key, Chosen: key != "" && record.Choice == key, Title: t.Question, Context: t.Audience, Decision: status, Reason: "待核线索：" + t.Reason, Evidence: evidence, Opening: t.Opening, Approach: t.Approach, NeedsOwn: t.NeedsOwn})
			}
		}
	}
	textReferences := map[string]bool{}
	if review.State == director.Review {
		usedPatterns := map[string]bool{}
		for _, beat := range record.Proposal.Beats {
			usedPatterns[beat.PatternID] = true
		}
		for _, pattern := range record.Proposal.Patterns {
			if !usedPatterns[pattern.ID] {
				continue
			}
			for _, id := range pattern.AnchorIDs {
				if _, ok := review.Anchors[id]; ok {
					textReferences[byID[id].SourceID] = true
				}
			}
		}
	}
	for _, m := range in.materials {
		if m.URL == "" {
			continue
		}
		j := directorBoardJudgment{Title: m.Title, Decision: "待证", Reason: m.Status, Evidence: []directorBoardEvidence{}}
		if c, ok := used[m.ID]; ok {
			if e := anchor(c.EvidenceIDs); len(e) == len(c.EvidenceIDs) {
				j.Evidence = e
				switch {
				case c.Decision == "exclude":
					j.Decision, j.Reason = "建议不采用", "取舍理由待核："+c.Reason
				case textReferences[m.ID]:
					j.Decision, j.Reason = "可参考文字", "文字片段可回查；画面、效果及因果未核验。"
				default:
					j.Reason = "引文可回查，不能据此确认手法、画面或效果。"
				}
			}
		}
		assessments = append(assessments, j)
	}
	return topics, assessments
}
