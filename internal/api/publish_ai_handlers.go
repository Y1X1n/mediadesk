package api

import (
	"context"
	"encoding/json"
	"net/http"
	"strings"
	"time"
)

// ---------- publish AI ----------

func (s *Server) handlePublishSuggestTitles(w http.ResponseWriter, args []json.RawMessage) {
	if !s.aiOrErr(w) {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 180*time.Second)
	defer cancel()
	result, err := s.AI.SuggestTitles(ctx, firstArgString(args, argObject(args, 0), "projectId"))
	if err != nil {
		s.writeErr(w, "ERR_PROVIDER_REQUEST", err.Error())
		return
	}
	writeOK(w, result)
}

func (s *Server) handlePublishAnalyze(w http.ResponseWriter, args []json.RawMessage) {
	if !s.aiOrErr(w) {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 180*time.Second)
	defer cancel()
	id := firstArgString(args, argObject(args, 0), "recordId")
	before, err := s.reviewScope(s.Store.DB, id)
	if err != nil || (len(args) > 1 && argString(args, 1) != before.record.ReviewVersion) {
		s.writeErr(w, "ERR_CONFLICT", "发布记录已变化，请刷新后再复盘。")
		return
	}
	result, err := s.AI.AnalyzePublishReview(ctx, id)
	if err != nil {
		s.writeErr(w, "ERR_PROVIDER_REQUEST", err.Error())
		return
	}
	after, err := s.reviewScope(s.Store.DB, id)
	if err != nil || before.version != after.version {
		s.writeErr(w, "ERR_CONFLICT", "复盘期间记录、稿件或账号发生变化，请刷新后重试。")
		return
	}
	result["recordId"], result["accountId"], result["contextVersion"] = id, before.owner, before.version
	writeOK(w, result)
}

// ---------- cards generate / media cover ----------

func (s *Server) handleCardsGenerate(w http.ResponseWriter, args []json.RawMessage) {
	if !s.aiOrErr(w) {
		return
	}
	obj := argObject(args, 0)
	deckID := strField(obj, "deckId")
	sourceText := strField(obj, "sourceText")
	count := 4
	if v, ok := obj["count"].(float64); ok {
		switch int(v) {
		case 4, 6, 8:
			count = int(v)
		}
	}
	deck, err := s.getDeck(deckID)
	if err != nil {
		s.writeErr(w, "ERR_NOT_FOUND", "贴图作品不存在。")
		return
	}
	if !s.checkCardRevision(w, obj, deck) {
		return
	}
	if len([]rune(strings.TrimSpace(sourceText))) < 20 {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "源稿太短，无法拆卡。")
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 240*time.Second)
	defer cancel()
	slides, err := s.AI.GenerateSlidesForText(ctx, sourceText, count)
	if err != nil {
		s.writeErr(w, "ERR_PROVIDER_REQUEST", err.Error())
		return
	}
	s.writeCardVersion(w, deck, deck.Title, deck.ThemeID, deck.PublishStatus, cardsJSON(slides))
}

func (s *Server) handleMediaSuggestCoverPrompt(w http.ResponseWriter, args []json.RawMessage) {
	if !s.aiOrErr(w) {
		return
	}
	projectID := argString(args, 0)
	if projectID == "" {
		projectID = strField(argObject(args, 0), "projectId")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 120*time.Second)
	defer cancel()
	prompt, err := s.AI.SuggestCoverPrompt(ctx, projectID)
	if err != nil {
		s.writeErr(w, "ERR_PROVIDER_REQUEST", err.Error())
		return
	}
	writeOK(w, map[string]any{"prompt": prompt})
}

func (s *Server) handleMediaGenerateCover(w http.ResponseWriter, args []json.RawMessage) {
	if !s.aiOrErr(w) {
		return
	}
	obj := argObject(args, 0)
	ctx, cancel := context.WithTimeout(context.Background(), 240*time.Second)
	defer cancel()
	asset, prompt, err := s.AI.GenerateCover(ctx, strField(obj, "projectId"), strField(obj, "prompt"), strField(obj, "aspectRatio"), strField(obj, "kind"))
	if err != nil {
		s.writeErr(w, "ERR_PROVIDER_REQUEST", err.Error())
		return
	}
	writeOK(w, map[string]any{"asset": asset, "prompt": prompt})
}
