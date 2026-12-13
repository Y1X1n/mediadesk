package mcp

import (
	"encoding/json"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"mediadesk-go/internal/edit"
	"mediadesk-go/internal/store"
)

func newMCPEditFixture(t *testing.T) (http.Handler, string) {
	t.Helper()
	workspace := t.TempDir()
	userData := t.TempDir()
	st, err := store.Open(workspace)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st.Close() })
	secrets := store.NewSecrets(userData)
	if err := secrets.Set("mcp-token", map[string]any{"type": "api_key", "key": "test-token-edit-123"}); err != nil {
		t.Fatal(err)
	}
	mgr := NewManager(st, secrets)
	projectID := "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee"
	now := store.NowISO()
	if _, err := st.DB.Exec(
		`INSERT INTO projects (id, account_id, title, stage, goal, folder_rel_path, source_ref_id, source_angle_id, tags_json, script_updated_at, platform, origin_mode, copy_step, created_at, updated_at)
		 VALUES (?, NULL, 'MCP剪辑项目', 'editing', '', 'folder-edit', NULL, NULL, '[]', NULL, 'douyin', 'manual', 'input', ?, ?)`,
		projectID, now, now); err != nil {
		t.Fatal(err)
	}
	dir := filepath.Join(workspace, "projects", "folder-edit")
	if err := os.MkdirAll(filepath.Join(dir, "media"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "media", "clip.mp4"), []byte("fake"), 0o644); err != nil {
		t.Fatal(err)
	}
	asr, _ := json.Marshal(map[string]any{"cues": []map[string]any{
		{"startMs": 0, "endMs": 2000, "text": "嗯 第一句"},
		{"startMs": 2000, "endMs": 4000, "text": "第二句"},
		{"startMs": 4000, "endMs": 6000, "text": "第三句"},
	}})
	if _, err := st.DB.Exec(
		`INSERT INTO media_assets (id, project_id, kind, filename, rel_path, duration_ms, width, height, asr_json, meta_json, created_at)
		 VALUES ('asset-mcp', ?, 'video', 'clip.mp4', 'media/clip.mp4', 6000, 1920, 1080, ?, '{}', ?)`,
		projectID, string(asr), now); err != nil {
		t.Fatal(err)
	}
	return mgr.handler(), projectID
}

func toolCallText(t *testing.T, handler http.Handler, token, name string, args map[string]any) (string, bool, map[string]any) {
	t.Helper()
	resp := rpcCall(t, handler, token, "tools/call", map[string]any{"name": name, "arguments": args})
	result, _ := resp["result"].(map[string]any)
	isError, _ := result["isError"].(bool)
	content, _ := result["content"].([]any)
	if len(content) == 0 {
		t.Fatalf("empty tool content: %v", resp)
	}
	text, _ := content[0].(map[string]any)["text"].(string)
	var parsed map[string]any
	_ = json.Unmarshal([]byte(text), &parsed)
	return text, isError, parsed
}

func TestMCPEditTimelineTools(t *testing.T) {
	handler, projectID := newMCPEditFixture(t)
	token := "test-token-edit-123"

	// Tool list exposes the four ChatCut tools.
	resp := rpcCall(t, handler, token, "tools/list", map[string]any{})
	result, _ := resp["result"].(map[string]any)
	tools, _ := result["tools"].([]any)
	names := map[string]bool{}
	for _, raw := range tools {
		if m, ok := raw.(map[string]any); ok {
			names[m["name"].(string)] = true
		}
	}
	for _, want := range []string{"get_edit_timeline", "update_edit_timeline", "auto_clean_transcript", "render_timeline"} {
		if !names[want] {
			t.Fatalf("tool %s missing from tools/list", want)
		}
	}

	text, isError, parsed := toolCallText(t, handler, token, "get_edit_timeline", map[string]any{"projectId": projectID})
	if isError {
		t.Fatalf("get_edit_timeline: %s", text)
	}
	tl, _ := parsed["timeline"].(map[string]any)
	if tl["primaryAssetId"] != "asset-mcp" {
		t.Fatalf("timeline=%v", tl)
	}
	cues, _ := tl["cues"].([]any)
	if len(cues) != 3 {
		t.Fatalf("cues=%v", cues)
	}

	// Disable one cue through a partial update; cut list should shrink.
	text, isError, parsed = toolCallText(t, handler, token, "update_edit_timeline", map[string]any{
		"projectId": projectID,
		"cues": []map[string]any{
			{"id": "a", "startMs": 0, "endMs": 2000, "text": "嗯 第一句", "enabled": true},
			{"id": "b", "startMs": 2000, "endMs": 4000, "text": "第二句", "enabled": false},
			{"id": "c", "startMs": 4000, "endMs": 6000, "text": "第三句", "enabled": true},
		},
	})
	if isError {
		t.Fatalf("update_edit_timeline: %s", text)
	}
	tl, _ = parsed["timeline"].(map[string]any)
	stats, _ := tl["stats"].(map[string]any)
	if stats["outputDurationMs"].(float64) >= 6000 {
		t.Fatalf("update did not cut disabled cue: %v", stats)
	}
	if stats["removedCueMs"].(float64) <= 0 {
		t.Fatalf("removedCueMs=%v", stats)
	}

	// Auto clean fillers (silence off to stay offline/deterministic).
	text, isError, parsed = toolCallText(t, handler, token, "auto_clean_transcript", map[string]any{
		"projectId": projectID, "removeFillers": true, "removeSilence": false,
	})
	if isError {
		t.Fatalf("auto_clean_transcript: %s", text)
	}
	tl, _ = parsed["timeline"].(map[string]any)
	stats, _ = tl["stats"].(map[string]any)
	if stats["fillerCount"].(float64) < 1 {
		t.Fatalf("fillerCount=%v", stats)
	}
	cues, _ = tl["cues"].([]any)
	for _, raw := range cues {
		if m, ok := raw.(map[string]any); ok {
			if strings.Contains(m["text"].(string), "嗯") {
				t.Fatalf("filler remains: %v", m)
			}
		}
	}

	// Unknown project -> structured tool error.
	text, isError, _ = toolCallText(t, handler, token, "get_edit_timeline", map[string]any{"projectId": "missing"})
	if !isError || !strings.Contains(text, "项目不存在") {
		t.Fatalf("missing project tool result=%q isError=%v", text, isError)
	}
}

