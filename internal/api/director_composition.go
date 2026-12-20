package api

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"time"
	"unicode/utf8"

	"mediadesk-go/internal/ai"
	"mediadesk-go/internal/corpus"
	"mediadesk-go/internal/director"
)

type productionSnapshot struct {
	project     projectRow
	board       directorBoardView
	script      masterScript
	material    bool
	publication *PublishRecord
}

func (s *Server) productionSnapshot(id, recordID string) (productionSnapshot, error) {
	var snap productionSnapshot
	pack, err := director.Rules()
	if err != nil {
		return snap, err
	}
	s.directorMu.Lock()
	defer s.directorMu.Unlock()
	s.scriptMu.Lock()
	defer s.scriptMu.Unlock()
	tx, err := s.Store.DB.Begin()
	if err != nil {
		return snap, err
	}
	defer tx.Rollback()
	p, err := s.scanProjectRow(tx.QueryRow("SELECT "+projectColumns+" FROM projects WHERE id=?", id))
	if err != nil {
		return snap, err
	}
	snap.project = p
	snap.script, err = s.masterScriptLocked(id, p.FolderRelPath)
	if err != nil {
		return snap, err
	}
	record, err := readDirectorBoard(tx, id)
	if err != nil {
		return snap, err
	}
	in, err := s.readDirectorBoardInputs(tx, id, record, pack)
	if err != nil {
		return snap, err
	}
	snap.board = makeDirectorBoardView(in, record, pack)
	snap.material = hasAnalyzableReference(in)
	if recordID != "" {
		r, err := reviewRecord(tx, recordID)
		if err != nil || r.ProjectID != id {
			return snap, sql.ErrNoRows
		}
		snap.publication = &r
	}
	return snap, nil
}

type writingBrief struct {
	Revision       string                 `json:"revision"`
	ScriptRevision string                 `json:"scriptRevision"`
	Target         *ai.UtilityDestination `json:"target,omitempty"`
	Scope          string                 `json:"scope"`
	Hint           string                 `json:"hint,omitempty"`
	Action         string                 `json:"action,omitempty"`
	Sections       []string               `json:"sections,omitempty"`
	Direction      string                 `json:"direction,omitempty"`
	NeedsOwn       string                 `json:"needsOwn,omitempty"`
	input          director.WritingInput
}

func (snap productionSnapshot) confirmedInput() director.WritingInput {
	v := snap.board
	data := director.WritingInput{Title: v.Title, Goal: v.Goal, Audience: v.Audience}
	if v.State != "confirmed" {
		return data
	}
	for _, choice := range v.Topics {
		if choice.Chosen {
			data.Direction = &director.Direction{Lens: choice.Lens, Question: choice.Title, Audience: choice.Context, Opening: choice.Opening, Approach: choice.Approach, NeedsOwn: choice.NeedsOwn}
			break
		}
	}
	for _, b := range v.Beats {
		beat := director.WritingBeat{Purpose: b.Title}
		for _, list := range [][]directorBoardEvidence{b.Evidence, b.PatternEvidence} {
			for _, e := range list {
				if e.Role == director.Fact {
					beat.Facts = append(beat.Facts, e.Quote)
				} else {
					beat.References = append(beat.References, e.Quote)
				}
			}
		}
		data.Beats = append(data.Beats, beat)
	}
	return data
}

func publishedPerformance(record *PublishRecord) *director.Performance {
	if record == nil || !corpus.IsPlatform(record.Platform) || record.Status != "published" {
		return nil
	}
	var raw map[string]any
	if json.Unmarshal(record.Metrics, &raw) != nil {
		return nil
	}
	metrics := map[string]float64{}
	for _, key := range []string{"views", "likes", "comments", "shares", "favorites", "followersGained"} {
		if value, ok := raw[key].(float64); ok && value >= 0 {
			metrics[key] = value
		}
	}
	if len(metrics) == 0 {
		return nil
	}
	return &director.Performance{Platform: record.Platform, Metrics: metrics}
}

