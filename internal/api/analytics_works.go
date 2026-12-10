package api

import (
	"encoding/json"
	"net/http"
	"strings"
)

func (s *Server) handleAnalyticsListWorks(w http.ResponseWriter, args []json.RawMessage) {
	if s.Analytics == nil {
		s.writeErr(w, "ERR_UNSUPPORTED", "分析服务未初始化。")
		return
	}
	obj := argObject(args, 0)
	channelID := strField(obj, "channelId")
	if channelID == "" {
		channelID = argString(args, 0)
	}
	limit := 200
	if v, ok := obj["limit"].(float64); ok && v > 0 {
		limit = int(v)
	}
	offset := 0
	if v, ok := obj["offset"].(float64); ok && v > 0 {
		offset = int(v)
	}
	keyword := strings.ToLower(strings.TrimSpace(strField(obj, "keyword")))
	works, err := s.Analytics.ListChannelWorks(channelID, 10000)
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	filtered := []any{}
	for _, work := range works {
		if keyword != "" && !strings.Contains(strings.ToLower(work.Title), keyword) {
			continue
		}
		filtered = append(filtered, work)
	}
	if offset > 0 {
		if offset >= len(filtered) {
			filtered = []any{}
		} else {
			filtered = filtered[offset:]
		}
	}
	if len(filtered) > limit {
		filtered = filtered[:limit]
	}
	writeOK(w, filtered)
}

func (s *Server) handleAnalyticsWorkSnapshots(w http.ResponseWriter, args []json.RawMessage) {
	if s.Analytics == nil {
		s.writeErr(w, "ERR_UNSUPPORTED", "分析服务未初始化。")
		return
	}
	obj := argObject(args, 0)
	channelID := strField(obj, "channelId")
	itemID := strField(obj, "itemId")
	if itemID == "" {
		itemID = strField(obj, "platformItemId")
	}
	snapshots, err := s.Analytics.ListWorkMetricSnapshots(channelID, itemID)
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	writeOK(w, snapshots)
}
