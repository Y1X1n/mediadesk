package api

import (
	"fmt"
	"image/png"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"mediadesk-go/internal/edit"
)

// TestChatCutSmokeWithFFmpeg is the end-to-end smoke for the Phase 1 pipeline:
// generate a real video with two silent gaps, import it, attach cues, clean
// fillers+silence, render with burned subtitles, and verify the output.
// It skips when ffmpeg/ffprobe are not installed.
func TestChatCutSmokeWithFFmpeg(t *testing.T) {
	ffmpeg := edit.FindFFmpeg()
	ffprobe := edit.FindFFprobe()
	if ffmpeg == "" || ffprobe == "" {
		t.Skip("ffmpeg/ffprobe not available")
	}
	t.Setenv("PATH", filepath.Dir(ffmpeg)+string(os.PathListSeparator)+os.Getenv("PATH"))
	t.Setenv("MEDIADESK_FFMPEG", ffmpeg)
	t.Setenv("MEDIADESK_FFPROBE", ffprobe)
	if lp, err := exec.LookPath("ffprobe"); err != nil {
		t.Fatalf("ffprobe not on PATH after setenv (ffprobe=%s): %v", ffprobe, err)
	} else {
		t.Logf("ffmpeg=%s ffprobe=%s lookpath=%s", ffmpeg, ffprobe, lp)
	}

	srcDir := t.TempDir()
	videoPath := filepath.Join(srcDir, "smoke.mp4")
	gen := exec.Command(ffmpeg, "-hide_banner", "-loglevel", "error", "-y",
		"-f", "lavfi", "-i", "testsrc2=size=640x360:rate=30:duration=8",
		"-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000:duration=8",
		"-af", "volume=0:enable='between(t,2,3.4)+between(t,5,6.4)'",
		"-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p",
		"-c:a", "aac", "-shortest", videoPath)
	if out, err := gen.CombinedOutput(); err != nil {
		t.Fatalf("generate test video: %v\n%s", err, out)
	}
	if probeOut, err := exec.Command(ffprobe, "-v", "quiet", "-print_format", "json", "-show_format", "-show_streams", videoPath).CombinedOutput(); err != nil {
		t.Fatalf("generated video is not probeable: %v\n%s", err, probeOut)
	}

	handler, workspace := newTestServer(t)
	if ff, fp := detectTools(); ff == "" || fp == "" {
		t.Fatalf("detectTools=%q %q", ff, fp)
	}
	project := createProjectViaAPI(t, handler, "ChatCut 冒烟项目")
	projectID, _ := project["id"].(string)
	folderRel, _ := project["folderRelPath"].(string)

	env := call(t, handler, "media.import", projectID, []string{videoPath})
	if !env.OK {
		t.Fatalf("import: %+v", env.Error)
	}
	imported := mustData(t, env)
	assets, _ := imported["assets"].([]any)
	if len(assets) != 1 {
		t.Fatalf("import=%v", imported)
	}
	asset := assets[0].(map[string]any)
	assetID, _ := asset["id"].(string)
	if asset["durationMs"] == nil {
		copied := filepath.Join(workspace, "projects", filepath.FromSlash(folderRel), "media", "smoke.mp4")
		stat, statErr := os.Stat(copied)
		probeOut, probeErr := exec.Command(ffprobe, "-v", "quiet", "-print_format", "json", "-show_format", "-show_streams", copied).CombinedOutput()
		t.Fatalf("ffprobe did not detect duration: %v (copied stat=%v err=%v, probe err=%v out=%s)", asset, stat, statErr, probeErr, probeOut)
	}

	env = call(t, handler, "media.saveSubtitles", map[string]any{
		"assetId": assetID,
		// First cue is ASCII after filler removal so the pixel assertion works
		// on machines without a CJK font; the other cues keep CJK coverage.
		"cues": []map[string]any{
			{"startMs": 200, "endMs": 1800, "text": "嗯 CUT ONE"},
			{"startMs": 3500, "endMs": 4800, "text": "第二段内容"},
			{"startMs": 6500, "endMs": 7800, "text": "第三段"},
		},
	})
	if !env.OK {
		t.Fatalf("saveSubtitles: %+v", env.Error)
	}

	env = call(t, handler, "timeline.get", map[string]any{"projectId": projectID})
	view := mustData(t, env)
	tl := view["timeline"].(map[string]any)
	stats := tl["stats"].(map[string]any)
	if stats["sourceDurationMs"].(float64) < 7000 {
		t.Fatalf("unexpected source duration: %v", stats)
	}

	env = call(t, handler, "timeline.autoClean", map[string]any{
		"projectId": projectID, "removeFillers": true, "removeSilence": true,
		"silenceThresholdDb": -35, "silenceMinDurationMs": 450, "silencePaddingMs": 120,
	})
	if !env.OK {
		t.Fatalf("autoClean: %+v", env.Error)
	}
	view = mustData(t, env)
	tl = view["timeline"].(map[string]any)
	stats = tl["stats"].(map[string]any)
	if stats["silenceCount"].(float64) < 2 {
		t.Fatalf("expected two silence cuts: %v", stats)
	}
	if stats["fillerCount"].(float64) < 1 {
		t.Fatalf("expected filler cut: %v", stats)
	}
	sourceMs := stats["sourceDurationMs"].(float64)
	outputMs := stats["outputDurationMs"].(float64)
	if outputMs <= 0 || outputMs >= sourceMs-1500 {
		t.Fatalf("output did not shrink enough: source=%v output=%v", sourceMs, outputMs)
	}

	// SRT must mirror the retained output cues.
	env = call(t, handler, "timeline.exportSrt", map[string]any{"projectId": projectID})
	if !env.OK {
		t.Fatalf("exportSrt: %+v", env.Error)
	}
	srtDoc := mustData(t, env)
	srtContent, _ := srtDoc["content"].(string)
	if strings.Count(srtContent, "-->") != len(view["outputCues"].([]any)) {
		t.Fatalf("srt entries (%d) != output cues (%d):\n%s", strings.Count(srtContent, "-->"), len(view["outputCues"].([]any)), srtContent)
	}
	if !strings.Contains(srtContent, "CUT ONE") {
		t.Fatalf("srt missing retained cue text:\n%s", srtContent)
	}

	// Render 640x360 with burned subtitles.
	env = call(t, handler, "timeline.render", map[string]any{
		"projectId": projectID,
		"options": map[string]any{
			"width": 640, "height": 360, "fps": 30, "crf": 28,
			"preset": "ultrafast", "burnSubtitles": true, "outputName": "smoke",
		},
	})
	if !env.OK {
		t.Fatalf("render: %+v", env.Error)
	}
	jobData := mustData(t, env)
	jobID, _ := jobData["id"].(string)
	if jobID == "" {
		t.Fatalf("render job missing id: %v", jobData)
	}
	deadline := time.Now().Add(120 * time.Second)
	var job map[string]any
	for time.Now().Before(deadline) {
		time.Sleep(200 * time.Millisecond)
		env = call(t, handler, "timeline.renderStatus", map[string]any{"jobId": jobID})
		if !env.OK {
			t.Fatalf("renderStatus: %+v", env.Error)
		}
		job = mustData(t, env)
		status, _ := job["status"].(string)
		if status == "succeeded" || status == "failed" || status == "cancelled" {
			break
		}
	}
	status, _ := job["status"].(string)
	if status != "succeeded" {
		t.Fatalf("render job status=%s error=%v", status, job["error"])
	}
	relPath, _ := job["relPath"].(string)
	outPath := filepath.Join(workspace, "projects", filepath.FromSlash(folderRel), filepath.FromSlash(relPath))
	info, err := os.Stat(outPath)
	if err != nil || info.Size() == 0 {
		t.Fatalf("output missing: %v", err)
	}
	if job["burnedSubtitles"] != true {
		t.Fatalf("burn flag missing: %v", job)
	}

	// The output must be a decodable H.264/AAC MP4 with a shorter duration.
	probeCmd := exec.Command(ffprobe, "-v", "error", "-print_format", "json", "-show_format", "-show_streams", outPath)
	probeOut, err := probeCmd.Output()
	if err != nil {
		t.Fatalf("probe output: %v", err)
	}
	probeText := string(probeOut)
	for _, want := range []string{`"codec_type": "video"`, `"codec_type": "audio"`, "h264", "aac"} {
		if !strings.Contains(probeText, want) {
			t.Fatalf("output missing %s:\n%s", want, probeText)
		}
	}
	probe := mustProbeInfo(t, outPath)
	if probe.DurationMs <= 0 || probe.DurationMs >= int64(sourceMs)-1000 {
		t.Fatalf("output duration=%d source=%v", probe.DurationMs, sourceMs)
	}
	decode := exec.Command(ffmpeg, "-hide_banner", "-loglevel", "error", "-i", outPath, "-f", "null", "-")
	if out, err := decode.CombinedOutput(); err != nil {
		t.Fatalf("output does not decode cleanly: %v\n%s", err, out)
	}

	// Extract one frame at a subtitle timestamp so the burned-in text can be
	// inspected manually if the test ever fails on fonts.
	framePath := filepath.Join(srcDir, "frame.png")
	frame := exec.Command(ffmpeg, "-hide_banner", "-loglevel", "error", "-y", "-ss", "0.6",
		"-i", outPath, "-frames:v", "1", framePath)
	if out, err := frame.CombinedOutput(); err != nil {
		t.Fatalf("extract frame: %v\n%s", err, out)
	}
	if stat, err := os.Stat(framePath); err != nil || stat.Size() == 0 {
		t.Fatalf("frame missing: %v", err)
	}
	// The test pattern has no large white areas in the bottom-center region, so
	// near-white pixels there prove the ASS subtitle was actually burned in.
	frameFile, err := os.Open(framePath)
	if err != nil {
		t.Fatal(err)
	}
	img, err := png.Decode(frameFile)
	_ = frameFile.Close()
	if err != nil {
		t.Fatalf("decode frame: %v", err)
	}
	bounds := img.Bounds()
	white := 0
	for y := bounds.Min.Y + bounds.Dy()*3/4; y < bounds.Max.Y; y++ {
		for x := bounds.Min.X + bounds.Dx()/5; x < bounds.Max.X-bounds.Dx()/5; x++ {
			r, g, b, _ := img.At(x, y).RGBA()
			if r>>8 > 220 && g>>8 > 220 && b>>8 > 220 {
				white++
			}
		}
	}
	if white < 50 {
		t.Fatalf("burned subtitle pixels not found (white=%d)", white)
	}
	t.Logf("smoke output: %s (%d bytes, %.2fs), srt=%s, frame=%s, subtitlePixels=%d",
		relPath, info.Size(), float64(probe.DurationMs)/1000, srtDoc["relPath"], framePath, white)
}

