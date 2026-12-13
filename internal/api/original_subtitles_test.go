package api

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func originalFixture(t *testing.T) (http.Handler, string, string, string, string) {
	t.Helper()
	h, work := newTestServer(t)
	project := createProjectViaAPI(t, h, "原始字幕")
	id := project["id"].(string)
	source := t.TempDir()
	for name, body := range map[string]string{"clip.mp4": "synthetic video", "clip.srt": "imported transcript"} {
		if err := os.WriteFile(filepath.Join(source, name), []byte(body), 0600); err != nil {
			t.Fatal(err)
		}
	}
	imported := mustData(t, call(t, h, "media.import", id, []string{filepath.Join(source, "clip.mp4"), filepath.Join(source, "clip.srt"), filepath.Join(source, "clip.srt")}))
	assets := imported["assets"].([]any)
	if len(assets) != 3 || assets[2].(map[string]any)["filename"] != "clip (2).srt" {
		t.Fatal("duplicate import not protected")
	}
	asset := assets[0].(map[string]any)["id"].(string)
	saved := mustData(t, call(t, h, "media.saveSubtitles", map[string]any{"assetId": asset, "projectId": id, "cues": []SubtitleCue{{StartMs: 125, EndMs: 1650, Text: "人工校对"}}}))
	return h, id, asset, saved["subtitleVersion"].(string), filepath.Join(work, "projects", project["folderRelPath"].(string), "media")
}

func TestOriginalPreservesInputsAndRejectsStaleWrites(t *testing.T) {
	h, id, asset, v, dir := originalFixture(t)
	req := map[string]any{"assetId": asset, "projectId": id, "expectedVersion": v}
	for _, name := range []string{"clip (3).srt", "clip (4).srt"} {
		result := mustData(t, call(t, h, "media.exportSrt", req))
		data, err := os.ReadFile(filepath.Join(dir, name))
		if err != nil || result["fileName"] != name || result["content"] != string(data) || !strings.Contains(string(data), "00:00:00,125 --> 00:00:01,650\n人工校对") {
			t.Fatalf("incorrect SRT %v: %v", result, err)
		}
	}
	for _, name := range []string{"clip.srt", "clip (2).srt"} {
		data, err := os.ReadFile(filepath.Join(dir, name))
		if err != nil || string(data) != "imported transcript" {
			t.Fatal("imported SRT was changed")
		}
	}
	invalid := map[string]any{"assetId": asset, "projectId": "different", "cues": []SubtitleCue{{StartMs: 0, EndMs: 100, Text: "wrong project"}}}
	if call(t, h, "media.saveSubtitles", invalid).OK || call(t, h, "media.exportSrt", invalid).OK {
		t.Fatal("wrong project")
	}
	req["cues"] = []SubtitleCue{{StartMs: 125, EndMs: 1650, Text: "再次校对"}}
	updated := mustData(t, call(t, h, "media.saveSubtitles", req))
	if updated["subtitleVersion"] == v {
		t.Fatal("revision did not change")
	}
	for _, method := range []string{"media.saveSubtitles", "media.exportSrt", "media.transcribe"} {
		env := call(t, h, method, req)
		if env.OK || env.Error == nil || env.Error.Code != "ERR_SUBTITLE_CONFLICT" {
			t.Fatalf("%s accepted stale input %+v", method, env.Error)
		}
	}
	for _, bad := range []any{nil, "", []SubtitleCue{}, []SubtitleCue{{StartMs: 1, EndMs: 0, Text: "bad"}}, []SubtitleCue{{StartMs: 0, EndMs: 10, Text: "  "}}} {
		env := call(t, h, "media.saveSubtitles", map[string]any{"assetId": asset, "cues": bad})
		if env.OK {
			t.Fatalf("invalid cues: %v", bad)
		}
	}
	if !strings.Contains(mustData(t, call(t, h, "media.readSrt", asset))["srt"].(string), "再次校对") {
		t.Fatal("lost saved text")
	}
}