func (s *Server) writingBrief(id string, opts map[string]any) (writingBrief, error) {
	var b writingBrief
	kind := strField(opts, "kind")
	recordID := ""
	if kind == "sequel" {
		recordID = strField(opts, "recordId")
	}
	snap, err := s.productionSnapshot(id, recordID)
	if err != nil {
		return b, errors.New("项目或发布记录不可用，请刷新。")
	}
	board := snap.board
	data := snap.confirmedInput()
	b.ScriptRevision = snap.script.Revision
	b.Scope = "项目标题、目标和受众"
	if kind == "sequel" {
		if snap.publication == nil || snap.publication.ReviewVersion != strField(opts, "recordVersion") {
			return b, errors.New("发布记录已变化，请刷新复盘数据。")
		}
		data.Beats, data.Direction = nil, nil
		data.Performance = publishedPerformance(snap.publication)
		if data.Performance == nil {
			return b, errors.New("请选择已发布的抖音、视频号、TikTok 或 X 作品，并先保存实际表现数据。")
		}
		b.Scope += "、所选发布平台和已保存的表现指标"
	} else {
		if len(data.Beats) > 0 {
			b.Scope += "、已确认的结构和关联引文"
			for _, beat := range data.Beats {
				b.Sections = append(b.Sections, beat.Purpose)
			}
			if data.Direction != nil {
				b.Direction = data.Direction.Question
				b.NeedsOwn = data.Direction.NeedsOwn
				b.Scope += "、选定的创作角度"
			}
		}
		hasText := strings.TrimSpace(snap.script.Text) != ""
		switch kind {
		case "draft":
			if hasText {
				return b, errors.New("已有主稿，请选择改写或逐段审稿。")
			}
		case "variants", "audit", "selection":
			if !hasText {
				return b, errors.New("请先写入初稿。")
			}
		case "openings":
		default:
			return b, errors.New("请选择有效的创作操作。")
		}
		if !hasText && board.State != "confirmed" {
			b.Action = "director"
			b.Hint = "先到内容编导选择素材、分析并确认结构，也可以直接手写主稿。"
			return b, nil
		}
		if kind == "selection" {
			selected := strings.TrimSpace(strField(opts, "selection"))
			if selected == "" || utf8.RuneCountInString(selected) > 1200 || !strings.Contains(snap.script.Text, selected) {
				return b, errors.New("选中文字已变化或超过 1200 字，请重新选择。")
			}
			data = director.WritingInput{Script: []string{selected}}
			b.Scope = "仅选中的主稿文字"
			b.Sections = nil
			b.NeedsOwn, b.Direction = "", ""
		} else if hasText {
			data.Script = director.SplitScript(snap.script.Text)
			if utf8.RuneCountInString(snap.script.Text) > 6000 || kind == "audit" && len(data.Script) > 60 {
				return b, errors.New("请将口播稿控制在 6000 字以内，逐段审稿最多 60 段。")
			}
			b.Scope += "、当前已保存主稿"
		}
	}
	setup := s.AI.WriterSetup()
	if setup.Target == nil {
		b.Action = "settings"
		b.Hint = setup.Hint
		return b, nil
	}
	b.Target = setup.Target
	b.input = data
	b.Revision = director.Seal(id, kind, board.Revision, snap.project.AccountID, snap.script.Revision, recordID, strField(opts, "recordVersion"), setup.Target.Proof, data)
	return b, nil
}

func (s *Server) handleDirectorWriting(ctx context.Context, w http.ResponseWriter, args []json.RawMessage, generate bool) {
	id, opts := argString(args, 0), argObject(args, 1)
	brief, err := s.writingBrief(id, opts)
	if err != nil {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", err.Error())
		return
	}
	if !generate {
		writeOK(w, brief)
		return
	}
	proof, kind := strField(opts, "destination"), strField(opts, "kind")
	if brief.Target == nil || proof == "" || proof != brief.Target.Proof || brief.Revision != strField(opts, "revision") {
		s.writeErr(w, "ERR_CONFLICT", "项目、稿件或接收方已变化，请重新核对。")
		return
	}
	if _, busy := s.directorRuns.LoadOrStore(id, struct{}{}); busy {
		s.writeErr(w, "ERR_CONFLICT", "该项目正在生成，请等待本次操作完成。")
		return
	}
	defer s.directorRuns.Delete(id)
	brief.input.AuthorNotes = strings.TrimSpace(strField(opts, "authorNotes"))
	system, prompt, err := brief.input.Request(kind)
	if err != nil {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", err.Error())
		return
	}
	ctx, cancel := context.WithTimeout(ctx, 120*time.Second)
	defer cancel()
	raw, err := s.AI.CompleteDeclaredWriter(ctx, proof, system, prompt)
	if err != nil || ctx.Err() != nil {
		s.writeErr(w, "ERR_AI", fmt.Sprintf("%s 未完成本次生成，请检查模型服务后重试。原稿保持不变。", brief.Target.Name))
		return
	}
	result, err := brief.input.ReadComposition(kind, raw)
	if err != nil {
		s.writeErr(w, "ERR_AI", err.Error())
		return
	}
	current, err := s.writingBrief(id, opts)
	if err != nil || current.Revision != brief.Revision {
		s.writeErr(w, "ERR_CONFLICT", "生成期间项目、素材、稿件或模型已变化，已丢弃过期候选。")
		return
	}
	writeOK(w, result)
}

func (s *Server) handleShootingSheet(w http.ResponseWriter, id string) {
	snap, err := s.productionSnapshot(id, "")
	if err != nil {
		s.writeErr(w, "ERR_NOT_FOUND", "未能读取当前项目或已保存主稿。")
		return
	}
	writeOK(w, director.BuildShootingSheet(snap.board.Title, snap.script.Text, snap.board.Clips))
}
