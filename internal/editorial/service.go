package editorial

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strings"
	"sync"
	"time"

	"mediadesk-go/internal/ai"
	"mediadesk-go/internal/store"
	"mediadesk-go/internal/workflow"
)

type Manuscript struct{ Text, Revision string }
type PreparedProject struct {
	ID      string
	Insert  func(*sql.Tx) error
	Discard func()
}
type Projects interface {
	OpenProject(title, topicID string) (*PreparedProject, error)
	Manuscript(project string) (Manuscript, error)
	Candidate(project, content, label string) (string, error)
	Version(project, path string) (string, error)
	Save(project, content, revision, label string, commit func(*sql.Tx) error) (string, error)
}
type Service struct {
	Agents       AgentRunner
	active       map[string]activeStep
	lifetime     context.Context
	workers      sync.WaitGroup
	Library      *Catalog
	LibraryIssue string
	DB           *sql.DB
	Projects     Projects
	AI           *ai.Service
	Connected    func() bool
	Notify       func(Result)
	mu           sync.Mutex
}

func id() string        { return rand.Text() }
func now() string       { return time.Now().UTC().Format(time.RFC3339Nano) }
func hash(v any) string { b, _ := json.Marshal(v); return fmt.Sprintf("%x", sha256.Sum256(b)) }

var conflict = errors.New("内容已更新，请核对最新版本。未提交的内容仍可保留")

