package collectors

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"
)

// Force the ordering where shutdown follows the last reply but precedes
// the reader's next iteration. A rendezvous channel replaces timing sleeps.
func TestCDPShutdownAfterReply(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		ws, err := websocket.Accept(w, r, nil)
		if err != nil {
			return
		}
		defer ws.CloseNow()
		if err := ws.Write(ctx, websocket.MessageText, []byte(`{"id":7,"result":{}}`)); err != nil {
			return
		}
		_, _, _ = ws.Read(ctx)
	}))
	defer srv.Close()
	conn, _, err := websocket.Dial(ctx, "ws"+strings.TrimPrefix(srv.URL, "http"), nil)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.CloseNow()
	d := NewChromeCdpDriver(ChromeCdpOptions{})
	d.socket = conn
	reply := make(chan cdpReply)
	d.pending[7] = &pendingCall{ch: reply}
	done := make(chan any, 1)
	go func() {
		defer func() { done <- recover() }()
		d.readLoop(conn)
	}()
	for {
		d.mu.Lock()
		_, pending := d.pending[7]
		d.mu.Unlock()
		if !pending {
			break
		}
		select {
		case <-ctx.Done():
			t.Fatal("no CDP reply")
		case <-time.After(time.Millisecond):
		}
	}
	d.TerminateSync()
	select {
	case result := <-reply:
		if result.ID != 7 {
			t.Fatal("wrong final reply")
		}
	case <-ctx.Done():
		t.Fatal("last reply blocked")
	}
	select {
	case fault := <-done:
		if fault != nil {
			t.Fatalf("reader panicked after shutdown: %v", fault)
		}
	case <-ctx.Done():
		t.Fatal("retired connection did not terminate")
	}
	// A late disconnect from the old reader must not clear a replacement session.
	replacement := new(websocket.Conn) // identity only; never read from or written to
	d.socket = replacement
	d.sessionID = "replacement"
	d.pending[8] = &pendingCall{ch: make(chan cdpReply, 1)}
	d.readLoop(conn)
	if d.socket != replacement || d.sessionID != "replacement" || d.pending[8] == nil {
		t.Fatal("retired reader cleared the new connection")
	}
}
