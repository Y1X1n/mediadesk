package api

import (
	"context"
	"encoding/json"
	"net/http"
	"time"

	"mediadesk-go/internal/ai"
)

// ---------- deconstruct / resolver ----------

func (s *Server) handleDeconstructRun(w http.ResponseWriter, args []json.RawMessage) {
	if !s.aiOrErr(w) {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 180*time.Second)
	defer cancel()
	referenceID := firstArgString(args, argObject(args, 0), "referenceId")
	result, err := s.AI.RunDeconstruct(ctx, referenceID)
	if err != nil {
		s.writeErr(w, "ERR_PROVIDER_REQUEST", err.Error())
		return
	}
	ref, refErr := s.getReference(referenceID)
	if refErr != nil {
		s.writeErr(w, "ERR_DB", refErr.Error())
		return
	}
	writeOK(w, map[string]any{"reference": ref, "result": result})
}

func (s *Server) handleDeconstructExtractAngles(w http.ResponseWriter, args []json.RawMessage) {
	if !s.aiOrErr(w) {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 180*time.Second)
	defer cancel()
	angles, err := s.AI.ExtractAngles(ctx, firstArgString(args, argObject(args, 0), "referenceId"))
	if err != nil {
		s.writeErr(w, "ERR_PROVIDER_REQUEST", err.Error())
		return
	}
	writeOK(w, angles)
}

func (s *Server) handleResolverParse(w http.ResponseWriter, args []json.RawMessage) {
	if !s.aiOrErr(w) {
		return
	}
	writeOK(w, ai.ParseShare(firstArgString(args, argObject(args, 0), "rawInput")))
}

func (s *Server) handleResolverResolveCreator(w http.ResponseWriter, args []json.RawMessage) {
	if !s.aiOrErr(w) {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 120*time.Second)
	defer cancel()
	result, err := s.AI.ResolveCreator(ctx, firstArgString(args, argObject(args, 0), "rawInput"))
	if err != nil {
		s.writeErr(w, "ERR_PROVIDER_REQUEST", err.Error())
		return
	}
	writeOK(w, result)
}
