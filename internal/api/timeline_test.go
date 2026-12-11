package api

import (
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func mustTimelineView(t *testing.T, env envelope) (map[string]any, map[string]any, []any) {
	t.Helper()
	view := mustData(t, env)
	tl, _ := view["timeline"].(map[string]any)
	cues, _ := view["outputCues"].([]any)
	return view, tl, cues
}

func TestTimelineTranscriptFlow(t *testing.T) {
	handler, workspace := newTestServer(t)
	project := createProjectViaAPI(t, handler, "转写剪辑项目")
	projectID, _ := project["id"].(string)
	folderRel, _ := project["folderRelPath"].(string)

	srcDir := t.TempDir()
	videoPath := filepath.Join(srcDir, "clip.mp4")
	if err := os.WriteFile(videoPath, []byte("fake-mp4-for-timeline"), 0o644); err != nil {
		t.Fatal(err)
	}
	env := call(t, handler, "media.import", projectID, []string{videoPath})
	imported := mustData(t, env)
	assets, _ := imported["assets"].([]any)
	if len(assets) != 1 {
		t.Fatalf("import=%v", imported)
	}
	assetID, _ := assets[0].(map[string]any)["id"].(string)

	env = call(t, handler, "media.saveSubtitles", map[string]any{
		"assetId": assetID,
		"cues": []map[string]any{
			{"startMs": 0, "endMs": 2000, "text": "嗯 第一句"},
			{"startMs": 2000, "endMs": 4000, "text": "第二句内容"},
			{"startMs": 4000, "endMs": 6000, "text": "第三句"},
		},
	})
	if !env.OK {
		t.Fatalf("saveSubtitles: %+v", env.Error)
	}

	view, tl, _ := mustTimelineView(t, call(t, handler, "timeline.get", map[string]any{"projectId": projectID}))
	if tl["primaryAssetId"] != assetID {
		t.Fatalf("timeline=%v", tl)
	}
	tracks, _ := tl["tracks"].([]any)
	if len(tracks) != 2 {
		t.Fatalf("tracks=%v", tracks)
	}
	stats, _ := tl["stats"].(map[string]any)
	if stats["sourceDurationMs"].(float64) != 6000 || stats["outputDurationMs"].(float64) != 6000 {
		t.Fatalf("initial stats=%v", stats)
	}
	cues, _ := tl["cues"].([]any)
	if len(cues) != 3 {
		t.Fatalf("cues=%v", cues)
	}

	// Auto-clean fillers only.
	view, tl, _ = mustTimelineView(t, call(t, handler, "timeline.autoClean", map[string]any{
		"projectId": projectID, "removeSilence": false, "removeFillers": true,
	}))
	stats, _ = tl["stats"].(map[string]any)
	if stats["fillerCount"].(float64) < 1 {
		t.Fatalf("filler not removed: %v", stats)
	}
	if stats["outputDurationMs"].(float64) >= 6000 {
		t.Fatalf("output did not shrink: %v", stats)
	}
	cues, _ = tl["cues"].([]any)
	first := cues[0].(map[string]any)
	if strings.Contains(first["text"].(string), "嗯") {
		t.Fatalf("filler text remains: %v", first)
	}
	firstID, _ := first["id"].(string)

	// Disable the first cue -> its interval is cut.
	view, tl, _ = mustTimelineView(t, call(t, handler, "timeline.setCueEnabled", map[string]any{
		"projectId": projectID, "cueId": firstID, "enabled": false,
	}))
	stats, _ = tl["stats"].(map[string]any)
	if stats["removedCueMs"].(float64) <= 0 {
		t.Fatalf("disabled cue not counted: %v", stats)
	}
	cutList, _ := view["cutList"].([]any)
	if len(cutList) == 0 {
		t.Fatalf("cut list empty: %v", view)
	}

	// Remove a text fragment from the next cue.
	cues, _ = tl["cues"].([]any)
	var secondID, secondText string
	for _, raw := range cues {
		c := raw.(map[string]any)
		if c["enabled"] == true {
			secondID, _ = c["id"].(string)
			secondText, _ = c["text"].(string)
			break
		}
	}
	if secondID == "" {
		t.Fatalf("no enabled cue: %v", cues)
	}
	runes := []rune(secondText)
	if len(runes) < 3 {
		t.Fatalf("cue too short: %q", secondText)
	}
	view, tl, _ = mustTimelineView(t, call(t, handler, "timeline.removeCueText", map[string]any{
		"projectId": projectID, "cueId": secondID, "startOffset": 0, "endOffset": 2,
	}))
	if len(view["outputCues"].([]any)) == 0 && len(tl["cues"].([]any)) == 0 {
		t.Fatalf("text removal wiped cues: %v", tl)
	}

	// Export SRT.
	env = call(t, handler, "timeline.exportSrt", map[string]any{"projectId": projectID})
	srt := mustData(t, env)
	content, _ := srt["content"].(string)
	if !strings.Contains(content, "-->") {
		t.Fatalf("srt=%q", content)
	}
	relPath, _ := srt["relPath"].(string)
	if _, err := os.Stat(filepath.Join(workspace, "projects", filepath.FromSlash(folderRel), filepath.FromSlash(relPath))); err != nil {
		t.Fatalf("srt file missing: %v", err)
	}

	// Style-only save keeps the cut list.
	tl["subtitleStyle"] = map[string]any{
		"preset": "yellow", "fontFamily": "", "fontSize": 72,
		"primaryColor": "#FFE45C", "outlineColor": "#000000",
		"backColor": "#00000000", "outlineWidth": 5, "shadow": 1,
		"bold": true, "position": "bottom", "marginV": 60,
	}
	beforeCuts := len(view["cutList"].([]any))
	view, tl, _ = mustTimelineView(t, call(t, handler, "timeline.save", map[string]any{
		"projectId": projectID, "timeline": tl,
	}))
	style, _ := tl["subtitleStyle"].(map[string]any)
	if style["preset"] != "yellow" {
		t.Fatalf("style not saved: %v", style)
	}
	if len(view["cutList"].([]any)) != beforeCuts {
		t.Fatalf("cut list changed on style save")
	}

	// Presets endpoint.
	env = call(t, handler, "timeline.presets")
	presets := mustData(t, env)
	if len(presets["subtitlePresets"].([]any)) < 4 {
		t.Fatalf("presets=%v", presets)
	}

	// Project media route serves source files with range support.
	req := httptest.NewRequest(http.MethodGet, "/project-media/"+projectID+"/media/clip.mp4", nil)
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), "fake-mp4") {
		t.Fatalf("media serve code=%d body=%q", rec.Code, rec.Body.String())
	}
	req = httptest.NewRequest(http.MethodGet, "/project-media/"+projectID+"/media/clip.mp4", nil)
	req.Header.Set("Range", "bytes=0-3")
	rec = httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusPartialContent || rec.Body.String() != "fake" {
		t.Fatalf("range code=%d body=%q", rec.Code, rec.Body.String())
	}
	req = httptest.NewRequest(http.MethodGet, "/project-media/"+projectID+"/script.md", nil)
	rec = httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	if !strings.Contains(rec.Body.String(), `"ok":false`) {
		t.Fatalf("non-media file should be rejected, body=%q", rec.Body.String())
	}
}

func TestTimelineInvalidOptionTypes(t *testing.T) {
	handler, _ := newTestServer(t)
	project := createProjectViaAPI(t, handler, "非法参数项目")
	projectID, _ := project["id"].(string)

	env := call(t, handler, "timeline.autoClean", map[string]any{
		"projectId": projectID, "removeFillers": "not-a-bool",
	})
	if env.OK || env.Error == nil || env.Error.Code != "ERR_INVALID_ARGUMENT" {
		t.Fatalf("invalid clean option not rejected: ok=%v err=%+v", env.OK, env.Error)
	}

	env = call(t, handler, "timeline.render", map[string]any{
		"projectId": projectID,
		"options":   map[string]any{"width": "wide"},
	})
	if env.OK || env.Error == nil || env.Error.Code != "ERR_INVALID_ARGUMENT" {
		t.Fatalf("invalid render option not rejected: ok=%v err=%+v", env.OK, env.Error)
	}
}
