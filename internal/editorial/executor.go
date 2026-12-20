package editorial

import (
	"context"
	"encoding/json"
	"errors"
	"slices"
	"strings"
	"time"

	"mediadesk-go/internal/workflow"
)

type Task struct {
	ManualNotes map[string]Output `json:"manualNotes,omitempty"`
	Accounts    []ResearchAccount `json:"accounts,omitempty"`
	Packet      *ReviewPacket     `json:"packet,omitempty"`
	Rework      *Return           `json:"rework,omitempty"`
	Notes       []string          `json:"notes,omitempty"`
	Library     *MatchLibrary     `json:"library,omitempty"`
	Practice    *Practice         `json:"practice,omitempty"`
	Commission  *Commission       `json:"commission,omitempty"`
	Guides      []Guide           `json:"guides"`
	Result
	Step       workflow.Step     `json:"step"`
	Profile    Profile           `json:"profile"`
	Request    string            `json:"request"`
	Topic      *Topic            `json:"topic,omitempty"`
	Materials  []Source          `json:"materials"`
	Methods    []Method          `json:"methods"`
	Outputs    map[string]Output `json:"outputs"`
	Manuscript string            `json:"manuscript,omitempty"`
	Selection  string            `json:"selection,omitempty"`
	Rules      string            `json:"rules"`
}

func summary(t *Track, r *Run) Result {
	return Result{TrackID: t.Profile.ID, RunID: r.ID, ProjectID: r.ProjectID, TopicID: r.TopicID, State: r.State, Revision: r.Revision, StepID: r.StepID, Actions: r.Actions, Issues: r.Issues, Candidate: r.Candidate}
}
func (s *Service) Read(in Input, external bool) (any, error) {
	if in.TrackID == "" {
		return s.tracks()
	}
	t, err := s.load(in.TrackID)
	if err != nil {
		return nil, err
	}
	if in.RunID == "" {
		rows := []Result{}
		for _, r := range t.Runs {
			if !external || !r.AutoRun && r.Executor == in.Executor && in.Executor != "" && r.Executor != "human" && r.Executor != "writer" {
				rows = append(rows, summary(t, r))
			}
		}
		return map[string]any{"revision": t.Revision, "trackId": in.TrackID, "runs": rows, "allowResearch": t.Profile.AllowMCP}, nil
	}
	r := t.findRun(in.RunID)
	if r == nil || external && (r.AutoRun || in.Executor != r.Executor || in.Executor == "human" || in.Executor == "writer") {
		return nil, errors.New("找不到已分配给当前执行者的任务")
	}
	if !external && in.Action != "task" {
		return r, nil
	}
	if in.LeaseID == "" {
		return summary(t, r), nil
	}
	return s.task(t, r, in.LeaseID)
}
func (s *Service) task(t *Track, r *Run, lease string) (Task, error) {
	var task Task
	if lease == "" || t.Leases[r.ID] != lease || r.State != "running" || hash(t.Profile) != hash(r.Profile) {
		return task, conflict
	}
	task = Task{Guides: r.Guides[r.StepID], Result: summary(t, r), Step: r.Flow.Steps[r.Index], Profile: r.Profile, Request: r.Request, Topic: t.findTopic(r.TopicID), Methods: r.stepMethods(r.StepID), Outputs: r.Outputs, Rules: workflow.EditorialRules, Materials: []Source{}}
	if r.StepID == "match" && r.Matching != nil {
		if r.Matching.Shared {
			if err := s.sharedMethods(t); err != nil {
				return Task{}, err
			}
		}
		task.Library = t.matchLibrary(r)
	}
	if len(r.ManualNotes) > 0 && !r.reviewing() {
		task.ManualNotes = r.ManualNotes
		task.Rules += " 尊重 manualNotes 中人工已确定的切口、构思和结构，在此基础上补齐研读与复核。"
	}
	if p, ok := r.Practice[r.StepID]; ok {
		task.Practice = &p
	}
	if r.Commission != nil && task.Topic != nil {
		task.Commission = activeCommission(r.Commission)
		topic := *task.Topic
		topic.Angle = r.Commission.Angle
		topic.Alternate = ""
		topic.Brief = nil
		task.Topic = &topic
	}
	if task.Topic != nil {
		topic := *task.Topic
		topic.Sources = stripComments(topic.Sources)
		task.Topic = &topic
	}
	lookup, accounts := s.evidence(t, r)
	if r.Flow.ID == "A" {
		task.Accounts = accounts
		task.Rules += " 账号汇总是已选账号在研究时段内的整体基线。区别自有与对标、样本发布时间与采集时间。逐条研读所选爆款，比较同一账号不同作品的题材、表达与表现，未提供正文时只分析已知信息。点赞突出不能当作播放量。只凭标题不推测视频过程或合作者业绩。来源摘要只作背景，不能作为原文引用。区分榜单名次变化和作品播放量，导入时间不能当作发布时间。"
	}

	seen := map[string]bool{}
	for _, key := range append(append([]string{}, r.Sources...), r.Works...) {
		if strings.HasPrefix(key, "comment:") || seen[key] {
			continue
		}
		seen[key] = true
		m, ok := lookup[key]
		if !ok || r.Hashes[key] != hash(m) {
			return Task{}, errors.New("材料已变化，请核对原文后重新发起")
		}
		task.Materials = append(task.Materials, m)
	}
	if r.ProjectID != "" {
		m, err := s.Projects.Manuscript(r.ProjectID)
		if err != nil {
			return Task{}, err
		}
		if hash(m.Text) != r.Base {
			return Task{}, conflict
		}
		task.Manuscript = m.Text
		if r.Flow.ID == "E" {
			task.Selection = string([]rune(m.Text)[r.Start:r.End])
		}
	}
	if r.StepID == "evidence" {
		task.Notes = r.sourceNotes(t)
	}
	if r.Reviewer != "" {
		r.isolate(&task)
	}
	task.Outputs = activeOutputs(task.Outputs)
	task.ManualNotes = activeOutputs(task.ManualNotes)
	return task, nil
}
func (s *Service) Methods(in Input, external bool) (any, error) {
	t, err := s.load(in.TrackID)
	if err != nil {
		return nil, err
	}
	methods := t.Methods
	if !external && in.Action == "borrow" {
		return t.shareable(), nil
	}
	if external {
		r := t.findRun(in.RunID)
		if r == nil || r.AutoRun || in.LeaseID == "" || t.Leases[r.ID] != in.LeaseID || r.Executor != in.Executor {
			return nil, conflict
		}
		methods = r.stepMethods(r.StepID)
		if slices.Contains([]string{"listen", "audit", "evidence", "judgment", "form"}, r.StepID) {
			methods = nil
		}
		if r.StepID == "match" && r.Matching != nil {
			if r.Matching.Shared {
				if err := s.sharedMethods(t); err != nil {
					return nil, err
				}
			}
			methods = t.matchLibrary(r).Methods
		}
	}
	if in.MethodID == "" {
		return methods, nil
	}
	for _, m := range methods {
		if m.ID == in.MethodID {
			return m, nil
		}
	}
	return nil, errors.New("未找到方法")
}

