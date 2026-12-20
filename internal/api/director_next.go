package api

import (
	"database/sql"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"unicode/utf8"

	"mediadesk-go/internal/director"
)

type projectAction struct {
	Stage    string `json:"stage"`
	Note     string `json:"note"`
	Label    string `json:"label"`
	Route    string `json:"route"`
	RecordID string `json:"recordId,omitempty"`
}

func (snap productionSnapshot) next(final bool) projectAction {
	board := snap.board
	newAction := func(stage, note, label, route string) projectAction {
		return projectAction{Stage: stage, Note: note, Label: label, Route: route}
	}
	switch snap.project.Stage {
	case "published":
		return newAction("已发布", "核对发布记录，补充实际播放与互动数据。", "打开复盘", "review")
	case "editing":
		return newAction("剪辑中", "接着整理原片、字幕和成片。", "继续剪辑", "media")
	}
	if board.State == string(director.NeedsRefresh) || board.State == string(director.Rejected) {
		return newAction("结构待复核", board.Status, "复核结构", "structure")
	}
	if board.State == string(director.NeedEvidence) {
		return newAction("待补证据", "核对缺少依据的段落，补充素材或撤下该段。", "检查证据", "structure")
	}
	if board.State == string(director.Review) {
		return newAction("结构待确认", fmt.Sprintf("核对 %d 段结构和引文，选好创作角度。", len(board.Beats)), "确认前复核", "structure")
	}
	if text := strings.TrimSpace(snap.script.Text); text != "" {
		if final || snap.project.Stage == "shooting" {
			return newAction("拍摄筹备", "查看提词稿和拍摄清单，核对本次拍摄安排。", "准备拍摄", "prep")
		}
		return newAction("已有初稿", fmt.Sprintf("主稿 %d 字，逐段核对信息、共鸣和朗读节奏。", utf8.RuneCountInString(text)), "逐段审稿", "audit")
	}
	if board.State == "confirmed" {
		return newAction("结构已确认", fmt.Sprintf("%d 段结构已就绪，按顺序写第一版口播。", len(board.Beats)), "按结构起稿", "draft")
	}
	if board.Goal == "" {
		return newAction("待定选题", "先写一句这条内容要给谁解决什么问题。", "确定目标", "goal")
	}
	if !snap.material {
		return newAction("待选对标", "选择有正文的作品，或导入原片链接和字幕。", "找对标", "materials")
	}
	return newAction("素材已就绪", "核对选入的素材，再分析选题和段落结构。", "去分析", "structure")
}

func (s *Server) handleDirectorNext(w http.ResponseWriter, id string) {
	snapshot, err := s.productionSnapshot(id, "")
	if err != nil {
		s.directorLoadError(w, err)
		return
	}
	var recordID string
	err = s.Store.DB.QueryRow("SELECT id FROM publish_records WHERE project_id=? AND status='published' ORDER BY published_at DESC,updated_at DESC LIMIT 1", id).Scan(&recordID)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		s.directorLoadError(w, err)
		return
	}
	if recordID != "" {
		writeOK(w, projectAction{Stage: "已发布", Note: "根据真实表现复盘，挑选下一条值得做的选题。", Label: "查看复盘", Route: "review", RecordID: recordID})
		return
	}
	var copyRecord copyStateRecord
	_, _ = s.Store.GetSetting(s.copyStateKey(id), &copyRecord)
	final := snapshot.project.copyStep == "final" && copyRecord.Step == "final" && copyRecord.SourceHash == copyDigest(snapshot.script.Text)
	writeOK(w, snapshot.next(final))
}
