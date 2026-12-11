package api

import (
	"context"
	"encoding/json"
	"net/http"
	"strings"
	"time"

	"mediadesk-go/internal/store"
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
	result, err := s.AI.AnalyzePublishReview(ctx, firstArgString(args, argObject(args, 0), "recordId"))
	if err != nil {
		s.writeErr(w, "ERR_PROVIDER_REQUEST", err.Error())
		return
	}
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
	now := store.NowISO()
	if _, err := s.Store.DB.Exec(
		`UPDATE card_decks SET cards_json = ?, updated_at = ? WHERE id = ?`,
		cardsJSON(slides), now, deckID); err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	updated, _ := s.getDeck(deckID)
	_ = deck
	writeOK(w, updated)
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
