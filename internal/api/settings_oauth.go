package api

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"time"

	"mediadesk-go/internal/ai"
)

// Subscription OAuth RPC handlers. The login itself runs in the AI service
// and streams progress through the "oauth" bridge event kind; this handler
// only blocks until the flow completes (the renderer awaits the call while
// answering manual-code prompts via settings.submitProviderOAuthInput).
func (s *Server) handleStartProviderOAuth(w http.ResponseWriter, args []json.RawMessage) {
	if !s.aiOrErr(w) {
		return
	}
	providerID := argString(args, 0)
	if providerID == "" {
		providerID = strField(argObject(args, 0), "providerId")
	}
	if strings.TrimSpace(providerID) == "" {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "缺少 providerId。")
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 16*time.Minute)
	defer cancel()
	if err := s.AI.StartOAuthLogin(ctx, providerID); err != nil {
		if errors.Is(err, ai.ErrOAuthUnsupported) {
			s.writeErr(w, "ERR_UNSUPPORTED", err.Error())
			return
		}
		s.writeErr(w, "ERR_PROVIDER_AUTH", s.sanitizeSecrets(err.Error()))
		return
	}
	writeOK(w, map[string]any{"authType": "oauth"})
}

func (s *Server) handleSubmitProviderOAuthInput(w http.ResponseWriter, args []json.RawMessage) {
	if !s.aiOrErr(w) {
		return
	}
	obj := argObject(args, 0)
	promptID := argString(args, 0)
	value := ""
	if len(args) > 1 {
		value = argString(args, 1)
	}
	if promptID == "" {
		promptID = strField(obj, "promptId")
	}
	if value == "" {
		value = strField(obj, "value")
	}
	accepted := s.AI.SubmitOAuthInput(promptID, value)
	writeOK(w, map[string]any{"accepted": accepted})
}

func (s *Server) handleImportCodexLogin(w http.ResponseWriter, args []json.RawMessage) {
	if !s.aiOrErr(w) {
		return
	}
	imported, err := s.AI.AdoptExistingCodexLogin()
	if err != nil {
		s.writeErr(w, "ERR_PROVIDER_AUTH", s.sanitizeSecrets(err.Error()))
		return
	}
	writeOK(w, map[string]any{"imported": imported})
}
