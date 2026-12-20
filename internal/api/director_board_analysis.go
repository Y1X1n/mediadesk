package api

import (
	"context"
	"errors"
	"net/http"
	"time"

	"mediadesk-go/internal/director"
)

func (s *Server) analyzeDirectorBoard(source context.Context, w http.ResponseWriter, id, revision, destination string, pack director.RulePack, explore bool) {
	if s.AI == nil || destination == "" {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "先选择分析模型并确认接收方。")
		return
	}
	setup := s.AI.UtilitySetup()
	if setup.Target == nil || setup.Target.Proof != destination {
		s.writeErr(w, "ERR_CONFLICT", "分析模型已变化，请重新载入后核对接收方。")
		return
	}
	if _, busy := s.directorRuns.LoadOrStore(id, struct{}{}); busy {
		s.writeErr(w, "ERR_CONFLICT", "这个项目已有分析正在运行。")
		return
	}
	defer s.directorRuns.Delete(id)
	in, err := s.snapshotDirectorAnalysis(id, revision, pack)
	if err != nil {
		if errors.Is(err, errDirectorAnalysisConflict) {
			s.writeErr(w, "ERR_CONFLICT", err.Error())
			return
		}
		s.directorLoadError(w, err)
		return
	}
	if in.Intent == "" || !hasAnalyzableReference(in) {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "先确认项目目标并选一条有正文的对标素材。")
		return
	}
	system, body, sent, err := director.AnalysisRequest(in.Inputs, in.audience, pack)
	if err != nil {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", err.Error())
		return
	}
	system += "\n" + director.AngleInstructions(explore)
	tokens := 4000
	if explore {
		tokens = 6500
	}
	ctx, cancel := context.WithTimeout(source, 100*time.Second)
	defer cancel()
	raw, err := s.AI.CompleteDeclaredUtilityLimited(ctx, destination, system, body, tokens)
	if err != nil {
		s.writeErr(w, "ERR_AI", "分析没有完成，原结构和主稿未改动。请检查模型设置后重试。")
		return
	}
	out, err := director.ReadAnalysis(in.Inputs, sent, raw)
	if err != nil {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", err.Error())
		return
	}
	s.directorMu.Lock()
	defer s.directorMu.Unlock()
	if ctx.Err() != nil {
		return
	}
	tx, err := s.Store.DB.BeginTx(ctx, nil)
	if err != nil {
		s.directorLoadError(w, err)
		return
	}
	defer tx.Rollback()
	rec, err := readDirectorBoard(tx, id)
	if err != nil {
		s.directorLoadError(w, err)
		return
	}
	current, err := s.readDirectorBoardInputs(tx, id, rec, pack)
	if err != nil {
		s.directorLoadError(w, err)
		return
	}
	if makeDirectorBoardView(current, rec, pack).Revision != revision {
		s.writeErr(w, "ERR_CONFLICT", errDirectorAnalysisConflict.Error())
		return
	}
	rec.Proposal, rec.Assessments, rec.Topics, rec.Confirmed, rec.Choice = &out.Plan, out.Assessments, out.Topics, "", ""
	if len(out.Topics) > 0 {
		rec.Choice = director.Seal(out.Topics[0])
	}
	if err = saveDirectorBoardRecord(tx, current, rec, true); err == nil {
		err = tx.Commit()
	}
	if err != nil {
		s.writeErr(w, "ERR_DB", "保存编导结构失败，旧结构未覆盖。")
		return
	}
	s.Broadcast("director", struct{}{})
	s.writeDirectorBoardView(w, current, rec, pack, setup)
}

var errDirectorAnalysisConflict = errors.New("项目或素材已更新，请重新载入编导工作台。")

func (s *Server) snapshotDirectorAnalysis(id, revision string, pack director.RulePack) (directorBoardInputs, error) {
	s.directorMu.Lock()
	defer s.directorMu.Unlock()
	var out directorBoardInputs
	tx, err := s.Store.DB.Begin()
	if err != nil {
		return out, err
	}
	defer tx.Rollback()
	rec, err := readDirectorBoard(tx, id)
	if err != nil {
		return out, err
	}
	out, err = s.readDirectorBoardInputs(tx, id, rec, pack)
	if err == nil && makeDirectorBoardView(out, rec, pack).Revision != revision {
		err = errDirectorAnalysisConflict
	}
	return out, err
}

func hasAnalyzableReference(in directorBoardInputs) bool {
	for _, src := range in.Sources {
		if src.URL != "" {
			return true
		}
	}
	return false
}