func (s *Service) execute(parent context.Context, res Result, executor string) {
	timeout := 4 * time.Minute
	if executor != "writer" {
		timeout = 8 * time.Minute
	}
	ctx, cancel := context.WithTimeout(parent, timeout)
	defer cancel()
	in := Input{TrackID: res.TrackID, RunID: res.RunID, Revision: res.Revision, StepID: res.StepID, Executor: executor, internalStep: true, RequestID: id()}
	claim, err := s.Write(ctx, "claim", in, false)
	if err != nil {
		return
	}
	in.RequestID = id()
	in.LeaseID = claim.LeaseID
	in.Revision = claim.Revision
	fail := func(msg string) {
		in.Action = "fail"
		in.Text = msg
		in.RequestID = id()
		_, _ = s.Write(context.Background(), "control", in, false)
	}
	t, err := s.load(res.TrackID)
	if err != nil {
		fail("工作区不可用")
		return
	}
	r := t.findRun(res.RunID)
	if r == nil {
		return
	}
	task, err := s.task(t, r, claim.LeaseID)
	if err != nil {
		fail(err.Error())
		return
	}
	task, count, err := r.modelTask(task)
	if err != nil {
		fail(err.Error())
		return
	}
	payload, _ := json.Marshal(task)
	if len(payload) > modelByteLimit {
		fail("分批材料超过上限")
		return
	}
	var raw string
	if r.AutoRun {
		if s.Agents == nil {
			fail("本机执行服务不可用")
			return
		}
		raw, err = s.Agents.Complete(ctx, r.Executor, payload)
		if parent.Err() != nil {
			return
		}
		if err != nil {
			fail(err.Error())
			return
		}
	} else {
		raw, err = s.AI.CompleteEditorial(ctx, r.Proof, task.Rules, string(payload))
	}
	if err != nil {
		msg := "请求未完成，请核对授权、网络和用量后手动恢复"
		if strings.Contains(err.Error(), "429") || strings.Contains(err.Error(), "quota") {
			msg = "额度不足或请求受限，请核对供应商用量"
		}
		fail(msg)
		return
	}
	raw = strings.TrimSpace(strings.TrimSuffix(strings.TrimPrefix(strings.TrimPrefix(clean(raw), "\x60\x60\x60json"), "\x60\x60\x60"), "\x60\x60\x60"))
	if !strings.HasPrefix(raw, "{") || json.Unmarshal([]byte(raw), &in.Output) != nil {
		fail("未收到符合步骤要求的结构化内容，请人工核对")
		return
	}
	op := "submit"
	if count > 1 {
		op = "batch"
	}
	if _, err = s.Write(ctx, op, in, false); err != nil {
		var invalid *editorialError
		if errors.As(err, &invalid) {
			fail(invalid.Error())
			return
		}
		fail("提交未完成，请核对步骤内容及主稿版本")
	}
}

