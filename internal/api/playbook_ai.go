package api

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"net/http"
	"strings"

	"mediadesk-go/internal/playbook"
	"mediadesk-go/internal/store"
)

// handlePlaybookGenerateMatrix sends only the product's fact register and
// audience note to the user-confirmed online model and saves validated matrix
// candidates without silently overwriting existing ideas.
func (s *Server) handlePlaybookGenerateMatrix(ctx context.Context, w http.ResponseWriter, args []json.RawMessage) {
	productID := strings.TrimSpace(argString(args, 0))
	opts := argObject(args, 1)
	if productID == "" {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "缺少商品档案 ID。")
		return
	}
	if !s.directorRecipientAllowed(w, strField(opts, "destination")) {
		return
	}
	prod, err := s.Store.GetPlaybookProduct(productID)
	if errors.Is(err, sql.ErrNoRows) {
		s.writeErr(w, "ERR_NOT_FOUND", "商品档案不存在。")
		return
	}
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	factRows, err := s.Store.ListPlaybookFacts(productID)
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	factMap := map[string]playbook.Fact{}
	inputFacts := []playbook.MatrixFact{}
	reliable := 0
	for _, r := range factRows {
		def, _ := playbook.FieldOf(r.FieldKey)
		f := playbook.Fact{Field: r.FieldKey, Value: r.ValueText, Status: r.Status, Source: r.SourceNote}
		factMap[r.FieldKey] = f
		inputFacts = append(inputFacts, playbook.MatrixFact{
			Field: r.FieldKey, Label: def.Label, Value: r.ValueText, Status: r.Status,
		})
		if r.ValueText != "" && playbook.Reliable(r.Status) {
			reliable++
		}
	}
	if reliable == 0 {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "请至少填写一条有依据的商品事实，再生成内容矩阵。")
		return
	}
	existingRows, err := s.Store.ListPlaybookIdeas(productID)
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	existing := []string{}
	for _, r := range existingRows {
		var it playbook.Idea
		if json.Unmarshal([]byte(r.IdeaJSON), &it) == nil && it.Angle != "" {
			existing = append(existing, it.Angle+" / "+it.Audience)
		}
	}
	count, ok := intField(opts, "count")
	if !ok || count < 3 {
		count = 8
	}
	if count > 20 {
		count = 20
	}
	reqPayload, _ := json.Marshal(playbook.MatrixInput{
		Product:  prod.Name,
		Market:   prod.Market,
		Platform: prod.Platform,
		Note:     prod.AudienceNote,
		Focus:    strings.TrimSpace(strField(opts, "focus")),
		Count:    count,
		Facts:    inputFacts,
		Existing: existing,
	})
	raw, err := s.AI.CompleteDeclaredUtilityLimited(ctx, strField(opts, "destination"),
		playbook.MatrixInstructions,
		string(reqPayload)+"\n\n严格输出一个 JSON 对象，不要 Markdown 代码围栏，不要额外解释。", 6000)
	if err != nil {
		s.writeErr(w, "ERR_AI", err.Error())
		return
	}
	candidates, dropped, err := playbook.ReadMatrix(raw, factMap, count)
	if err != nil {
		s.writeErr(w, "ERR_AI", err.Error())
		return
	}
	now := store.NowISO()
	created := 0
	for _, cand := range candidates {
		code, err := s.Store.NextPlaybookIdeaCode(productID)
		if err != nil {
			s.writeErr(w, "ERR_DB", err.Error())
			return
		}
		ideaJSON, _ := json.Marshal(cand.Idea)
		scoresJSON, _ := json.Marshal(cand.Scores)
		if err := s.Store.InsertPlaybookIdea(store.PlaybookIdeaRow{
			ID: newUUID(), ProductID: productID, Code: code,
			IdeaJSON: string(ideaJSON), ScoresJSON: string(scoresJSON),
			FactConflict: false, State: "active", ReviewedFactRev: prod.FactRevision,
			CreatedAt: now, UpdatedAt: now,
		}); err != nil {
			s.writeErr(w, "ERR_DB", err.Error())
			return
		}
		created++
	}
	detail, err := s.buildPlaybookDetail(productID)
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	writeOK(w, map[string]any{"detail": detail, "created": created, "dropped": dropped})
}
