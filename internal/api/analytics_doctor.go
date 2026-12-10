package api

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"

	"mediadesk-go/internal/collectors"
)

func (s *Server) handlePlatformDoctor(w http.ResponseWriter, args []json.RawMessage) {
	if !s.collectorOrErr(w) {
		return
	}
	obj := argObject(args, 0)
	platform := strField(obj, "platform")
	if platform == "" {
		platform = argString(args, 0)
	}
	channelID := strField(obj, "channelId")
	result, err := s.Collector.PlatformDoctor(context.Background(), platform, channelID)
	if err != nil {
		s.writeErr(w, "ERR_IO", err.Error())
		return
	}
	writeOK(w, result)
}

func (s *Server) handleSyncAll(w http.ResponseWriter, args []json.RawMessage) {
	if !s.collectorOrErr(w) {
		return
	}
	obj := argObject(args, 0)
	channelID := strField(obj, "channelId")
	if channelID == "" {
		channelID = strField(obj, "id")
	}
	if channelID == "" {
		channelID = argString(args, 0)
	}
	result, err := s.Collector.SyncAll(context.Background(), channelID)
	if err != nil {
		var gateErr *collectors.HumanGateError
		if errors.As(err, &gateErr) {
			s.writeErr(w, "ERR_NEEDS_HUMAN_ACTION", gateErr.Reason+"。请在专用 Chrome 窗口完成登录或验证后重试。")
			return
		}
		s.writeErr(w, "ERR_IO", err.Error())
		return
	}
	writeOK(w, result)
}
