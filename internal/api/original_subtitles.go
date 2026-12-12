package api

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
)

// Original transcripts live on individual assets. The compare-and-set at
// commit time closes the gap between the UI's preflight and a late ASR reply.
func subtitleVersion(raw sql.NullString) string {
	return fmt.Sprintf("%x", sha256.Sum256([]byte(raw.String)))
}

func (s *Server) originalAsset(w http.ResponseWriter, args []json.RawMessage) (MediaAsset, bool) {
	obj := argObject(args, 0)
	id := strField(obj, "assetId")
	if id == "" {
		id = argString(args, 0)
	}
	a, err := s.getAsset(id)
	project, scoped := obj["projectId"]
	if err != nil || (scoped && project != a.ProjectID) || (a.Kind != "video" && a.Kind != "audio") {
		s.writeErr(w, "ERR_NOT_FOUND", "当前项目没有此音视频素材。")
		return MediaAsset{}, false
	}
	if value, ok := obj["expectedVersion"]; ok && value != a.SubtitleVersion {
		writeSubtitleConflict(s, w)
		return MediaAsset{}, false
	}
	return a, true
}

func writeSubtitleConflict(s *Server, w http.ResponseWriter) {
	s.writeErr(w, "ERR_SUBTITLE_CONFLICT", "此素材的原始字幕已更新，本次没有覆盖新版。请先核对字幕。")
}

func (s *Server) commitSubtitles(w http.ResponseWriter, a MediaAsset, cues []SubtitleCue, provider, timing string) (MediaAsset, bool) {
	if len(cues) == 0 {
		s.writeErr(w, "ERR_EMPTY_TRANSCRIPT", "没有收到有效字幕，原始字幕和未保存的校对均已保留。")
		return MediaAsset{}, false
	}
	for i, c := range cues {
		if strings.TrimSpace(c.Text) == "" || c.StartMs < 0 || c.EndMs <= c.StartMs || (a.DurationMs != nil && *a.DurationMs > 0 && c.EndMs > *a.DurationMs) || (i > 0 && c.StartMs < cues[i-1].StartMs) {
			s.writeErr(w, "ERR_INVALID_ARGUMENT", fmt.Sprintf("第 %d 条字幕的文字或时间无效，本次未替换原始字幕。", i+1))
			return MediaAsset{}, false
		}
	}
	payload, err := json.Marshal(map[string]any{"cues": cues, "provider": provider, "timingMode": timing})
	if err != nil {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "字幕格式无效。")
		return MediaAsset{}, false
	}
	result, err := s.Store.DB.Exec(`UPDATE media_assets SET asr_json = ? WHERE id = ? AND project_id = ? AND asr_json IS ?`, string(payload), a.ID, a.ProjectID, a.asrSnapshot)
	if err != nil {
		s.writeErr(w, "ERR_DB", "保存字幕失败，请重试。")
		return MediaAsset{}, false
	}
	n, err := result.RowsAffected()
	if err != nil || n != 1 {
		writeSubtitleConflict(s, w)
		return MediaAsset{}, false
	}
	a.asrSnapshot = sql.NullString{String: string(payload), Valid: true}
	a.SubtitleVersion = subtitleVersion(a.asrSnapshot)
	a.ASR = cues
	return a, true
}

type transcriptionKey struct {
	server *Server
	asset  string
}
type transcription struct {
	requestID  string
	cancel     context.CancelFunc
	mu         sync.Mutex
	committing bool
}

var transcribeCancels sync.Map // transcriptionKey -> *transcription

func (s *Server) handleMediaAbortTranscribe(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	abort := false
	if item, active := transcribeCancels.Load(transcriptionKey{s, strField(obj, "assetId")}); active {
		job := item.(*transcription)
		job.mu.Lock()
		if !job.committing && job.requestID == strField(obj, "requestId") {
			job.cancel()
			abort = true
		}
		job.mu.Unlock()
	}
	writeOK(w, map[string]any{"aborted": abort})
}

// Both file import and original SRT export reserve a new filename. In
// particular clip.mp4 must never overwrite an imported clip.srt.
func reserveMediaFile(dir, name string) (*os.File, error) {
	if !filepath.IsLocal(name) || filepath.Base(name) != name || strings.ContainsAny(name, "/\\:\x00") {
		return nil, fmt.Errorf("文件名不合法")
	}
	parent := filepath.Dir(dir)
	for _, p := range []string{filepath.Dir(parent), parent, dir} {
		st, err := os.Lstat(p)
		if err != nil || !st.IsDir() || st.Mode()&(os.ModeSymlink|os.ModeIrregular) != 0 {
			return nil, fmt.Errorf("项目素材目录不可用")
		}
	}
	root, err := os.OpenRoot(dir)
	if err != nil {
		return nil, err
	}
	defer root.Close()
	ext := filepath.Ext(name)
	stem := strings.TrimSuffix(name, ext)
	candidate := name
	for i := 2; i <= 1001; i++ {
		file, err := root.OpenFile(candidate, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0644)
		if err == nil || !os.IsExist(err) {
			return file, err
		}
		candidate = fmt.Sprintf("%s (%d)%s", stem, i, ext)
	}
	return nil, fmt.Errorf("同名文件过多，请更换名称")
}

func copyNewMedia(src, dir, name string) (string, error) {
	in, err := os.Open(src)
	if err != nil {
		return "", err
	}
	defer in.Close()
	out, err := reserveMediaFile(dir, name)
	if err != nil {
		return "", err
	}
	_, writeErr := io.Copy(out, in)
	closeErr := out.Close()
	if writeErr != nil || closeErr != nil {
		_ = os.Remove(out.Name())
		return "", fmt.Errorf("复制未完成")
	}
	return filepath.Base(out.Name()), nil
}