// TestChatCutCleanVideoWithoutAudio verifies that enabling silence removal on a
// video with no audio stream is a no-op rather than an ffmpeg stream error.
func TestChatCutCleanVideoWithoutAudio(t *testing.T) {
	ffmpeg := edit.FindFFmpeg()
	if ffmpeg == "" {
		t.Skip("ffmpeg not available")
	}
	t.Setenv("PATH", filepath.Dir(ffmpeg)+string(os.PathListSeparator)+os.Getenv("PATH"))
	t.Setenv("MEDIADESK_FFMPEG", ffmpeg)
	if ffprobe := edit.FindFFprobe(); ffprobe != "" {
		t.Setenv("MEDIADESK_FFPROBE", ffprobe)
	}
	srcDir := t.TempDir()
	videoPath := filepath.Join(srcDir, "silent.mp4")
	gen := exec.Command(ffmpeg, "-hide_banner", "-loglevel", "error", "-y",
		"-f", "lavfi", "-i", "testsrc2=size=320x240:rate=24:duration=2",
		"-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", videoPath)
	if out, err := gen.CombinedOutput(); err != nil {
		t.Fatalf("generate silent video: %v\n%s", err, out)
	}

	handler, _ := newTestServer(t)
	project := createProjectViaAPI(t, handler, "无音轨项目")
	projectID, _ := project["id"].(string)
	env := call(t, handler, "media.import", projectID, []string{videoPath})
	if !env.OK {
		t.Fatalf("import: %+v", env.Error)
	}
	env = call(t, handler, "timeline.autoClean", map[string]any{
		"projectId": projectID, "removeFillers": false, "removeSilence": true,
	})
	if !env.OK {
		t.Fatalf("autoClean without audio: %+v", env.Error)
	}
	view := mustData(t, env)
	tl := view["timeline"].(map[string]any)
	stats := tl["stats"].(map[string]any)
	if stats["silenceCount"].(float64) != 0 {
		t.Fatalf("silenceCount=%v", stats)
	}
	if stats["outputDurationMs"].(float64) <= 0 {
		t.Fatalf("timeline broken: %v", stats)
	}
}

type probeInfo struct {
	DurationMs int64
}

func mustProbeInfo(t *testing.T, path string) probeInfo {
	t.Helper()
	ffprobe := edit.FindFFprobe()
	out, err := exec.Command(ffprobe, "-v", "error", "-show_entries", "format=duration",
		"-of", "default=noprint_wrappers=1:nokey=1", path).Output()
	if err != nil {
		t.Fatalf("ffprobe duration: %v", err)
	}
	var seconds float64
	if _, err := fmt.Sscanf(strings.TrimSpace(string(out)), "%f", &seconds); err != nil {
		t.Fatalf("parse duration %q: %v", out, err)
	}
	return probeInfo{DurationMs: int64(seconds * 1000)}
}
