package api

import (
	"database/sql"
	"errors"
	"strings"
	"unicode/utf8"

	"mediadesk-go/internal/corpus"
	"mediadesk-go/internal/director"
)

type directorBoardMaterial struct {
	ID        string `json:"id"`
	Title     string `json:"title"`
	Label     string `json:"label"`
	Status    string `json:"status"`
	URL       string `json:"url,omitempty"`
	Removable bool   `json:"removable,omitempty"`
	Readable  bool   `json:"readable,omitempty"`
}

type directorBoardInputs struct {
	director.Inputs
	title          string
	audience       string
	goalOrigin     string
	doc            directorDocument
	materials      []directorBoardMaterial
	referenceIDs   map[string]string
	factIDs        []string
	sourceVersions map[string]string
}

func boundedDirectorText(s string, max int) string {
	r := []rune(strings.TrimSpace(s))
	if len(r) > max {
		return string(r[:max])
	}
	return string(r)
}

// Only explicitly selected live records become current reference evidence.
func (s *Server) readDirectorBoardInputs(q directorQuery, id string, current directorBoardRecord, p director.RulePack) (directorBoardInputs, error) {
	out := directorBoardInputs{
		Inputs:       director.Inputs{ProjectID: id, Rules: p.Versions(), Sources: map[string]director.Source{}},
		referenceIDs: map[string]string{}, materials: []directorBoardMaterial{}, sourceVersions: map[string]string{},
	}
	row, err := s.scanProjectRow(q.QueryRow(`SELECT `+projectColumns+` FROM projects WHERE id=?`, id))
	if err != nil {
		return out, err
	}
	d, err := loadDirector(q, id)
	if err != nil {
		return out, err
	}
	out.title, out.doc = row.Title, d
	switch {
	case corpus.Normalize(current.Goal) != "":
		out.Intent, out.goalOrigin = current.Goal, "编导目标"
	case corpus.Normalize(row.Goal) != "":
		out.Intent, out.goalOrigin = row.Goal, "项目目标"
	case corpus.Normalize(d.Topic.Question) != "":
		out.Intent, out.goalOrigin = d.Topic.Question, "已有选题"
	}
	if row.AccountID != nil {
		err := q.QueryRow(`SELECT audience FROM accounts WHERE id=?`, *row.AccountID).Scan(&out.audience)
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			return out, err
		}
	}
	if out.audience == "" {
		out.audience = d.Topic.Audience
	}
	// Account context participates in the review version without adding a
	// fabricated prose statement to the selected evidence catalog.
	if out.audience != "" {
		out.Rules["context.audience"] = director.Seal(out.audience)
	}

	out.Rules["context.reference-review"] = director.Seal(d.StructureSeal, d.structureReady())

	out.Rules["context.evidence-policy"] = director.EvidencePolicy

	selected, err := readSelectedDirectorMaterials(q, current.Selected)
	if err != nil {
		return out, err
	}
	stamps := map[string]string{}
	for _, item := range selected {
		m := item.material
		m.Readable = item.body != ""
		out.materials = append(out.materials, m)
		stamps[m.ID] = item.stamp
		if item.body != "" {
			out.Sources[m.ID] = director.Source{ProjectID: id, Revision: item.stamp, Platform: corpus.PlatformOf(m.URL),
				URL: m.URL, Text: item.body, Allowed: []director.EvidenceRole{director.Signal, director.Pattern}}
			out.referenceIDs[corpus.Key(m.URL)] = m.ID
		}
	}
	out.sourceVersions["selected"] = director.Seal(stamps)

	if signal := corpus.Normalize(d.Topic.Signal); utf8.RuneCountInString(signal) >= 6 {
		out.Sources["signal"] = director.Source{ProjectID: id, Revision: director.Seal(d.Topic.Signal), Text: signal, Allowed: []director.EvidenceRole{director.Signal}}
		out.materials = append(out.materials, directorBoardMaterial{ID: "signal", Title: boundedDirectorText(signal, 96), Label: "项目选题信号", Status: "已有记录"})
	}

	for _, line := range strings.Split(d.Facts, "\n") {
		fact, from, ok := strings.Cut(strings.ReplaceAll(line, "｜", "|"), "|")
		fact, from = corpus.Normalize(fact), corpus.Normalize(from)
		if !ok || utf8.RuneCountInString(fact) < 6 || from == "" {
			continue
		}
		if len(out.factIDs) >= 6 {
			break
		}
		fact = boundedDirectorText(fact, 120)
		key := "fact:" + director.Seal(fact, from)[:14]
		if _, duplicate := out.Sources[key]; duplicate {
			continue
		}
		out.Sources[key] = director.Source{ProjectID: id, Revision: director.Seal(fact, from), Text: fact, Allowed: []director.EvidenceRole{director.Fact}}
		out.factIDs = append(out.factIDs, key)
		out.materials = append(out.materials, directorBoardMaterial{ID: key, Title: boundedDirectorText(from, 96), Label: "项目事实", Status: "已有可回查的来源记录"})
	}
	return out, nil
}