func (s *Service) tracks() ([]Summary, error) {
	rows, err := s.DB.Query("SELECT id,name FROM editorial_tracks ORDER BY updated_at DESC")
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Summary{}
	for rows.Next() {
		var v Summary
		if err = rows.Scan(&v.ID, &v.Name); err != nil {
			return nil, err
		}
		out = append(out, v)
	}
	return out, rows.Err()
}
func (s *Service) load(key string) (*Track, error) {
	var raw string
	if err := s.DB.QueryRow("SELECT data FROM editorial_tracks WHERE id=?", key).Scan(&raw); err != nil {
		return nil, errors.New("请重新选择赛道")
	}
	t := &Track{library: s.Library}
	if err := json.Unmarshal([]byte(raw), t); err != nil {
		return nil, err
	}
	if t.Leases == nil {
		t.Leases = map[string]string{}
	}
	for _, r := range t.Runs {
		r.library = s.Library
		if r.State == "running" {
			expiry, _ := time.Parse(time.RFC3339Nano, r.Until)
			if !expiry.After(time.Now()) {
				r.change("paused", "执行权已过期，核对结果后再继续", "")
				delete(t.Leases, r.ID)
			}
		}
	}
	return t, nil
}
func (s *Service) View(key string) (Desk, error) {
	d := Desk{Agents: s.available(), Isolation: Isolation{PrivateLibrary: s.Library != nil, Issue: s.LibraryIssue}, Catalog: *knowledge(s.Library), Flows: workflow.Flows(), Sources: []Source{}, Coverage: map[string]string{}, Target: s.AI.WriterSetup().Target, MCP: s.Connected != nil && s.Connected()}
	var err error
	d.Tracks, err = s.tracks()
	if err != nil {
		return d, err
	}
	d.Accounts, err = s.accounts()
	if err != nil {
		return d, err
	}
	if key == "" && len(d.Tracks) > 0 {
		key = d.Tracks[0].ID
	}
	if key == "" {
		return d, nil
	}
	t, err := s.load(key)
	if err != nil {
		return d, err
	}
	if err = s.sharedMethods(t); err != nil {
		return d, err
	}
	d.SharedCount = len(t.shared)
	t.Leases = nil
	for key, signature := range t.Final {
		m, e := s.Projects.Manuscript(key)
		if e != nil || signature != hash(m.Text) {
			delete(t.Final, key)
		}
	}
	t.markConflicts()
	for i, m := range t.Methods {
		layers := m.layers()
		t.Methods[i].Layers = &layers
	}
	for _, run := range t.Runs {
		run.ScriptStatus = run.scriptStatus(t.Final[run.ProjectID] != "")
		if run.Matching != nil && (run.Matching.Shared || run.Matching.Patterns) && run.StepID == "match" && run.Executor == "human" && len(run.Actions) > 0 {
			run.MatchChoices = t.matchLibrary(run).Methods
		}
		if len(run.Actions) > 0 {
			run.Commission = activeCommission(run.Commission)
			run.Outputs = activeOutputs(run.Outputs)
			run.Sources = stripComments(run.Sources)
		}
		run.presentMethods()
		for i, m := range run.Methods {
			layers := m.layers()
			run.Methods[i].Layers = &layers
		}
	}
	d.Track = t
	d.Sources, d.Coverage, d.Research = s.research(t)
	d.Collection, err = s.collection(t, d.Sources)
	if err != nil {
		return d, err
	}
	sample := uniqueResearch(slices.Clone(d.Sources))
	for _, kind := range categories {
		rows := balancedSources(sample, kind)
		d.SampleCount += len(rows)
		if kind == "popular" {
			d.SelectedCount = len(rows)
			for _, row := range rows {
				if clean(row.Text) != "" {
					d.TranscriptCount++
				}
			}
		}
	}
	t.Transcripts = nil
	return d, nil
}
func (s *Service) commit(t *Track, in Input, stamp string, res Result) error {
	tx, err := s.DB.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if err = record(tx, t, in, stamp, res); err != nil {
		return err
	}
	return tx.Commit()
}
func record(tx *sql.Tx, t *Track, in Input, stamp string, res Result) error {
	data, err := json.Marshal(t)
	if err != nil {
		return err
	}
	raw, err := json.Marshal(res)
	if err != nil {
		return err
	}
	changed, err := tx.Exec(`INSERT INTO editorial_tracks VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,revision=excluded.revision,data=excluded.data,updated_at=excluded.updated_at WHERE editorial_tracks.revision=excluded.revision-1`, t.Profile.ID, t.Profile.Name, t.Revision, string(data), now())
	if err != nil {
		return err
	}
	if n, _ := changed.RowsAffected(); n != 1 {
		return conflict
	}
	if res.SyncID != "" {
		job := store.Job{ID: res.SyncID, SourceID: t.Profile.ID, Type: SyncJob, IdempotencyKey: "intel/" + hash(t.Profile) + "/" + res.SyncID}
		if err := queueSync(tx, t, job, "", "", in.SyncIDs); err != nil {
			return err
		}
	}
	if r := t.findRun(res.RunID); r != nil && r.Collecting && r.Revision == 1 {
		job := store.Job{ID: r.ID, SourceID: t.Profile.ID, Type: "editorial_refresh", IdempotencyKey: "editorial/" + r.ID}
		if err := queueSync(tx, t, job, in.Kind, in.SourceID, in.SyncIDs); err != nil {
			return err
		}
	}
	if t.pending != nil && t.pending.Insert != nil {
		if err := t.pending.Insert(tx); err != nil {
			return err
		}
	}
	if res.TopicID != "" && res.ProjectID != "" {
		link, err := tx.Exec(`INSERT INTO editorial_projects VALUES(?,?,?) ON CONFLICT(project_id) DO UPDATE SET topic_id=excluded.topic_id WHERE track_id=excluded.track_id AND topic_id=excluded.topic_id`, res.ProjectID, t.Profile.ID, res.TopicID)
		if err != nil {
			return err
		}
		if n, err := link.RowsAffected(); err != nil || n != 1 {
			return conflict
		}
	}
	if _, err = tx.Exec("INSERT INTO editorial_requests VALUES(?,?,?)", in.RequestID, stamp, string(raw)); err != nil {
		return err
	}
	return nil
}

