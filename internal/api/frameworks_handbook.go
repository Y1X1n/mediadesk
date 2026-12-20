package api

import (
	_ "embed"
	"encoding/json"
	"net/http"
)

//go:embed copywriting_handbook.json
var copywritingHandbookJSON []byte

// handleFrameworksHandbook returns the embedded 文案思路 handbook (hooks,
// headline formulas, funnel diagnosis, writing gates). It is reference text
// only — no model calls, no external fetch.
func (s *Server) handleFrameworksHandbook(w http.ResponseWriter) {
	var handbook any
	if err := json.Unmarshal(copywritingHandbookJSON, &handbook); err != nil {
		s.writeErr(w, "ERR_INTERNAL", "文案思路手册读取失败。")
		return
	}
	writeOK(w, handbook)
}
