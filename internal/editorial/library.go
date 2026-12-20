package editorial

import (
	"database/sql"
	"errors"
	"mediadesk-go/internal/corpus"
	"slices"
	"strings"
	"unicode/utf8"
)

func (t *Track) profile(p Profile) error {
	p.Name = clean(p.Name)
	p.Business = clean(p.Business)
	p.ID = t.Profile.ID
	if p.Name == "" || utf8.RuneCountInString(p.Name) > 60 || p.Business == "" || len(p.Accounts) > 50 || len(p.Facts) > 100000 {
		return errors.New("请填写赛道和具体业务，最多选择 50 个账号")
	}
	if p.Hours == 0 {
		p.Hours = 48
	}
	if p.Hours < 1 || p.Hours > 24*90 {
		return errors.New("研究时段为 1 至 2160 小时")
	}
	for _, v := range p.Platforms {
		if !corpus.IsPlatform(v) {
			return errors.New("不支持该来源")
		}
	}
	if p.Platforms == nil {
		p.Platforms = []string{}
	}
	if p.Accounts == nil {
		p.Accounts = []string{}
	}
	if t.Schedule.Enabled && hash(p) != hash(t.Profile) {
		t.Schedule.Enabled = false
		t.Schedule.Status = "范围变化，请重新授权"
	}
	for account := range t.Picks {
		if !slices.Contains(p.Accounts, account) {
			delete(t.Picks, account)
		}
	}
	t.Profile = p
	return nil
}
func (s *Service) source(t *Track, in Input) error {
	switch in.Action {
	case "transcript":
		return s.attachTranscript(t, in)
	case "pickVideos", "autoVideos":
		return s.selectVideos(t, in)
	case "approve", "remove":
		for i, m := range t.Materials {
			if m.ID == in.SourceID {
				if in.Action == "approve" && clean(m.Text) == "" {
					return invalid("没有原稿的记录不能直接认可为作品")
				}
				if in.Action == "approve" && t.recognizeExisting(m) != "" {
					return nil
				}
				t.Materials[i].Approved = in.Action == "approve"
				if in.Action == "remove" {
					for j, v := range t.Methods {
						for _, q := range v.Quotes {
							if q.ID == m.ID {
								if t.Methods[j].Enabled {
									t.Methods[j].Enabled = false
									t.Methods[j].Version++
								}
							}
						}
					}
				}
				return nil
			}
		}
		items, _ := s.collect(t)
		if v, ok := materialMap(items)[in.SourceID]; ok && v.Text != "" && in.Action == "approve" {
			v.Approved = true
			if t.recognizeExisting(v) != "" {
				return nil
			}
			t.Materials = append([]Source{v}, t.Materials...)
			return nil
		}
		return errors.New("没有可认可的正文，请先导入原文")
	case "library":
		var m Source
		if err := s.DB.QueryRow(`SELECT title,content_text,platform,coalesce(url,''),author FROM references_items WHERE id=? AND status='active'`, in.SourceID).Scan(&m.Title, &m.Text, &m.Platform, &m.URL, &m.Author); err != nil {
			return err
		}
		m.Kind = in.Kind
		m.Approved = in.Confirmed
		in.Source = m
	}
	_, err := t.add(in)
	return err
}
func (t *Track) topic(in Input) (string, error) {
	if in.TopicID == "" {
		title := clean(in.Title)
		if title == "" || utf8.RuneCountInString(title) > 180 {
			return "", errors.New("请输入 180 字以内的选题")
		}
		for i := range t.Topics {
			v := &t.Topics[i]
			if v.Report == "" && v.Title == title {
				if clean(in.Text) != "" && clean(in.Text) != clean(v.Angle) && clean(in.Text) != clean(v.Alternate) {
					if v.ProjectID != "" {
						return "", invalid("已有同名题目正在编导，请更换标题或进入该题调整构思")
					}
					v.Alternate = clean(in.Text)
				}
				v.Saved = true
				return v.ID, nil
			}
		}
		item := Topic{ID: id(), Title: title, Angle: in.Text, Business: t.Profile.Business, Saved: true, CreatedAt: now(), Sources: []string{}}
		t.Topics = append([]Topic{item}, t.Topics...)
		return item.ID, nil
	}
	v := t.findTopic(in.TopicID)
	if v == nil {
		return "", conflict
	}
	switch in.Action {
	case "save":
		v.Saved = true
	case "unsave":
		v.Saved = false
	case "angle":
		if v.ProjectID != "" {
			return "", errors.New("已定题，请在构思中调整")
		}
		v.Alternate = clean(in.Text)
	default:
		return "", errors.New("未知选题操作")
	}
	return v.ID, nil
}
func (s *Service) bind(t *Track, in Input) (*Topic, error) {
	v := t.findTopic(in.TopicID)
	if in.ProjectID != "" {
		if existing := t.project(in.ProjectID); existing != nil {
			return existing, nil
		}
		var name string
		if err := s.DB.QueryRow("SELECT title FROM projects WHERE id=? AND NOT EXISTS(SELECT 1 FROM editorial_projects WHERE project_id=?)", in.ProjectID, in.ProjectID).Scan(&name); err != nil {
			return nil, errors.New("项目不可用或已归属另一赛道")
		}
		t.Topics = append([]Topic{{ID: id(), Title: name, Saved: true, CreatedAt: now(), ProjectID: in.ProjectID, Sources: []string{}}}, t.Topics...)
		return &t.Topics[0], nil
	}
	if v == nil {
		return nil, errors.New("请选择具体题目")
	}
	if v.Report != "" {
		report := t.findRun(v.Report)
		if report == nil || report.State != "waiting_decision" && report.State != "completed" {
			return nil, errors.New("该研究已失效")
		}
		if report.State != "completed" {
			report.change("completed", "已确认选题", "")
		}
	}
	if v.ProjectID == "" {
		key, err := s.Projects.OpenProject(v.Title, v.ID)
		if err != nil {
			return nil, err
		}
		t.pending = key
		v.ProjectID = key.ID
	}
	return v, nil
}
func (s *Service) script(t *Track, in Input, op string, commit func(*sql.Tx) error) (string, error) {
	if t.project(in.ProjectID) == nil {
		return "", errors.New("稿件与当前赛道不匹配")
	}
	m, err := s.Projects.Manuscript(in.ProjectID)
	if err != nil {
		return "", err
	}
	if in.Base != m.Revision {
		return "", conflict
	}
	text, label := in.Content, "保存主稿"
	switch op {
	case "reject":
		r := t.findRun(in.RunID)
		if r == nil || r.Candidate == "" || r.ProjectID != in.ProjectID || r.Disposition != "" {
			return "", conflict
		}
		r.Disposition = "rejected"
		return "", nil
	case "candidate":
		if clean(text) == "" {
			return "", errors.New("候选稿为空")
		}
		return s.Projects.Candidate(in.ProjectID, text, "候选文案")
	case "apply":
		if !in.Confirmed {
			return "", errors.New("请确认应用范围")
		}
		text, err = s.Projects.Version(in.ProjectID, in.Text)
		if err != nil {
			return "", err
		}
		if in.RevisionKey == "" || hash(text) != in.RevisionKey {
			return "", conflict
		}
		label = "应用候选稿"
		if in.RunID != "" {
			r := t.findRun(in.RunID)
			if r == nil || r.ProjectID != in.ProjectID || r.Candidate != in.Text || r.Base != hash(m.Text) {
				return "", conflict
			}
			if r.Disposition != "" {
				return "", conflict
			}
			r.Disposition = "applied"
			if r.Flow.ID == "E" {
				orig := []rune(m.Text)
				prefix, suffix := string(orig[:r.Start]), string(orig[r.End:])
				if len(text) < len(prefix)+len(suffix) || !strings.HasPrefix(text, prefix) || !strings.HasSuffix(text, suffix) {
					return "", errors.New("修改超出选区")
				}
			}
		}
		if len(in.Skip) > 0 {
			var buf strings.Builder
			for i, c := range changes(m.Text, text) {
				if slices.Contains(in.Skip, i) {
					buf.WriteString(c.Before)
				} else {
					buf.WriteString(c.After)
				}
			}
			text = buf.String()
			if in.RunID != "" {
				r := t.findRun(in.RunID)
				if r.Flow.ID == "E" {
					orig := []rune(m.Text)
					prefix, suffix := string(orig[:r.Start]), string(orig[r.End:])
					if len(text) < len(prefix)+len(suffix) || !strings.HasPrefix(text, prefix) || !strings.HasSuffix(text, suffix) {
						return "", errors.New("合并超出选区")
					}
				}
			}
		}
	case "finalize":
		if !in.Confirmed {
			return "", errors.New("请确认定稿")
		}
		text = m.Text
		label = "定稿"
	}
	if clean(text) == "" || len(text) > 500000 {
		return "", errors.New("请检查正文长度")
	}
	for _, r := range t.Runs {
		if r.ProjectID != in.ProjectID {
			continue
		}
		if r.Candidate != "" && r.Disposition == "" {
			r.Disposition = "superseded"
		}
		if r.State != "completed" && r.State != "cancelled" {
			delete(t.Leases, r.ID)
			if r.Executor == "human" && r.StepID == "draft" && op == "save" {
				r.Outputs[r.StepID] = Output{Check: "用户手写主稿"}
				r.change("completed", "手写主稿已保存", "")
			} else {
				r.change("cancelled", "用户已直接保存主稿", "")
			}
		}
	}
	delete(t.Final, in.ProjectID)
	if op == "finalize" {
		t.Final[in.ProjectID] = hash(text)
	}
	return s.Projects.Save(in.ProjectID, text, in.Base, label, commit)
}

