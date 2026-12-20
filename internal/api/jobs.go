package api

import (
	"encoding/json"
	"net/http"

	"mediadesk-go/internal/store"
)

func (s *Server) handleJobsCreate(w http.ResponseWriter, args []json.RawMessage) {
	if s.Jobs == nil {
		s.writeErr(w, "ERR_UNSUPPORTED", "任务服务未初始化。")
		return
	}
	obj := argObject(args, 0)
	typ := strField(obj, "type")
	if typ == "" {
		s.writeErr(w, "ERR_INVALID", "缺少任务类型 type。")
		return
	}
	payload := obj["payload"]
	if payload == nil {
		payload = map[string]any{}
	}
	payloadJSON, err := json.Marshal(payload)
	if err != nil {
		s.writeErr(w, "ERR_INVALID", "payload 序列化失败。")
		return
	}
	items := []store.JobItem{}
	if raw, ok := obj["items"].([]any); ok {
		for _, entry := range raw {
			m, ok := entry.(map[string]any)
			if !ok {
				continue
			}
			wid := strField(m, "workId")
			if wid == "" {
				continue
			}
			items = append(items, store.JobItem{WorkID: wid, Title: strField(m, "title")})
		}
	}
	job, dup, err := s.Store.CreateJob(strField(obj, "sourceId"), typ, strField(obj, "idempotencyKey"), string(payloadJSON), len(items))
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	if !dup && len(items) > 0 {
		if err := s.Store.AddJobItems(job.ID, items); err != nil {
			s.writeErr(w, "ERR_DB", err.Error())
			return
		}
	}
	writeOK(w, map[string]any{"job": job, "duplicate": dup})
}

func (s *Server) handleJobsGet(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	id := strField(obj, "id")
	if id == "" {
		id = argString(args, 0)
	}
	job, err := s.Store.GetJob(id)
	if err != nil {
		s.writeErr(w, "ERR_NOTFOUND", "任务不存在。")
		return
	}
	items, err := s.Store.ListJobItems(id)
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	writeOK(w, map[string]any{"job": job, "items": items})
}

func (s *Server) handleJobsList(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	limit := 100
	if v, ok := obj["limit"].(float64); ok && v > 0 {
		limit = int(v)
	}
	jobs, err := s.Store.ListJobs(limit)
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	writeOK(w, jobs)
}

func (s *Server) handleJobsCancel(w http.ResponseWriter, args []json.RawMessage) {
	id := strField(argObject(args, 0), "id")
	if err := s.Store.CancelJob(id); err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	writeOK(w, map[string]any{"id": id, "state": store.JobCancelled})
}

func (s *Server) handleJobsRetry(w http.ResponseWriter, args []json.RawMessage) {
	id := strField(argObject(args, 0), "id")
	n, err := s.Store.ResetFailedItems(id)
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	if err := s.Store.ResumeJob(id); err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	writeOK(w, map[string]any{"id": id, "requeued": n})
}

func (s *Server) handleJobsResume(w http.ResponseWriter, args []json.RawMessage) {
	id := strField(argObject(args, 0), "id")
	if err := s.Store.ResumeJob(id); err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	writeOK(w, map[string]any{"id": id, "state": store.JobQueued})
}