type selectedDirectorMaterial struct {
	material directorBoardMaterial
	body     string
	stamp    string
}

func readSelectedDirectorMaterials(q directorQuery, ids []string) ([]selectedDirectorMaterial, error) {
	out := make([]selectedDirectorMaterial, 0, len(ids))
	chosen := map[string]int{}
	for _, id := range ids {
		m, body, stamp, err := readBoardMaterial(q, id)
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			return nil, err
		}
		if errors.Is(err, sql.ErrNoRows) {
			m = directorBoardMaterial{ID: id, Title: "素材已不可用", Label: "已选材料", Status: "已隐藏或移除", Removable: true}
		} else {
			key := corpus.Key(m.URL)
			if i, found := chosen[key]; !found {
				chosen[key] = len(out)
			} else if out[i].body == "" && body != "" {
				out[i].material.Status = "同一作品已选择"
				chosen[key] = len(out)
			} else {
				body = ""
				m.Status = "同一作品已选择"
			}
		}
		out = append(out, selectedDirectorMaterial{m, body, stamp})
	}
	return out, nil
}

func readBoardMaterial(q directorQuery, key string) (directorBoardMaterial, string, string, error) {
	m := directorBoardMaterial{ID: key, Label: "已选材料", Status: "只有标题或正文待核", Removable: true}
	kind, id, ok := strings.Cut(key, ":")
	if !ok || id == "" || len(id) > 150 {
		return m, "", "", sql.ErrNoRows
	}
	var body, platform string
	switch kind {
	case "ref":
		r, err := scanReference(q.QueryRow(`SELECT `+referenceSelect+` FROM references_items WHERE id=? AND status='active' AND `+liveReferenceFilter, id))
		if err != nil {
			return m, "", "", err
		}
		if r.URL == nil {
			return m, "", "", sql.ErrNoRows
		}
		m.Title, m.URL = r.Title, *r.URL
		body = r.ContentText
	case "work":
		r, err := readTodaySource(q, "work", id)
		if err != nil {
			return m, "", "", err
		}
		if r.url == nil {
			return m, "", "", sql.ErrNoRows
		}
		m.Title, m.URL, body, platform = r.title, *r.url, r.text, r.platform
	default:
		return m, "", "", sql.ErrNoRows
	}
	allowed := corpus.PlatformOf(m.URL)
	if allowed == "" || platform != "" && platform != allowed || strings.TrimSpace(m.Title) == "" {
		return m, "", "", sql.ErrNoRows
	}
	usable := directorCaptionUsable(m.Title, body)
	if usable {
		m.Status = "已有正文，尚未拆解"
	}
	stamp := director.Seal(m, body)
	if !usable {
		body = ""
	}
	return m, body, stamp, nil
}

func directorCaptionUsable(title, body string) bool {
	if len(body) > 21_000 {
		return false
	}
	transcript, err := corpus.ParseTranscript(body)
	return err == nil && transcript.Text() != corpus.Normalize(title) && utf8.RuneCountInString(transcript.Text()) >= 30
}
