package api

import (
	"encoding/json"
	"net/http"
	"unicode/utf8"

	"mediadesk-go/internal/corpus"
)

func (s *Server) handleDirectorLocate(w http.ResponseWriter, args []json.RawMessage) {
	input := argObject(args, 0)
	source, quote := strField(input, "text"), strField(input, "quote")
	if len(source) > 21000 || len(quote) > 1000 || utf8.RuneCountInString(corpus.Normalize(quote)) < 6 {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "请提供 6 字以上的原句；正文或引文不能超过长度限制。")
		return
	}
	t, err := corpus.ParseTranscript(source)
	if err != nil {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", err.Error())
		return
	}
	e := t.Locate(quote)
	if e.Count == 0 {
		s.writeErr(w, "ERR_NOT_FOUND", "原句未出现在正文中。请从原文复制，不能拿标题或字幕时间当依据。")
		return
	}
	writeOK(w, e)
}