func (s *Service) Write(ctx context.Context, op string, in Input, external bool) (Result, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	res := Result{Actions: []string{}, Issues: []string{}, State: "saved"}
	if in.RequestID == "" || len(in.RequestID) > 160 {
		return res, errors.New("缺少有效的 requestId")
	}
	if ctx.Err() != nil {
		return res, ctx.Err()
	}
	stamp := hash([]any{op, in, external})
	var saved, original string
	err := s.DB.QueryRow("SELECT fingerprint,result FROM editorial_requests WHERE id=?", in.RequestID).Scan(&original, &saved)
	if err == nil {
		if stamp != original {
			return res, errors.New("请求标识已用于其他内容")
		}
		err = json.Unmarshal([]byte(saved), &res)
		return res, err
	}
	if err != sql.ErrNoRows {
		return res, err
	}
	t := &Track{library: s.Library, Profile: Profile{ID: id()}, Topics: []Topic{}, Materials: []Source{}, Methods: []Method{}, Runs: []*Run{}, Final: map[string]string{}, Leases: map[string]string{}}
	if in.TrackID != "" {
		t, err = s.load(in.TrackID)
		if err != nil {
			return res, err
		}
	} else if op != "profile" {
		return res, errors.New("请先选择赛道")
	}
	res.TrackID = t.Profile.ID
	if external {
		if in.AutoRun || in.Executor == "human" || in.Executor == "writer" || in.Proof != "" {
			return res, errors.New("外部执行器不能代替用户或调用其他模型")
		}
		switch op {
		case "start":
			if in.Refresh || in.FlowID != "A" || in.Executor == "" || !t.Profile.AllowMCP {
				return res, errors.New("请用户在工作台指定选题或授权作品")
			}
		case "claim", "submit", "control":
			if in.Executor == "" {
				return res, errors.New("请提供 executor")
			}
		case "decide", "apply", "finalize":
			res.State = "waiting_decision"
			res.Actions = []string{"confirmInDesk"}
			res.Revision = t.Revision
			res.Issues = []string{"请用户在工作台确认，未改动项目或主稿"}
			return res, nil
		default:
			return res, errors.New("请通过当前写稿步骤提交候选")
		}
	}
	var run *Run
	if op == "batch" || op == "interrupt" || op == "claim" || op == "submit" || op == "control" {
		run = t.findRun(in.RunID)
		if run == nil || run.Revision != in.Revision {
			return res, conflict
		}
		if external && (run.AutoRun || run.Executor != in.Executor || run.Executor == "human") {
			return res, errors.New("执行者不匹配")
		}
	} else if t.Revision != in.Revision {
		return res, conflict
	}
	if in.IncludeShared || run != nil && run.StepID == "match" && run.Matching != nil && run.Matching.Shared {
		if err = s.sharedMethods(t); err != nil {
			return res, err
		}
	}
	committed := false
	defer func() {
		if !committed && t.pending != nil && t.pending.Discard != nil {
			t.pending.Discard()
		}
	}()
	switch op {
	case "importFeed":
		res.Imported, err = s.importSelected(t, in)
	case "sync":
		if !in.Confirmed || len(in.SyncIDs) == 0 || len(in.SyncIDs) > 51 {
			return res, invalid("请确认需要采集的来源")
		}
		res.SyncID = id()
		res.State = "queued"
	case "batch":
		err = s.saveBatch(t, run, in)
	case "interrupt":
		run.Collecting = false
		run.change("paused", "服务中断，恢复前请核对资料", "")
	case "collected":
		run = t.findRun(in.RunID)
		if run == nil || !run.Collecting || run.State != "queued" {
			return res, conflict
		}
		var completed bool
		if err := s.DB.QueryRow("SELECT EXISTS(SELECT 1 FROM job_items WHERE job_id=? AND status=?)", run.ID, store.JobDone).Scan(&completed); err != nil {
			return res, err
		}
		run.Collecting = false
		s.gather(t, run)
		if in.Text != "" {
			run.Issues = append(run.Issues, in.Text)
		}
		if hash(t.Profile) != hash(run.Profile) {
			run.change("paused", "范围已变更，请重新发起研究", "")
		} else if !completed {
			run.Sources, run.Snapshot, run.Hashes, run.Baselines = []string{}, nil, nil, nil
			run.change("paused", "采集未成功，已暂停研究。请在情报中心重试，恢复后会重新读取本地资料。", "")
		} else if len(run.Sources) == 0 {
			run.change("blocked", "没有可用来源", "")
		} else {
			run.change("queued", "已读取可用来源", "")
		}
	case "profile":
		err = t.profile(in.Profile)
	case "source":
		err = s.source(t, in)
	case "topic":
		res.TopicID, err = t.topic(in)
	case "method":
		if in.Action == "borrow" {
			err = s.borrow(t, in)
		} else {
			err = t.method(in)
		}
	case "tick":
		run, err = s.daily(t, in)
	case "schedule":
		err = s.schedule(t, in.Schedule)
	case "start", "decide":
		run, err = s.start(t, in, op == "decide")
	case "claim", "submit", "control":
		res.LeaseID, err = s.advance(t, run, op, in, external)
	case "save", "candidate", "apply", "finalize", "reject":
		res.ProjectID = in.ProjectID
		target := t.Revision + 1
		value, e := s.script(t, in, op, func(tx *sql.Tx) error {
			t.Revision = target
			res.Revision = target
			committed = true
			return record(tx, t, in, stamp, res)
		})
		err = e
		if op == "candidate" {
			res.Candidate = value
		}
	default:
		err = errors.New("未知工作流操作")
	}
	if err != nil {
		return res, err
	}
	if !committed {
		t.Revision++
	}
	res.Revision = t.Revision
	if run != nil {
		if run.ID == t.Schedule.RunID && t.Schedule.Enabled {
			if label := map[string]string{"blocked": "缺少材料", "running": "正在研究", "paused": "已暂停", "failed": "执行失败", "waiting_decision": "等待定题", "completed": "研究完成", "cancelled": "已取消"}[run.State]; label != "" {
				t.Schedule.Status = label
				if run.State == "failed" && len(run.Issues) > 0 {
					t.Schedule.Status += " · " + run.Issues[0]
				}
			} else if run.Collecting {
				t.Schedule.Status = "正在同步"
			} else if run.AutoRun {
				t.Schedule.Status = "等待 " + run.Executor + " 自动执行"
			} else if run.Executor != "writer" && (s.Connected != nil && s.Connected()) {
				t.Schedule.Status = "等待 " + run.Executor + " 领取"
			} else if run.Executor == "writer" {
				t.Schedule.Status = "等待在线模型执行"
			}
		}
		res.RunID = run.ID
		res.StepID = run.StepID
		res.Revision = run.Revision
		res.ProjectID = run.ProjectID
		res.TopicID = run.TopicID
		res.State = run.State
		res.Actions = run.Actions
		res.Issues = run.Issues
		res.Candidate = run.Candidate
		res.LearnedID = run.LearnedID
	}
	if !committed {
		if err = s.commit(t, in, stamp, res); err != nil {
			return res, err
		}
	}
	committed = true
	if s.Notify != nil {
		s.Notify(Result{TrackID: res.TrackID, RunID: res.RunID, Revision: res.Revision, State: res.State, StepID: res.StepID})
	}
	if run != nil && run.Collecting && run.State == "queued" && run.Revision == 1 {
		go s.awaitCollection(t.Profile.ID, run.ID)
	}
	s.dispatch(t, run, res)
	return res, nil
}
func (t *Track) findRun(key string) *Run {
	for _, r := range t.Runs {
		if r.ID == key {
			return r
		}
	}
	return nil
}
func (t *Track) findTopic(key string) *Topic {
	for i := range t.Topics {
		if t.Topics[i].ID == key {
			return &t.Topics[i]
		}
	}
	return nil
}
func (t *Track) project(key string) *Topic {
	if key != "" {
		for i := range t.Topics {
			if t.Topics[i].ProjectID == key {
				return &t.Topics[i]
			}
		}
	}
	return nil
}
func clean(str string) string { return strings.TrimSpace(str) }
