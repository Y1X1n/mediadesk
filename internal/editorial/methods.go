package editorial

import (
	"errors"
	"slices"
	"strings"
)

func (t *Track) proposeMethod(runID string, o Output) string {
	for _, m := range t.Methods {
		if hash(m.Study) != hash(o.Study) || canonical(m.Title) != canonical(o.Title) || canonical(m.Text) != canonical(o.Text) || m.Fit != o.Fit || m.Avoid != o.Avoid || len(m.Quotes) != len(o.Quotes) {
			continue
		}
		if !slices.ContainsFunc(o.Quotes, func(q Quote) bool { return !slices.Contains(m.Quotes, q) }) {
			return m.ID
		}
	}
	m := Method{ID: id(), Study: o.Study, Review: "pending", RunID: runID, Version: 1, Title: o.Title, Text: o.Text, Fit: o.Fit, Avoid: o.Avoid, Quotes: o.Quotes}
	t.Methods = append([]Method{m}, t.Methods...)
	return m.ID
}

func (m Method) usable() bool {
	return m.Enabled && (m.Review == "" || m.Review == "accepted")
}

func (t *Track) activeTitles() map[string]*Method {
	index := map[string]*Method{}
	for i := range t.Methods {
		m := &t.Methods[i]
		if m.usable() {
			index[canonical(m.Title)] = m
		}
	}
	return index
}
func (t *Track) markConflicts() {
	active := t.activeTitles()
	for i := range t.Methods {
		m := &t.Methods[i]
		if other := active[canonical(m.Title)]; !m.Enabled && other != nil {
			m.ConflictID = other.ID
		}
	}
}

func (t *Track) enable(m *Method, in Input) error {
	materials := materialMap(t.Materials)
	for _, q := range m.Quotes {
		item := materials[q.ID]
		if !item.Approved || clean(q.Text) == "" || !strings.Contains(item.Text, q.Text) {
			return errors.New("请先核对并重新认可方法对应的原作")
		}
	}
	other := t.activeTitles()[canonical(m.Title)]
	if other != nil && other.ID != m.ID {
		if in.Action != "replace" || !in.Confirmed || in.SourceID != other.ID {
			return errors.New("存在同名方法，请比较后再决定是否替换")
		}
		other.Enabled = false
		other.Version++
	} else if in.Action == "replace" {
		return conflict
	}
	m.Enabled = true
	m.Review = "accepted"
	m.ReviewedAt = now()
	return nil
}

func (t *Track) method(in Input) error {
	if in.Action == "book" {
		if in.BookOff == nil {
			return errors.New("请指定是否参考书中方法")
		}
		t.BookOff = *in.BookOff
		return nil
	}
	for i := range t.Methods {
		v := &t.Methods[i]
		if v.ID != in.MethodID {
			continue
		}
		switch in.Action {
		case "accept", "replace":
			if v.Enabled || !in.Confirmed {
				return errors.New("请确认采用这条方法")
			}
			if err := t.enable(v, in); err != nil {
				return err
			}
		case "dismiss":
			if v.Review != "pending" {
				return conflict
			}
			v.Review = "dismissed"
			v.ReviewedAt = now()
		case "toggle":
			if v.Review == "pending" || v.Review == "dismissed" {
				return errors.New("待确认的方法不能直接启用")
			}
			if v.Enabled {
				v.Enabled = false
			} else if err := t.enable(v, in); err != nil {
				return err
			}
		case "", "edit":
			if clean(in.Text) == "" || len(in.Text) > 16000 {
				return errors.New("请填写有效的方法内容")
			}
			v.History = append(v.History, v.Text)
			v.Text = clean(in.Text)
		default:
			return errors.New("未知方法操作")
		}
		v.Version++
		return nil
	}
	return errors.New("未找到该方法")
}

// Quote text and the source track stay local unless a work itself was selected.
func methodBriefs(items []Method) []Method {
	out := make([]Method, 0, len(items))
	for _, m := range items {
		out = append(out, Method{ID: m.ID, Title: m.Title, Text: m.Text, Fit: m.Fit, Avoid: m.Avoid, Version: m.Version, Enabled: true, Quotes: []Quote{}})
	}
	return out
}
func (t *Track) shareable() []Method {
	out := []Method{}
	for _, m := range t.Methods {
		if m.usable() {
			out = append(out, m)
		}
	}
	return methodBriefs(out)
}
func (s *Service) borrow(t *Track, in Input) error {
	if !in.Confirmed || t.Profile.ID == in.SourceID {
		return errors.New("请选择其他赛道中的表达方法")
	}
	source, err := s.load(in.SourceID)
	if err != nil {
		return err
	}
	for _, m := range source.shareable() {
		if m.ID != in.MethodID {
			continue
		}
		if m.Text != in.Text {
			return conflict
		}
		for _, own := range t.Methods {
			if own.Title == m.Title && own.Text == m.Text && own.Fit == m.Fit && own.Avoid == m.Avoid {
				if own.usable() {
					return nil
				}
				return errors.New("已有相同方法，请在当前赛道查看并确认")
			}
		}
		if t.activeTitles()[canonical(m.Title)] != nil {
			return errors.New("已有同名方法，请先核对当前赛道的方法")
		}
		m.FromMethod = m.ID
		m.ID = id()
		m.Version = 1
		m.Review = "accepted"
		m.ReviewedAt = now()
		t.Methods = append([]Method{m}, t.Methods...)
		return nil
	}
	return errors.New("所选方法已不可用")
}
func (t *Track) methods(ids []string) ([]Method, error) {
	if len(ids) > maxMethods {
		return nil, errors.New("一次最多选三条作品方法")
	}
	out := []Method{}
	for _, v := range t.Methods {
		if v.usable() && (ids == nil || slices.Contains(ids, v.ID)) {
			v.History = nil
			out = append(out, v)
			if len(out) == maxMethods {
				break
			}
		}
	}
	if ids != nil && len(ids) != len(out) {
		return nil, errors.New("所选方法尚未确认、已停用或来自其他赛道")
	}
	return out, nil
}
