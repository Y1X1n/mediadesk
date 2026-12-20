package api

import (
	"context"
	"encoding/json"
	"net/http"
	"strings"

	"mediadesk-go/internal/analytics"
)

func (s *Server) handleHotspotTrends(ctx context.Context, w http.ResponseWriter, args []json.RawMessage) {
	id := argString(args, 0)
	f, err := s.getNewsFeed(id)
	if err != nil || !strings.HasPrefix(f.Category, "hotspot-") {
		s.writeErr(w, "ERR_NOT_FOUND", "找不到该热点源。")
		return
	}
	entries, times, err := s.Store.FeedHistory(ctx, id)
	if err != nil {
		s.writeErr(w, "ERR_DB", "暂时无法读取采集记录。")
		return
	}
	writeOK(w, map[string]any{"feedId": id, "times": times, "items": analytics.Trends(entries)})
}

func (s *Server) handleHotspotTrace(ctx context.Context, w http.ResponseWriter, args []json.RawMessage) {
	query := strings.TrimSpace(argString(args, 0))
	if query == "" || len([]rune(query)) > 100 {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "请输入 1 至 100 字的标题关键词。")
		return
	}
	result, err := s.Store.TraceTopic(ctx, query)
	if err != nil {
		s.writeErr(w, "ERR_DB", "暂时无法读取跨榜记录。")
		return
	}
	writeOK(w, result)
}