func TestOriginalLocalASR(t *testing.T) {
	for _, mode := range []string{"empty", "invalid", "late", "cancel"} {
		t.Run(mode, func(t *testing.T) {
			h, id, asset, v, _ := originalFixture(t)
			entered := make(chan struct{}, 2)
			resume := make(chan struct{})
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.URL.Path != "/v1/audio/transcriptions" || r.Header.Get("Authorization") != "Bearer local-test" {
					http.Error(w, "unexpected route", 400)
					return
				}
				_, _ = io.Copy(io.Discard, r.Body)
				entered <- struct{}{}
				select {
				case <-resume:
				case <-r.Context().Done():
					return
				case <-time.After(4 * time.Second):
					return
				}
				w.Header().Set("Content-Type", "application/json")
				switch mode {
				case "empty":
					_, _ = io.WriteString(w, `{"segments":[],"text":" "}`)
				case "invalid":
					_, _ = io.WriteString(w, `{"segments":[{"start":2,"end":1,"text":"invalid"}]}`)
				default:
					_, _ = io.WriteString(w, `{"segments":[{"start":0,"end":1.5,"text":"late"}]}`)
				}
			}))
			defer server.Close()
			mustData(t, call(t, h, "settings.saveAsrTools", map[string]any{"mode": "whisper", "baseUrl": server.URL, "model": "local"}))
			mustData(t, call(t, h, "settings.saveAsrKey", "local-test"))
			ask := map[string]any{"assetId": asset, "projectId": id, "requestId": "current", "expectedVersion": v}
			data, _ := json.Marshal(map[string]any{"method": "media.transcribe", "args": []any{ask}})
			req := httptest.NewRequest(http.MethodPost, "/api/call", bytes.NewReader(data))
			req.Header.Set("Content-Type", "application/json")
			result := httptest.NewRecorder()
			done := make(chan struct{})
			go func() { defer close(done); h.ServeHTTP(result, req) }()
			select {
			case <-entered:
			case <-time.After(3 * time.Second):
				t.Fatal("no local request")
			}
			expected := "人工校对"
			switch mode {
			case "late":
				expected = "并发校对"
				mustData(t, call(t, h, "media.saveSubtitles", map[string]any{"assetId": asset, "cues": []SubtitleCue{{StartMs: 0, EndMs: 1800, Text: expected}}}))
			case "cancel":
				if other := call(t, h, "media.transcribe", ask); other.OK || other.Error == nil || other.Error.Code != "ERR_ASR_BUSY" {
					t.Fatal("duplicate ASR request accepted")
				}
				old := mustData(t, call(t, h, "media.abortTranscribe", map[string]any{"assetId": asset, "requestId": "stale"}))
				if old["aborted"] != false {
					t.Fatal("old cancel affected new request")
				}
				if mustData(t, call(t, h, "media.abortTranscribe", ask))["aborted"] != true {
					t.Fatal("active request not cancelled")
				}
			}
			close(resume)
			select {
			case <-done:
			case <-time.After(4 * time.Second):
				t.Fatal("ASR did not finish")
			}
			var out envelope
			if err := json.Unmarshal(result.Body.Bytes(), &out); err != nil || out.OK || out.Error == nil {
				t.Fatalf("invalid response accepted: %v", out)
			}
			code := map[string]string{"late": "ERR_SUBTITLE_CONFLICT", "empty": "ERR_EMPTY_TRANSCRIPT", "invalid": "ERR_INVALID_ARGUMENT", "cancel": "ERR_CANCELLED"}[mode]
			if out.Error.Code != code {
				t.Fatalf("expected %s: %+v", code, out.Error)
			}
			if !strings.Contains(mustData(t, call(t, h, "media.readSrt", asset))["srt"].(string), expected) {
				t.Fatal("lost original transcript")
			}
		})
	}
}
