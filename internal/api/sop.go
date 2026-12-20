package api

import (
	"encoding/json"
	"net/http"

	"mediadesk-go/internal/playbook"
)

// The global SOP is the editable rule set every generative AI call reads
// (ai.CompleteText prepends it). 规则中心 per-product rules override when bound.
func (s *Server) handleSopGet(w http.ResponseWriter, _ []json.RawMessage) {
	if s.AI == nil {
		writeOK(w, playbook.DefaultProductRules())
		return
	}
	writeOK(w, s.AI.GlobalSOP())
}

func (s *Server) handleSopUpdate(w http.ResponseWriter, args []json.RawMessage) {
	var r playbook.ProductRules
	if len(args) == 0 || json.Unmarshal(args[0], &r) != nil {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "请提供 SOP 规则对象。")
		return
	}
	norm, msg := playbook.NormalizeRules(r)
	if msg != "" {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", msg)
		return
	}
	if err := s.Store.SetSetting("sop.rules", norm); err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	writeOK(w, norm)
}