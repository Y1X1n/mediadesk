//go:build unix

package agentcli

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func fixture(t *testing.T, name, script string) *Runner {
	t.Helper()
	dir := t.TempDir()
	t.Setenv("MEDIADESK_CLI_DIR", dir)
	t.Setenv("MEDIADESK_DISABLE_CLI", "0")
	if err := os.WriteFile(filepath.Join(dir, name), []byte("#!/bin/sh\nset -eu\n"+script), 0700); err != nil {
		t.Fatal(err)
	}
	return Discover()
}

func TestStandaloneClients(t *testing.T) {
	for _, test := range []struct{ file, name, reply string }{
		{"dsh", "DSH", `printf '{"text":"ok"}'`},
		{"agy", "Gemini Neon", `printf '%s\n' '{"event":"init","conversation_id":"a","init":{"model":"gemini-4-neon-high"}}' '{"event":"result","result":{"status":"SUCCESS","conversation_id":"a","response":"{\"text\":\"ok\"}","num_turns":1}}'`},
	} {
		r := fixture(t, test.file, `case "$*" in *private-sample*) exit 2;; esac
grep -q 'private-sample'
`+test.reply)
		if names := r.Available(); len(names) != 1 || names[0] != test.name {
			t.Fatal(names)
		}
		text, err := r.Complete(t.Context(), test.name, []byte("private-sample"))
		if err != nil || text != `{"text":"ok"}` {
			t.Fatal(test.name, text, err)
		}
		if _, err = r.Complete(t.Context(), "unknown", nil); err == nil {
			t.Fatal("unexpected program")
		}
	}
}
func TestStopChild(t *testing.T) {
	r := fixture(t, "dsh", "sleep 20")
	ctx, cancel := context.WithTimeout(t.Context(), 150*time.Millisecond)
	defer cancel()
	start := time.Now()
	_, err := r.Complete(ctx, "DSH", nil)
	if err == nil || !errors.Is(ctx.Err(), context.DeadlineExceeded) || time.Since(start) > 4*time.Second {
		t.Fatal(err)
	}
}
func TestDiagnosticPrivacy(t *testing.T) {
	r := fixture(t, "dsh", "echo 'private-message 429' >&2; exit 1")
	_, err := r.Complete(t.Context(), "DSH", nil)
	if err == nil || strings.Contains(err.Error(), "private-message") || !strings.Contains(err.Error(), "额度") {
		t.Fatal(err)
	}
}
