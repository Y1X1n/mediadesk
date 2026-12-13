package api

import (
	"encoding/json"
	"errors"
	"net/http"
	"os"
	"path/filepath"
	"strings"

	"mediadesk-go/internal/edit"
)

func (s *Server) writeEditErr(w http.ResponseWriter, err error) {
	var editErr *edit.Error
	if errors.As(err, &editErr) {
		s.writeErr(w, editErr.Code, editErr.Message)
		return
	}
	s.writeErr(w, "ERR_INTERNAL", err.Error())
}

func timelineProjectID(args []json.RawMessage) string {
	obj := argObject(args, 0)
	projectID := strField(obj, "projectId")
	if projectID == "" {
		projectID = argString(args, 0)
	}
	return projectID
}

func boolFieldDefault(obj map[string]any, key string, fallback bool) bool {
	if v, ok := obj[key].(bool); ok {
		return v
	}
	return fallback
}

func intField(obj map[string]any, key string) (int, bool) {
	v, ok := obj[key].(float64)
	if !ok {
		return 0, false
	}
	return int(v), true
}

func (s *Server) handleTimelineGet(w http.ResponseWriter, args []json.RawMessage) {
	projectID := timelineProjectID(args)
	t, err := s.editManager().GetTimeline(projectID)
	if err != nil {
		s.writeEditErr(w, err)
		return
	}
	writeOK(w, edit.View(t))
}

func decodeTimeline(args []json.RawMessage) (edit.Timeline, bool) {
	obj := argObject(args, 0)
	var raw any
	if v, ok := obj["timeline"]; ok {
		raw = v
	} else if len(args) > 1 {
		raw = json.RawMessage(args[1])
	}
	if raw == nil {
		return edit.Timeline{}, false
	}
	data, err := json.Marshal(raw)
	if err != nil {
		return edit.Timeline{}, false
	}
	var tl edit.Timeline
	if err := json.Unmarshal(data, &tl); err != nil {
		return edit.Timeline{}, false
	}
	return tl, true
}

func (s *Server) handleTimelineSave(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	projectID := strField(obj, "projectId")
	tl, ok := decodeTimeline(args)
	if !ok {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "缺少 timeline 对象。")
		return
	}
	if projectID != "" {
		tl.ProjectID = projectID
	}
	if tl.ProjectID == "" {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "缺少 projectId。")
		return
	}
	rebuild := boolFieldDefault(obj, "rebuild", false)
	var (
		saved edit.Timeline
		err   error
	)
	if rebuild {
		saved, err = s.editManager().UpdateTimeline(tl, true)
	} else {
		saved, err = s.editManager().SaveTimeline(tl)
	}
	if err != nil {
		s.writeEditErr(w, err)
		return
	}
	writeOK(w, edit.View(saved))
}

func (s *Server) handleTimelineSetSource(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	projectID := strField(obj, "projectId")
	assetID := strField(obj, "assetId")
	if projectID == "" || assetID == "" {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "需要 projectId 与 assetId。")
		return
	}
	t, err := s.editManager().SetSource(projectID, assetID)
	if err != nil {
		s.writeEditErr(w, err)
		return
	}
	writeOK(w, edit.View(t))
}

func decodeCleanRequest(obj map[string]any) (edit.CleanRequest, error) {
	raw := obj
	if nested, ok := obj["options"].(map[string]any); ok {
		raw = nested
	}
	data, err := json.Marshal(raw)
	if err != nil {
		return edit.CleanRequest{}, err
	}
	var req edit.CleanRequest
	if err := json.Unmarshal(data, &req); err != nil {
		return edit.CleanRequest{}, err
	}
	return req, nil
}

func (s *Server) handleTimelineAutoClean(w http.ResponseWriter, args []json.RawMessage) {
	projectID := timelineProjectID(args)
	if projectID == "" {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "缺少 projectId。")
		return
	}
	req, err := decodeCleanRequest(argObject(args, 0))
	if err != nil {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "清理参数无效："+err.Error())
		return
	}
	view, err := s.editManager().AutoClean(projectID, req)
	if err != nil {
		s.writeEditErr(w, err)
		return
	}
	writeOK(w, view)
}

