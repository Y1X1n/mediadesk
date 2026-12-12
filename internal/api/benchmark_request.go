package api

import (
	"context"
	"encoding/json"
	"net/http"
	"strings"
	"sync"
)

// A request belongs to one application instance. Cancellation and saving both
// claim the same entry: only one can win, even if a provider replies late.
type benchmarkRequest struct {
	server *Server
	id     string
}

var benchmarkPending sync.Map // benchmarkRequest -> *context.CancelFunc

func (s *Server) handleBenchmarkCancel(w http.ResponseWriter, args []json.RawMessage) {
	id := strField(argObject(args, 0), "requestId")
	if id == "" {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "缺少请求标识。")
		return
	}
	cancel, ok := benchmarkPending.LoadAndDelete(benchmarkRequest{s, id})
	if ok {
		(*cancel.(*context.CancelFunc))()
	}
	writeOK(w, map[string]bool{"cancelled": ok})
}

func validBenchmarkStrings(v any, min, max int) bool {
	arr, ok := v.([]any)
	if !ok || len(arr) < min || len(arr) > max {
		return false
	}
	for _, item := range arr {
		if s, ok := item.(string); !ok || strings.TrimSpace(s) == "" {
			return false
		}
	}
	return true
}

func validBenchmarkReport(report map[string]any, creators []Creator) bool {
	fields := func(obj map[string]any, keys ...string) bool {
		for _, k := range keys {
			if s, ok := obj[k].(string); !ok || strings.TrimSpace(s) == "" {
				return false
			}
		}
		return true
	}
	if !validBenchmarkStrings(report["commonPatterns"], 3, 6) {
		return false
	}
	pending := map[string]string{}
	for _, c := range creators {
		pending[c.ID] = c.Name
	}
	for _, raw := range anySlice(report["eachCreatorEdge"]) {
		obj, _ := raw.(map[string]any)
		if !fields(obj, "creatorId", "name", "moat") || !validBenchmarkStrings(obj["copyable"], 0, 20) || !validBenchmarkStrings(obj["notCopyable"], 0, 20) {
			return false
		}
		id := obj["creatorId"].(string)
		if name, exists := pending[id]; !exists || name != obj["name"] {
			return false
		}
		delete(pending, id)
	}
	gaps := anySlice(report["blueOceanGaps"])
	if len(pending) > 0 || len(gaps) < 3 || len(gaps) > 5 {
		return false
	}
	for _, raw := range gaps {
		obj, _ := raw.(map[string]any)
		if !fields(obj, "gap", "evidence", "angle") {
			return false
		}
	}
	for _, raw := range anySlice(report["actionableTopics"]) {
		obj, _ := raw.(map[string]any)
		if !fields(obj, "title", "angle", "whyItWorks", "frameworkId") || !validBenchmarkStrings(obj["factHints"], 2, 5) {
			return false
		}
	}
	return true
}