// TestMCPRenderTimeline exercises the MCP render tool against a real ffmpeg
// render (skipped when ffmpeg is not installed).
func TestMCPRenderTimeline(t *testing.T) {
	ffmpeg := edit.FindFFmpeg()
	if ffmpeg == "" {
		t.Skip("ffmpeg not available")
	}
	t.Setenv("PATH", filepath.Dir(ffmpeg)+string(os.PathListSeparator)+os.Getenv("PATH"))
	t.Setenv("MEDIADESK_FFMPEG", ffmpeg)
	if ffprobe := edit.FindFFprobe(); ffprobe != "" {
		t.Setenv("MEDIADESK_FFPROBE", ffprobe)
	}

	workspace := t.TempDir()
	userData := t.TempDir()
	st, err := store.Open(workspace)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st.Close() })
	secrets := store.NewSecrets(userData)
	if err := secrets.Set("mcp-token", map[string]any{"type": "api_key", "key": "tok-render"}); err != nil {
		t.Fatal(err)
	}
	projectID := "render-project-1"
	now := store.NowISO()
	if _, err := st.DB.Exec(
		`INSERT INTO projects (id, account_id, title, stage, goal, folder_rel_path, source_ref_id, source_angle_id, tags_json, script_updated_at, platform, origin_mode, copy_step, created_at, updated_at)
		 VALUES (?, NULL, 'MCP渲染项目', 'editing', '', 'folder-render', NULL, NULL, '[]', NULL, 'douyin', 'manual', 'input', ?, ?)`,
		projectID, now, now); err != nil {
		t.Fatal(err)
	}
	dir := filepath.Join(workspace, "projects", "folder-render", "media")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	videoPath := filepath.Join(dir, "clip.mp4")
	gen := exec.Command(ffmpeg, "-hide_banner", "-loglevel", "error", "-y",
		"-f", "lavfi", "-i", "testsrc2=size=320x240:rate=24:duration=3",
		"-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000:duration=3",
		"-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p",
		"-c:a", "aac", "-shortest", videoPath)
	if out, err := gen.CombinedOutput(); err != nil {
		t.Fatalf("generate video: %v\n%s", err, out)
	}
	asr, _ := json.Marshal(map[string]any{"cues": []map[string]any{
		{"startMs": 0, "endMs": 1000, "text": "第一句"},
		{"startMs": 1500, "endMs": 3000, "text": "第二句"},
	}})
	if _, err := st.DB.Exec(
		`INSERT INTO media_assets (id, project_id, kind, filename, rel_path, duration_ms, width, height, asr_json, meta_json, created_at)
		 VALUES ('asset-render', ?, 'video', 'clip.mp4', 'media/clip.mp4', 3000, 320, 240, ?, '{}', ?)`,
		projectID, string(asr), now); err != nil {
		t.Fatal(err)
	}
	sharedEdit := edit.NewManager(st)
	mcpManager := NewManager(st, secrets)
	mcpManager.Edit = sharedEdit
	handler := mcpManager.handler()
	text, isError, parsed := toolCallText(t, handler, "tok-render", "render_timeline", map[string]any{
		"projectId": projectID, "width": 320, "height": 240, "fps": 24,
		"crf": 30, "preset": "ultrafast", "burnSubtitles": false, "outputName": "mcp-test",
	})
	if isError {
		t.Fatalf("render_timeline: %s", text)
	}
	relPath, _ := parsed["relPath"].(string)
	if relPath == "" {
		t.Fatalf("render result=%v", parsed)
	}
	outPath := filepath.Join(workspace, "projects", "folder-render", filepath.FromSlash(relPath))
	info, err := os.Stat(outPath)
	if err != nil || info.Size() == 0 {
		t.Fatalf("MCP output missing: %v (%s)", err, outPath)
	}
	if duration, _ := parsed["durationMs"].(float64); duration <= 0 {
		t.Fatalf("duration=%v", parsed["durationMs"])
	}
	job, ok := sharedEdit.JobForProject(projectID)
	if !ok || job.Status != "succeeded" || job.RelPath != relPath {
		t.Fatalf("MCP render job not visible in shared registry: ok=%v job=%+v", ok, job)
	}
}