func (s *Server) handleTimelineSetCueEnabled(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	projectID := strField(obj, "projectId")
	cueID := strField(obj, "cueId")
	enabled, ok := obj["enabled"].(bool)
	if projectID == "" || cueID == "" || !ok {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "需要 projectId、cueId 与 enabled。")
		return
	}
	view, err := s.editManager().SetCueEnabled(projectID, cueID, enabled)
	if err != nil {
		s.writeEditErr(w, err)
		return
	}
	writeOK(w, view)
}

func (s *Server) handleTimelineDeleteCue(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	projectID := strField(obj, "projectId")
	cueID := strField(obj, "cueId")
	if projectID == "" || cueID == "" {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "需要 projectId 与 cueId。")
		return
	}
	view, err := s.editManager().DeleteCue(projectID, cueID)
	if err != nil {
		s.writeEditErr(w, err)
		return
	}
	writeOK(w, view)
}

func (s *Server) handleTimelineRemoveCueText(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	projectID := strField(obj, "projectId")
	cueID := strField(obj, "cueId")
	start, okStart := intField(obj, "startOffset")
	end, okEnd := intField(obj, "endOffset")
	if !okStart {
		start, okStart = intField(obj, "start")
	}
	if !okEnd {
		end, okEnd = intField(obj, "end")
	}
	if projectID == "" || cueID == "" || !okStart || !okEnd {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "需要 projectId、cueId、startOffset 与 endOffset。")
		return
	}
	view, err := s.editManager().RemoveCueText(projectID, cueID, start, end)
	if err != nil {
		s.writeEditErr(w, err)
		return
	}
	writeOK(w, view)
}

func (s *Server) handleTimelineExportSrt(w http.ResponseWriter, args []json.RawMessage) {
	projectID := timelineProjectID(args)
	var expected *int
	if revision, ok := argObject(args, 0)["expectedRevision"]; ok {
		n, ok := revision.(float64)
		if !ok || n < 0 || float64(int(n)) != n {
			s.writeErr(w, "ERR_INVALID_ARGUMENT", "时间线版本不合法。")
			return
		}
		val := int(n)
		expected = &val
	}
	content, relPath, err := s.editManager().ExportSRTAt(projectID, expected)
	if err != nil {
		s.writeEditErr(w, err)
		return
	}
	writeOK(w, map[string]any{
		"content":  content,
		"relPath":  relPath,
		"fileName": filepath.Base(relPath),
	})
}

func decodeRenderOptions(obj map[string]any) (edit.RenderOptions, error) {
	raw := obj
	if nested, ok := obj["options"].(map[string]any); ok {
		raw = nested
	}
	data, err := json.Marshal(raw)
	if err != nil {
		return edit.RenderOptions{}, err
	}
	var opts edit.RenderOptions
	if err := json.Unmarshal(data, &opts); err != nil {
		return edit.RenderOptions{}, err
	}
	return opts, nil
}

func (s *Server) handleTimelineRender(w http.ResponseWriter, args []json.RawMessage) {
	projectID := timelineProjectID(args)
	if projectID == "" {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "缺少 projectId。")
		return
	}
	opts, err := decodeRenderOptions(argObject(args, 0))
	if err != nil {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "渲染参数无效："+err.Error())
		return
	}
	job, err := s.editManager().StartRender(projectID, opts)
	if err != nil {
		s.writeEditErr(w, err)
		return
	}
	writeOK(w, job)
}

func (s *Server) handleTimelineRenderStatus(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	jobID := strField(obj, "jobId")
	var (
		job edit.RenderJob
		ok  bool
	)
	if jobID != "" {
		job, ok = s.editManager().RenderJob(jobID)
	} else if projectID := strField(obj, "projectId"); projectID != "" {
		job, ok = s.editManager().JobForProject(projectID)
	}
	if !ok {
		s.writeErr(w, "ERR_NOT_FOUND", "渲染任务不存在。")
		return
	}
	writeOK(w, job)
}

func (s *Server) handleTimelineCancelRender(w http.ResponseWriter, args []json.RawMessage) {
	jobID := strField(argObject(args, 0), "jobId")
	if jobID == "" {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "缺少 jobId。")
		return
	}
	writeOK(w, map[string]any{"cancelled": s.editManager().CancelRender(jobID)})
}

