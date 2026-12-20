package api

import (
	"context"
	"encoding/json"
	"fmt"
	"maps"
	"net/http"
	"slices"
	"strings"
	"unicode/utf8"

	"mediadesk-go/internal/ai"
	"mediadesk-go/internal/corpus"
)

func (s *Server) directorRecipientAllowed(w http.ResponseWriter, proof string) bool {
	if !s.aiOrErr(w) {
		return false
	}
	if proof == "" {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "先选择分析模型并确认接收方。")
		return false
	}
	target, ok := s.AI.ConfiguredUtility()
	if !ok || target.Proof != proof {
		s.writeErr(w, "ERR_CONFLICT", "分析模型已变化，请重新载入后核对接收方。")
		return false
	}
	return true
}

func (s *Server) directorDeclaredJSON(ctx context.Context, destination, system, prompt string, max int) (map[string]any, error) {
	text, err := s.AI.CompleteDeclaredUtilityLimited(ctx, destination, system,
		prompt+"\n\n严格输出一个 JSON 对象，不要 Markdown 代码围栏，不要任何额外解释。", max)
	if err != nil {
		return nil, err
	}
	return ai.ExtractJSONObject(text)
}

// Compatibility clients keep their URLs; the provider only receives short
// excerpts and ephemeral source IDs.
func legacySourceExcerpts(sources map[string]string) (map[string]string, map[string]string) {
	excerpts, links := map[string]string{}, map[string]string{}
	for i, u := range slices.Sorted(maps.Keys(sources)) {
		k := fmt.Sprintf("r%d", i+1)
		excerpts[k], links[k] = boundedDirectorText(sources[u], 1000), u
	}
	return excerpts, links
}

func legacyTextBeats(raw []byte, excerpts, links, fullText map[string]string) ([]directorBeat, bool) {
	var items []struct {
		Quote    string `json:"quote"`
		SourceID string `json:"sourceId"`
	}
	if json.Unmarshal(raw, &items) != nil || len(items) != len(legacyTextMoves) {
		return nil, false
	}
	beats := make([]directorBeat, 0, len(items))
	for i, item := range items {
		quote := corpus.Normalize(item.Quote)
		if utf8.RuneCountInString(quote) < 6 || utf8.RuneCountInString(quote) > 120 || !strings.Contains(excerpts[item.SourceID], quote) {
			return nil, false
		}
		link := links[item.SourceID]
		source, err := corpus.ParseTranscript(fullText[link])
		if err != nil || source.Locate(quote).Count != 1 {
			return nil, false
		}
		beats = append(beats, directorBeat{Move: legacyTextMoves[i], Quote: quote, URL: link})
	}
	return beats, true
}