func (s *Service) schedule(t *Track, v Schedule) error {
	if !v.Enabled {
		t.Schedule = Schedule{Day: t.Schedule.Day, Status: "定时研究已关闭"}
		return nil
	}
	if _, err := time.LoadLocation(v.Zone); err != nil || v.Zone == "" {
		return errors.New("时区无效")
	}
	if _, err := time.Parse("15:04", v.Clock); err != nil {
		return err
	}
	if v.RefreshComments {
		return errors.New("请重新保存当前同步设置")
	}
	if v.Refresh && !slices.Contains(t.Profile.Platforms, "douyin") {
		return errors.New("请先选择抖音来源")
	}
	if v.Executor == "writer" || v.AutoRun {
		if v.Limit < 2 || v.Limit > 20 {
			return invalid("请选择 2 至 20 次调用上限")
		}
		if v.AutoRun {
			if !slices.Contains(s.available(), v.Executor) {
				return invalid("请选择已安装的执行者")
			}
			v.Proof = ""
		} else if target := s.AI.WriterSetup().Target; target == nil || target.Proof != v.Proof {
			return invalid("所选模型不可用，请核对授权")
		}
	} else {
		if !t.Profile.AllowMCP || !slices.Contains([]string{"Codex", "DSH"}, v.Executor) {
			return invalid("请在业务资料中允许 MCP 研究，并指定执行者")
		}
		v.Limit = 0
		v.Proof = ""
	}
	v.RunID = ""
	v.Day = t.Schedule.Day
	v.Status = "已授权，等待运行"
	t.Schedule = v
	return nil
}
func (s *Service) daily(t *Track, in Input) (*Run, error) {
	v := &t.Schedule
	if !v.Enabled || v.Day == in.Title {
		return nil, conflict
	}
	v.Day = in.Title
	if in.Action == "skip" {
		v.Status = "已错过时间，按设置跳过"
		return nil, nil
	}
	if v.AutoRun {
		if !slices.Contains(s.available(), v.Executor) {
			v.Status = "找不到已授权执行者，今日未运行"
			return nil, nil
		}
		v.Status = "已发起今日研究"
	} else if v.Executor == "writer" {
		if target := s.AI.WriterSetup().Target; target == nil || target.Proof != v.Proof {
			v.Status = "接收方或授权已变化，未运行"
			return nil, nil
		}
		v.Status = "已发起今日研究"
	} else {
		if !t.Profile.AllowMCP || !slices.Contains([]string{"Codex", "DSH"}, v.Executor) {
			v.Status = "外部执行授权已变化，未派发"
			return nil, nil
		}
		v.Status = "已派发，等待 " + v.Executor + " 领取"
		if s.Connected == nil || !s.Connected() {
			v.Status = "本机 MCP 服务未开启，等待 " + v.Executor + " 领取"
		}
	}
	r, err := s.start(t, Input{FlowID: "A", AutoRun: v.AutoRun, Executor: v.Executor, Proof: v.Proof, Confirmed: true, Refresh: v.Refresh, CallLimit: v.Limit}, false)
	if err != nil {
		return nil, err
	}
	v.RunID = r.ID
	return r, nil
}
func (s *Service) Tick(at time.Time) {
	tracks, err := s.tracks()
	if err != nil {
		return
	}
	for _, a := range tracks {
		t, err := s.load(a.ID)
		if err != nil || !t.Schedule.Enabled {
			continue
		}
		v := t.Schedule
		loc, err := time.LoadLocation(v.Zone)
		if err != nil {
			continue
		}
		local := at.In(loc)
		day := local.Format("2006-01-02")
		clock := local.Format("15:04")
		if day == v.Day || clock < v.Clock {
			continue
		}
		in := Input{RequestID: "daily/" + a.ID + "/" + day, TrackID: a.ID, Revision: t.Revision, Title: day}
		if !v.CatchUp && clock != v.Clock {
			in.Action = "skip"
		}
		_, _ = s.Write(context.Background(), "tick", in, false)
	}
}
func (s *Service) Watch(ctx context.Context) {
	tracks, _ := s.tracks()
	for _, a := range tracks {
		t, err := s.load(a.ID)
		if err != nil {
			continue
		}
		for _, r := range t.Runs {
			if r.Collecting {
				if r.automatic() {
					_, _ = s.Write(ctx, "interrupt", Input{RequestID: id(), TrackID: a.ID, RunID: r.ID, Revision: r.Revision}, false)
				} else {
					go s.awaitCollection(a.ID, r.ID)
				}
				continue
			}
			if r.State == "running" || r.State == "queued" && r.automatic() {
				_, _ = s.Write(ctx, "control", Input{RequestID: id(), TrackID: a.ID, RunID: r.ID, Revision: r.Revision, Action: "pause", Text: "服务重启，请核对上次结果"}, false)
			}
		}
	}
	ticker := time.NewTicker(30 * time.Second)
	defer ticker.Stop()
	for {
		s.Tick(time.Now())
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}