func (s *Server) handleTimelinePresets(w http.ResponseWriter, args []json.RawMessage) {
	writeOK(w, map[string]any{
		"subtitlePresets":    edit.SubtitlePresets(),
		"defaultStyle":       edit.DefaultSubtitleStyle(),
		"defaultClean":       edit.DefaultCleanOptions(),
		"defaultRender":      edit.DefaultRenderSettings(),
		"defaultFillerWords": edit.DefaultFillerWords,
	})
}

// handleProjectMedia serves project media/exports with Range support so the
// renderer can preview source clips and finished MP4s in an HTML5 <video>.
func (s *Server) handleProjectMedia(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		w.WriteHeader(http.StatusMethodNotAllowed)
		return
	}
	rest := strings.TrimPrefix(r.URL.Path, "/project-media/")
	rest = strings.TrimPrefix(rest, "/")
	parts := strings.SplitN(rest, "/", 2)
	if len(parts) != 2 || parts[0] == "" || parts[1] == "" {
		s.writeErr(w, "ERR_NOT_FOUND", "媒体文件不存在。")
		return
	}
	projectID := parts[0]
	relPath := parts[1]
	mgr := s.editManager()
	if r.URL.Query().Has("delivery") {
		f, delivery, err := mgr.OpenDelivery(projectID, r.URL.Query().Get("delivery"))
		if err != nil {
			http.Error(w, "交付已失效，请在本项目中重新导出。", http.StatusNotFound)
			return
		}
		defer f.Close()
		if relPath != "exports/"+delivery.FileName {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Cache-Control", "private, no-store")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		info, err := f.Stat()
		if err != nil {
			http.NotFound(w, r)
			return
		}
		if delivery.Kind == "srt" {
			w.Header().Set("Content-Type", "text/plain; charset=utf-8")
		}
		http.ServeContent(w, r, delivery.FileName, info.ModTime(), f)
		return
	}
	target, _, err := mgr.ProjectMediaURLPath(projectID, relPath)
	if err != nil {
		s.writeEditErr(w, err)
		return
	}
	root, err := mgr.ProjectRoot(projectID)
	if err != nil {
		s.writeEditErr(w, err)
		return
	}
	evalRoot, err := filepath.EvalSymlinks(root)
	if err != nil {
		s.writeErr(w, "ERR_NOT_FOUND", "项目目录不存在。")
		return
	}
	evalTarget, err := filepath.EvalSymlinks(target)
	if err != nil {
		s.writeErr(w, "ERR_NOT_FOUND", "媒体文件不存在。")
		return
	}
	relCheck, err := filepath.Rel(evalRoot, evalTarget)
	if err != nil || strings.HasPrefix(relCheck, "..") {
		s.writeErr(w, "ERR_PATH_TRAVERSAL", "路径超出项目目录。")
		return
	}
	info, err := os.Stat(evalTarget)
	if err != nil || info.IsDir() {
		s.writeErr(w, "ERR_NOT_FOUND", "媒体文件不存在。")
		return
	}
	w.Header().Set("Cache-Control", "private, max-age=0")
	http.ServeFile(w, r, evalTarget)
}

func (s *Server) handleTimelineDeliveries(w http.ResponseWriter, args []json.RawMessage) {
	projectID := timelineProjectID(args)
	items, err := s.editManager().Deliveries(projectID)
	if err != nil {
		s.writeEditErr(w, err)
		return
	}
	writeOK(w, map[string]any{"projectId": projectID, "items": items})
}

func (s *Server) handleTimelineOpenDelivery(w http.ResponseWriter, args []json.RawMessage) {
	projectID := timelineProjectID(args)
	id := strField(argObject(args, 0), "id")
	f, delivery, err := s.editManager().OpenDelivery(projectID, id)
	if err != nil {
		s.writeEditErr(w, err)
		return
	}
	defer f.Close()
	// Resolve the path solely from the verified receipt, never an RPC path.
	verified, _ := json.Marshal(map[string]string{"projectId": projectID, "relPath": "exports/" + delivery.FileName})
	s.handleMediaOpenPath(w, []json.RawMessage{verified})
}
