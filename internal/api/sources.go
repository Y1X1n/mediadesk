package api

import (
	"context"
	"encoding/json"
	"net/http"
)

func (s *Server) handleSourcesList(w http.ResponseWriter, args []json.RawMessage) {
	if s.Sources == nil {
		s.writeErr(w, "ERR_UNSUPPORTED", "数据源服务未初始化。")
		return
	}
	list, err := s.Sources.List()
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	writeOK(w, list)
}

func (s *Server) handleSourcesTest(w http.ResponseWriter, args []json.RawMessage) {
	if s.Sources == nil {
		s.writeErr(w, "ERR_UNSUPPORTED", "数据源服务未初始化。")
		return
	}
	id := strField(argObject(args, 0), "id")
	if id == "" {
		id = argString(args, 0)
	}
	view, err := s.Sources.Test(context.Background(), id)
	if err != nil {
		s.writeErr(w, "ERR_INVALID", err.Error())
		return
	}
	writeOK(w, view)
}
