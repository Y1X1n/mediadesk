package api

import (
	"context"
	"crypto/subtle"
	"encoding/json"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/coder/websocket"

	"mediadesk-go/internal/collectors"
)

// Broadcast sends an event payload to all connected bridge subscribers.
// Kinds: "copilot" | "writing" | "portal" | "oauth".
func (s *Server) Broadcast(kind string, event any) {
	payload, err := json.Marshal(map[string]any{"kind": kind, "event": event})
	if err != nil {
		return
	}
	s.hubMu.Lock()
	subs := make([]chan []byte, 0, len(s.hubSubs))
	for ch := range s.hubSubs {
		subs = append(subs, ch)
	}
	s.hubMu.Unlock()
	for _, ch := range subs {
		select {
		case ch <- payload:
		default:
			// drop for slow subscribers rather than blocking the producer
		}
	}
}

func (s *Server) BroadcastCopilot(event map[string]any) {
	s.Broadcast("copilot", event)
}

func (s *Server) handleEvents(w http.ResponseWriter, r *http.Request) {
	if origin := r.Header.Get("Origin"); origin != "" {
		if u, err := url.Parse(origin); err == nil {
			host := u.Host
			allowed := host == r.Host || strings.HasSuffix(host, "localhost") || strings.Contains(u.Scheme, "wails")
			if !allowed {
				http.Error(w, "forbidden origin", http.StatusForbidden)
				return
			}
		}
	}
	ws, err := websocket.Accept(w, r, &websocket.AcceptOptions{InsecureSkipVerify: true})
	if err != nil {
		return
	}
	defer ws.CloseNow()
	// First frame must present the bridge token (local pages cannot read it
	// cross-origin; the app webview obtains it via portal.bridgeInfo).
	{
		ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
		_, firstFrame, readErr := ws.Read(ctx)
		cancel()
		if readErr != nil {
			return
		}
		var auth struct {
			Token string `json:"token"`
		}
		_ = json.Unmarshal(firstFrame, &auth)
		cfg, cfgErr := collectors.EnsureBridgeConfig(s.UserDataDir)
		if cfgErr != nil || subtle.ConstantTimeCompare([]byte(auth.Token), []byte(cfg.Token)) != 1 {
			_ = ws.Close(websocket.StatusPolicyViolation, "unauthorized")
			return
		}
	}
	s.hubMu.Lock()
	if s.hubSubs == nil {
		s.hubSubs = map[chan []byte]bool{}
	}
	ch := make(chan []byte, 64)
	s.hubSubs[ch] = true
	s.hubMu.Unlock()
	defer func() {
		s.hubMu.Lock()
		delete(s.hubSubs, ch)
		s.hubMu.Unlock()
	}()
	ctx := r.Context()
	done := make(chan struct{})
	go func() {
		defer close(done)
		for {
			if _, _, err := ws.Read(ctx); err != nil {
				return
			}
		}
	}()
	for {
		select {
		case <-ctx.Done():
			return
		case <-done:
			return
		case payload := <-ch:
			writeCtx, cancel := context.WithTimeout(ctx, 10_000_000_000)
			err := ws.Write(writeCtx, websocket.MessageText, payload)
			cancel()
			if err != nil {
				return
			}
		}
	}
}
