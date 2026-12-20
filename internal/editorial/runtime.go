package editorial

import (
	"errors"
	"fmt"
	"mediadesk-go/internal/workflow"
	"slices"
	"strings"
	"time"
)

func (r *Run) change(state, note, usage string) {
	r.Revision++
	r.State = state
	r.UpdatedAt = now()
	if state != "running" {
		r.Until = ""
	}
	r.Log = append(r.Log, Entry{r.UpdatedAt, r.StepID, state, r.Executor, note, usage})
	switch state {
	case "queued":
		r.Actions = []string{"claim", "pause", "transfer", "cancel"}
	case "running":
		r.Actions = []string{"submit", "pause", "transfer", "cancel"}
	case "paused", "blocked", "failed":
		r.Actions = []string{"resume", "transfer", "cancel"}
	case "waiting_decision":
		r.Actions = []string{"continue", "cancel"}
		if r.Flow.ID == "A" {
			r.Actions = []string{"decide", "cancel"}
		}
	default:
		r.Actions = []string{}
	}
}
func (s *Service) executor(r *Run, in Input) error {
	if in.Executor == "" {
		in.Executor = "human"
	}
	if len(in.Executor) > 60 || clean(in.Executor) == "" {
		return errors.New("请选择执行者")
	}
	if in.Executor == "writer" {
		target := s.AI.WriterSetup().Target
		if target == nil || target.Proof != in.Proof || !in.Confirmed {
			return errors.New("请重新核对接收方与调用范围")
		}
	}
	if in.AutoRun {
		if !in.Confirmed || !slices.Contains(s.available(), in.Executor) {
			return invalid("请确认本机执行者已安装并授权本次运行")
		}
	}
	r.AutoRun = in.AutoRun
	r.Executor = in.Executor
	r.Proof = in.Proof
	return nil
}
func (s *Service) gather(t *Track, r *Run) {
	items, coverage, board := s.research(t)
	r.Baselines = board.Accounts
	r.Snapshot = map[string]Source{}
	r.Issues = []string{}
	r.Batches = nil
	r.Sources = []string{}
	r.Hashes = map[string]string{}
	if r.ResearchIDs != nil {
		eligible := materialMap(items)
		items = nil
		keys := map[string]bool{}
		for _, key := range r.ResearchIDs {
			m, ok := eligible[key]
			base := strings.TrimPrefix(key, "popular:")
			if !ok || keys[base] {
				r.Issues = []string{"材料已重复或不在当前研究范围，请重新选择"}
				r.Baselines = nil
				return
			}
			keys[base] = true
			items = append(items, m)
		}
		r.Baselines = slices.DeleteFunc(slices.Clone(board.Accounts), func(a ResearchAccount) bool {
			return !slices.ContainsFunc(items, func(m Source) bool { return m.AccountID == a.ID })
		})
	} else {
		items = uniqueResearch(items)
	}
	var boardRanks Collection
	if slices.ContainsFunc(items, func(m Source) bool { return strings.HasPrefix(m.ID, "news:") && m.Platform == "douyin" }) {
		if err := s.addRanks(&boardRanks, items); err != nil {
			r.Issues = append(r.Issues, "热榜变化暂不可用")
		}
	}
	for i, k := range categories {
		if msg := coverage[k]; msg != "" && r.ResearchIDs == nil {
			r.Issues = append(r.Issues, []string{"行业热点", "账号作品", "爆款视频"}[i]+" · "+msg)
		}
		rows := items
		if r.ResearchIDs == nil {
			rows = balancedSources(items, k)
		}
		for _, m := range rows {
			if m.Kind != k {
				continue
			}
			if rank, ok := boardRanks.Ranks[m.ID]; ok {
				m.Metric = fmt.Sprintf("抖音热榜第 %d 名，榜单采集时间", rank.Position)
				if len(rank.History) > 1 {
					prev := rank.History[len(rank.History)-2]
					if prev == 0 {
						m.Metric += "，上次未上榜"
					} else {
						m.Metric += fmt.Sprintf("，上次第 %d 名", prev)
					}
				}
			}
			r.Sources = append(r.Sources, m.ID)
			r.Hashes[m.ID] = hash(m)
			r.Snapshot[m.ID] = m
		}
	}
}
func (s *Service) start(t *Track, in Input, decide bool) (*Run, error) {
	f, ok := workflow.Lookup(in.FlowID)
	if !ok {
		return nil, errors.New("请选择流程")
	}
	if len(in.Text) > 10000 || len(in.Works) > 12 {
		return nil, errors.New("请缩短要求或减少参考作品")
	}
	if in.Stop != "" && in.Stop != "idea" && in.Stop != "outline" {
		return nil, errors.New("未知停止点")
	}
	if decide && (f.ID != "C" && f.ID != "D" || !in.Confirmed) {
		return nil, errors.New("请先明确确认原创或参考再创作选题")
	}
	if !decide && in.TopicID != "" && in.ProjectID == "" && (f.ID == "C" || f.ID == "D" || f.ID == "E") {
		return nil, errors.New("请先确认选题")
	}
	commission, err := t.commission(in, decide)
	if err != nil {
		return nil, err
	}
	if commission != nil {
		in.Brief = &commission.Brief
	}
	guides, err := t.snapshotGuides(f, in)
	if err != nil {
		return nil, err
	}
	r := &Run{library: t.library, Guides: guides, ID: id(), Flow: f, Profile: t.Profile, Stop: in.Stop, Request: in.Text, CreatedAt: now(), StepID: f.Steps[0].ID, Outputs: map[string]Output{}, Hashes: map[string]string{}, Sources: []string{}, Works: []string{}, Methods: []Method{}, Issues: []string{}}
	if in.CallLimit < 0 || in.CallLimit > 20 || in.CallLimit == 1 {
		return nil, invalid("请选择 2 至 20 次调用上限")
	}
	r.CallLimit = in.CallLimit
	r.Commission = commission
	r.planPractice()
	if err := s.executor(r, in); err != nil {
		return nil, err
	}
	if in.FlowID == "B" || in.FlowID == "D" {
		if len(in.Works) == 0 {
			return nil, errors.New("请选择已认可的作品")
		}
		all := materialMap(t.Materials)
		for _, key := range in.Works {
			m, ok := all[key]
			if !ok || !m.Approved || clean(m.Text) == "" || slices.Contains(r.Works, key) {
				return nil, errors.New("参考作品缺正文、重复或尚未认可")
			}
			r.Works = append(r.Works, key)
			r.Hashes[key] = hash(m)
		}
	}
	if in.ResearchIDs != nil {
		if len(in.ResearchIDs) == 0 || f.ID != "A" || in.Refresh {
			return nil, invalid("指定材料研究需要已入库的材料，请先完成抓取")
		}
		r.ResearchIDs = slices.Clone(in.ResearchIDs)
	}
	state := "queued"
	switch f.ID {
	case "A":
		s.gather(t, r)
		if r.ResearchIDs != nil && len(r.Sources) != len(r.ResearchIDs) {
			return nil, invalid("材料已重复或不在当前研究范围，请重新选择")
		}
		r.Methods, err = t.chooseMethods(in, r.Sources)
		if err != nil {
			return nil, err
		}
		if len(r.Sources) == 0 {
			state = "blocked"
		}
	case "C", "D", "E":
		if !in.Confirmed {
			return nil, errors.New("请先确认选题或修改范围")
		}
		if err := t.prepareMatch(r, in); err != nil {
			return nil, err
		}
		if err := r.planProduction(in); err != nil {
			return nil, err
		}
		if !decide && t.project(in.ProjectID) == nil {
			return nil, errors.New("请先在页面确认选题")
		}
		v, err := s.bind(t, in)
		if err != nil {
			return nil, err
		}
		r.TopicID = v.ID
		r.ProjectID = v.ProjectID
		r.ParentID = v.Report
		r.Sources = slices.DeleteFunc(slices.Clone(v.Sources), func(id string) bool { return strings.HasPrefix(id, "comment:") })
		if report := t.findRun(v.Report); report != nil {
			for _, k := range r.Sources {
				if !slices.Contains(r.Works, k) {
					r.Hashes[k] = report.Hashes[k]
				}
			}
		}
		for _, other := range t.Runs {
			if other.ProjectID == v.ProjectID && other.State != "cancelled" {
				if decide {
					return other, nil
				}
				if other.State != "completed" && in.Action != "restart" {
					return nil, errors.New("当前项目已有运行，请先接手或结束")
				}
				if other.State != "completed" {
					other.change("cancelled", "重新构思", "")
					delete(t.Leases, other.ID)
				}
				break
			}
		}
		var m Manuscript
		if t.pending == nil || t.pending.Insert == nil {
			m, err = s.Projects.Manuscript(r.ProjectID)
			if err != nil {
				return nil, err
			}
		}
		r.Base = hash(m.Text)
		if f.ID == "E" {
			if m.Revision != in.Base {
				return nil, conflict
			}
			n := len([]rune(m.Text))
			if in.End == 0 {
				in.End = n
			}
			if in.Start < 0 || in.End > n || in.Start >= in.End || clean(in.Text) == "" {
				return nil, errors.New("请指定修改目标和原文范围")
			}
			r.Start = in.Start
			r.End = in.End
		}
	}
	if in.RefreshComments || in.Kind == "comments" {
		return nil, errors.New("此来源已停用，请重新选择研究范围")
	}
	if f.ID == "A" && in.Refresh {

		if !in.Confirmed || !slices.Contains(t.Profile.Platforms, "douyin") {
			return nil, errors.New("请确认同步范围")
		}
		r.Collecting = true
		state = "queued"
	}
	if err := s.validateReviewer(r); err != nil {
		return nil, err
	}
	r.change(state, "发起流程", "")
	if r.Collecting {
		r.Actions = []string{"cancel"}
		r.Issues = []string{"正在更新所选来源"}
	}
	t.Runs = append([]*Run{r}, t.Runs...)
	return r, nil
}
func (s *Service) advance(t *Track, r *Run, op string, in Input, external bool) (string, error) {
	if op == "control" {
		action := in.Action
		if external && action != "fail" && action != "block" && action != "pause" {
			return "", errors.New("请由用户执行此操作")
		}
		if action == "fail" || action == "block" || external {
			if in.LeaseID == "" || in.LeaseID != t.Leases[r.ID] || r.State != "running" {
				return "", conflict
			}
		} else if !slices.Contains(r.Actions, action) {
			return "", errors.New("当前状态不允许执行此操作")
		}
		state := "queued"
		note := in.Text
		switch action {
		case "block", "fail":
			state = "failed"
			if action == "block" {
				state = "blocked"
			}
			r.Issues = []string{note}
		case "cancel":
			r.Collecting = false
			state = "cancelled"
		case "pause":
			state = "paused"
		case "continue":
			if r.StepID == "idea" {
				v := r.Outputs["idea"]
				if in.Choice < 0 || in.Choice >= len(v.Ideas) {
					return "", errors.New("请选择构思")
				}
				v.Choice = in.Choice
				r.Outputs["idea"] = v
				r.selectIdea()
			}
			r.Index++
			r.StepID = r.Flow.Steps[r.Index].ID
			r.Stop = ""
		case "resume", "transfer":
			if r.Flow.ID == "A" && r.StepID == "research" && (r.State == "blocked" || len(r.Sources) == 0) {
				s.gather(t, r)
				if len(r.Sources) == 0 {
					state = "blocked"
				}
			}
		default:
			return "", errors.New("未知操作")
		}
		if state == "queued" && in.Executor != "" {
			if err := s.executor(r, in); err != nil {
				return "", err
			}
			if err := t.handoff(r, in); err != nil {
				return "", err
			}
			if r.Reviewer != "" {
				if r.reviewing() {
					if r.Author == "writer" && r.Executor != "writer" {
						return "", invalid("在线模型审稿时请保留原授权或重新发起")
					}
					if r.StepID == "audit" && r.Flow.Version >= 6 && r.Executor != r.Reviewer {
						r.Index--
						r.StepID = "listen"
						delete(r.Outputs, "listen")
					}
					r.Reviewer = r.Executor
				} else {
					if in.Confirmed && in.Reviewer != "" && r.Executor != "writer" && in.Reviewer != "writer" && len(in.Reviewer) <= 60 {
						r.Reviewer = in.Reviewer
					} else if r.Reviewer == r.Author || r.Reviewer == "writer" {
						r.Reviewer = r.Executor
					}
					r.Author = r.Executor
				}
			}
		}
		if state == "queued" && r.AutoRun {
			if !in.Confirmed || !in.AutoRun || in.Executor != r.Executor {
				return "", invalid("请确认本次自动执行")
			}
			if err := s.validateReviewer(r); err != nil {
				return "", err
			}
		}
		if state == "queued" && r.State == "failed" {
			r.Issues = []string{}
		}
		if state == "queued" && r.automatic() && r.Flow.ID == "A" && in.CallLimit > 0 {
			if in.CallLimit < 2 || in.CallLimit > 20 {
				return "", invalid("请选择 2 至 20 次调用上限")
			}
			r.CallLimit = in.CallLimit
		}
		if state == "queued" && r.Executor == "writer" && (!in.Confirmed || in.Proof != r.Proof) {
			return "", errors.New("请重新确认调用范围")
		}
		delete(t.Leases, r.ID)
		r.change(state, note, in.Usage)
		return "", nil
	}
	if in.StepID != r.StepID || in.Executor != r.Executor {
		return "", conflict
	}
	if op == "claim" {
		if r.State != "queued" || r.Collecting || r.AutoRun && !in.internalStep {
			return "", conflict
		}
		if len(in.FocusSources) > 0 {
			if r.ResearchIDs != nil {
				return "", invalid("已指定研究材料，不可重新取样")
			}
			if external || len(r.Batches) > 0 || r.Executor == "writer" || r.StepID != "research" || r.Flow.ID != "A" || !in.Confirmed || hash(r.Profile) != hash(t.Profile) {
				return "", invalid("只可在领取本赛道研究任务时指定要精读的材料")
			}
			items, _ := s.collect(t)
			if err := r.prioritize(items, in.FocusSources); err != nil {
				return "", err
			}
		}
		lease := id()
		t.Leases[r.ID] = lease
		r.Until = time.Now().Add(15 * time.Minute).Format(time.RFC3339)
		r.change("running", "领取步骤", "")
		return lease, nil
	}
	if r.State != "running" || in.LeaseID == "" || in.LeaseID != t.Leases[r.ID] {
		return "", conflict
	}
	if r.Executor != "human" || r.Reviewer != "" {
		if _, err := s.task(t, r, in.LeaseID); err != nil {
			return "", err
		}
	}
	if err := s.accept(t, r, in.Output); err != nil {
		return "", err
	}
	delete(t.Leases, r.ID)
	r.change("completed", "已提交", in.Usage)
	if r.StepID == "audit" && in.Output.Audit.Verdict == "return" {
		r.sendBack(*in.Output.Audit)
		return "", nil
	}
	switch {
	case r.StepID == "topics" && len(in.Output.Topics) > 0 || r.StepID == r.Stop:
		r.change("waiting_decision", "等待选择", "")
	case r.Index+1 < len(r.Flow.Steps):
		if r.StepID == "idea" {
			r.selectIdea()
		}
		r.Index++
		r.StepID = r.Flow.Steps[r.Index].ID
		if r.StepID == "listen" || r.StepID == "audit" && r.Flow.Version < 6 {
			r.Author = r.Executor
			r.AutoAuthor = r.AutoRun
			r.Executor = r.Reviewer
			if r.Executor == "human" {
				r.AutoRun = false
			}
		}
		r.change("queued", "", "")
	}
	return "", nil
}
func (s *Service) accept(t *Track, r *Run, o Output) error {
	missing := errors.New("请按当前步骤补全内容")
	out := Output{}
	switch r.StepID {
	case "evidence", "judgment", "form":
		prep, err := s.acceptPreparation(t, r, o)
		if err != nil {
			return err
		}
		out = prep
	case "listen":
		if err := r.acceptListening(o); err != nil {
			return err
		}
		out.Listening = o.Listening
	case "audit":
		if err := s.acceptAudit(r, o); err != nil {
			return err
		}
		out.Audit = o.Audit
	case "match":
		if err := t.acceptMatch(r, o); err != nil {
			return err
		}
		out.Text = o.Text
		out.Selection = o.Selection
	case "analysis":
		if clean(o.Text) == "" {
			return missing
		}
		if err := t.checkTranscript(r, o.Text); err != nil {
			return err
		}
		out.Text = o.Text
	case "research":
		if clean(o.Text) == "" {
			return missing
		}
		if r.requiresDetail() && o.Findings == nil {
			return invalid("请分别交付材料观察和编导追问，没有可用发现时提交空列表")
		}
		if err := s.checkFindings(t, r, o.Findings); err != nil {
			return err
		}
		out.Text = o.Text
		out.Findings = o.Findings
	case "topics":
		if o.Topics == nil || len(o.Topics) > 30 || len(o.Topics) == 0 && clean(o.Text) == "" {
			return missing
		}
		for _, v := range o.Topics {
			if clean(v.Title) == "" || clean(v.Angle) == "" || clean(v.Reason) == "" || clean(v.Business) == "" || len(v.Sources) == 0 || len([]rune(v.Title)) > 180 {
				return missing
			}
			for _, key := range v.Sources {
				if commentID(key) || !slices.Contains(r.Sources, key) {
					return errors.New("请引用本次研究中实际使用的材料")
				}
			}
			if err := r.checkTopic(v); err != nil {
				return err
			}
			v.ID = id()
			v.CreatedAt = now()
			v.Report = r.ID
			v.ProjectID = ""
			v.Alternate = ""
			v.Saved = false
			out.Topics = append(out.Topics, v)
		}
		out.Text = o.Text
		if len(out.Topics) > 0 {
			t.Topics = append(slices.Clone(out.Topics), t.Topics...)
		}
	case "method":
		if reason := clean(o.SkipReason); reason != "" {
			if clean(o.Title) != "" || len(o.Quotes) > 0 || len(reason) > 3000 {
				return errors.New("仅保留拆解时请单独填写原因")
			}
			out.SkipReason = reason
			break
		}
		if clean(o.Title) == "" || clean(o.Text) == "" || len(o.Quotes) != len(r.Works) || len(o.Title) > 540 || len(o.Text) > 16000 || len(o.Fit)+len(o.Avoid) > 6000 {
			return missing
		}
		items := materialMap(t.Materials)
		for _, key := range r.Works {
			m := items[key]
			if !m.Approved || hash(m) != r.Hashes[key] || !slices.ContainsFunc(o.Quotes, func(q Quote) bool { return q.ID == key && clean(q.Text) != "" && strings.Contains(m.Text, q.Text) }) {
				return errors.New("每篇认可作品需要一个可核对的连续原句")
			}
		}
		if r.Flow.Version >= 2 && (clean(o.Fit) == "" || clean(o.Avoid) == "") {
			return errors.New("请补充方法的适用场景和不适用的情况")
		}
		if err := o.validateStudy(); err != nil {
			return err
		}
		out = Output{Study: o.Study, Title: clean(o.Title), Text: clean(o.Text), Quotes: o.Quotes, Fit: clean(o.Fit), Avoid: clean(o.Avoid)}
		r.LearnedID = t.proposeMethod(r.ID, out)
	case "idea", "outline":
		parts := o.Ideas
		if r.StepID == "outline" {
			parts = o.Parts
			out.Parts = parts
		} else {
			if o.Choice < 0 || o.Choice >= len(parts) {
				return missing
			}
			if r.Reviewer != "" {
				if len(parts) < 2 || !filled(o.Check) || !bounded(o.Check) || canonical(parts[0].Detail) == canonical(parts[1].Detail) {
					return invalid("请比较两个不同且可行的构思，说明选择依据")
				}
				out.Check = o.Check
			}
			out.Ideas = parts
			out.Choice = o.Choice
		}
		if len(parts) == 0 || len(parts) > 100 {
			return missing
		}
		for _, v := range parts {
			if err := r.checkPart(v); err != nil {
				return err
			}
			if clean(v.Title) == "" || clean(v.Detail) == "" {
				return missing
			}
			for _, key := range v.Sources {
				if _, ok := r.Hashes[key]; !ok || commentID(key) {
					return fmt.Errorf("段落材料不属于当前任务")
				}
			}
		}
	case "draft", "revise":
		if clean(o.Text) == "" || len(o.Text) > 500000 || r.Executor != "human" && clean(o.Check) == "" {
			return missing
		}
		m, err := s.Projects.Manuscript(r.ProjectID)
		if err != nil {
			return err
		}
		if hash(m.Text) != r.Base {
			return conflict
		}
		if r.Reviewer != "" {
			if o.Audit != nil || o.Listening != nil || o.Review != nil || clean(o.Check) == "" || clean(o.Check) == clean(r.Outputs["match"].Text) {
				return invalid("只提交正文与本次写作说明，审稿另行领取，不能复制匹配理由")
			}
		} else if err := r.checkReview(o); err != nil {
			return err
		}
		out.Review = o.Review
		out.Uses, err = r.validatedUses(o)
		if err != nil {
			return err
		}
		body := o.Text
		if r.Flow.ID == "E" {
			text := []rune(m.Text)
			body = string(text[:r.Start]) + body + string(text[r.End:])
		}
		if r.Reviewer != "" {
			out.Text = body
		} else {
			r.Candidate, err = s.Projects.Candidate(r.ProjectID, body, "候选 · "+r.Flow.Name)
		}
		if err != nil {
			return err
		}
		out.Check = o.Check
	default:
		if clean(o.Text) == "" {
			return missing
		}
		out.Text = o.Text
	}
	r.Outputs[r.StepID] = out
	return nil
}