type Reference struct {
	ID       string `json:"id"`
	Title    string `json:"title"`
	Platform string `json:"platform"`
}

func (s *Service) Search(text string) ([]Reference, error) {
	rows, err := s.DB.Query(`SELECT id,title,platform,coalesce(url,'') FROM references_items WHERE status='active' AND content_text<>'' AND instr(title,?)>0 AND platform IN ('channels','douyin','x','tiktok') ORDER BY created_at DESC LIMIT 60`, text)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Reference{}
	for rows.Next() {
		var m Source
		if err = rows.Scan(&m.ID, &m.Title, &m.Platform, &m.URL); err != nil && err != sql.ErrNoRows {
			return nil, err
		}
		if validSource(m) {
			out = append(out, Reference{m.ID, m.Title, m.Platform})
		}
	}
	return out, rows.Err()
}

func (r *Run) scriptStatus(final bool) string {
	if r.ProjectID == "" {
		return ""
	}
	if r.State == "completed" && r.Candidate != "" && r.Disposition == "" {
		if r.Outputs["audit"].Audit != nil {
			return "已审 · 有候选"
		}
		return "有候选"
	}
	if final && len(r.Actions) == 0 {
		return "已定稿"
	}
	switch r.State {
	case "completed":
		if r.Disposition == "rejected" {
			return "已拒绝候选"
		}
		return "已保存"
	case "cancelled":
		return "已取消"
	case "paused":
		return "已暂停"
	case "blocked":
		return "待补齐"
	case "failed":
		return "执行失败"
	case "waiting_decision":
		return "等待选择"
	case "queued":
		if r.StepID == "listen" {
			return "待盲读"
		}
		if r.StepID == "audit" {
			return "待复核"
		}
		if r.Executor == "human" {
			return "待手写"
		}
		return "待领取"
	case "running":
		if r.reviewing() {
			return "审稿中"
		}
		return "执行中"
	}
	return ""
}
