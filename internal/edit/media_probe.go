package edit

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"regexp"
	"strconv"
	"strings"
	"time"
)

// FindFFmpeg resolves the ffmpeg binary (env override, then PATH).
func FindFFmpeg() string {
	if v := strings.TrimSpace(os.Getenv("MEDIADESK_FFMPEG")); v != "" {
		if _, err := os.Stat(v); err == nil {
			return v
		}
	}
	if p, err := exec.LookPath("ffmpeg"); err == nil {
		return p
	}
	return ""
}

// FindFFprobe resolves the ffprobe binary (env override, then PATH).
func FindFFprobe() string {
	if v := strings.TrimSpace(os.Getenv("MEDIADESK_FFPROBE")); v != "" {
		if _, err := os.Stat(v); err == nil {
			return v
		}
	}
	if p, err := exec.LookPath("ffprobe"); err == nil {
		return p
	}
	return ""
}

func ffmpegMissingError() *Error {
	return Errf(CodeToolMissing, "未检测到 FFmpeg。请安装 FFmpeg 并加入 PATH，或设置 MEDIADESK_FFMPEG / MEDIADESK_FFPROBE 指向可执行文件。")
}

// MediaInfo is the subset probed for rendering.
type MediaInfo struct {
	DurationMs int64 `json:"durationMs"`
	HasVideo   bool  `json:"hasVideo"`
	HasAudio   bool  `json:"hasAudio"`
	Width      int   `json:"width"`
	Height     int   `json:"height"`
}

// ProbeMedia reads duration/stream presence with ffprobe, falling back to
// ffmpeg's stderr when only ffmpeg is installed.
func ProbeMedia(ctx context.Context, input string) (MediaInfo, error) {
	probe := FindFFprobe()
	if probe != "" {
		if info, err := probeWithFFprobe(ctx, probe, input); err == nil {
			return info, nil
		}
	}
	ffmpeg := FindFFmpeg()
	if ffmpeg == "" {
		return MediaInfo{}, ffmpegMissingError()
	}
	return probeWithFFmpeg(ctx, ffmpeg, input)
}

func probeWithFFprobe(ctx context.Context, ffprobePath, input string) (MediaInfo, error) {
	ctx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	out, err := exec.CommandContext(ctx, ffprobePath, "-v", "error", "-print_format", "json",
		"-show_format", "-show_streams", input).Output()
	if err != nil {
		return MediaInfo{}, err
	}
	var parsed struct {
		Streams []struct {
			CodecType string `json:"codec_type"`
			Width     int    `json:"width"`
			Height    int    `json:"height"`
			// ffprobe emits duration as a string in most builds but numbers in
			// some; accept both without failing the whole probe.
			Duration any `json:"duration"`
		} `json:"streams"`
		Format struct {
			Duration any `json:"duration"`
		} `json:"format"`
	}
	if err := json.Unmarshal(out, &parsed); err != nil {
		return MediaInfo{}, err
	}
	info := MediaInfo{}
	if d := probeSecondsValue(parsed.Format.Duration); d > 0 {
		info.DurationMs = int64(d * 1000)
	}
	for _, st := range parsed.Streams {
		switch st.CodecType {
		case "video":
			info.HasVideo = true
			if info.Width == 0 {
				info.Width, info.Height = st.Width, st.Height
			}
		case "audio":
			info.HasAudio = true
		}
		if info.DurationMs == 0 {
			if d := probeSecondsValue(st.Duration); d > 0 {
				info.DurationMs = int64(d * 1000)
			}
		}
	}
	return info, nil
}

func probeSecondsValue(v any) float64 {
	switch value := v.(type) {
	case float64:
		return value
	case json.Number:
		parsed, err := value.Float64()
		if err == nil {
			return parsed
		}
	case string:
		parsed, err := strconv.ParseFloat(value, 64)
		if err == nil {
			return parsed
		}
	}
	return 0
}

var durationRe = regexp.MustCompile(`Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)`)

func probeWithFFmpeg(ctx context.Context, ffmpegPath, input string) (MediaInfo, error) {
	ctx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	// ffmpeg -i exits non-zero on purpose; the probe data is on stderr.
	out, _ := exec.CommandContext(ctx, ffmpegPath, "-hide_banner", "-i", input).CombinedOutput()
	text := string(out)
	info := MediaInfo{
		HasVideo: strings.Contains(text, "Video:"),
		HasAudio: strings.Contains(text, "Audio:"),
	}
	if m := durationRe.FindStringSubmatch(text); m != nil {
		h, _ := strconv.Atoi(m[1])
		min, _ := strconv.Atoi(m[2])
		sec, _ := strconv.ParseFloat(m[3], 64)
		info.DurationMs = int64((float64(h*3600+min*60) + sec) * 1000)
	}
	if info.DurationMs == 0 && !info.HasVideo && !info.HasAudio {
		return MediaInfo{}, Errf(CodeRenderFailed, "无法读取媒体信息：%s", strings.TrimSpace(text))
	}
	return info, nil
}

var (
	silenceStartRe = regexp.MustCompile(`silence_start:\s*(-?\d+(?:\.\d+)?)`)
	silenceEndRe   = regexp.MustCompile(`silence_end:\s*(-?\d+(?:\.\d+)?)`)
)

// ParseSilenceOutput extracts silence intervals from ffmpeg silencedetect
// stderr. A trailing silence_start without silence_end runs to the media end.
func ParseSilenceOutput(stderr string, totalDurationMs int64) []Range {
	out := []Range{}
	var openStart int64 = -1
	consume := func(line string) {
		if m := silenceStartRe.FindStringSubmatch(line); m != nil {
			sec, _ := strconv.ParseFloat(m[1], 64)
			ms := int64(sec * 1000)
			if ms < 0 {
				ms = 0
			}
			openStart = ms
		}
		if m := silenceEndRe.FindStringSubmatch(line); m != nil {
			sec, _ := strconv.ParseFloat(m[1], 64)
			end := int64(sec * 1000)
			if openStart >= 0 && end > openStart {
				out = append(out, Range{StartMs: openStart, EndMs: end})
			}
			openStart = -1
		}
	}
	for _, line := range strings.Split(stderr, "\n") {
		consume(line)
	}
	if openStart >= 0 && totalDurationMs > openStart {
		out = append(out, Range{StartMs: openStart, EndMs: totalDurationMs})
	}
	return MergeRanges(out)
}

// DetectSilences runs ffmpeg silencedetect on the audio stream.
func DetectSilences(ctx context.Context, input string, thresholdDb float64, minDurationMs, totalDurationMs int64) ([]Range, error) {
	ffmpeg := FindFFmpeg()
	if ffmpeg == "" {
		return nil, ffmpegMissingError()
	}
	if thresholdDb >= 0 || thresholdDb < -100 {
		thresholdDb = -35
	}
	if minDurationMs < 100 {
		minDurationMs = 100
	}
	filter := fmt.Sprintf("silencedetect=noise=%.0fdB:d=%.3f", thresholdDb, float64(minDurationMs)/1000)
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	cmd := exec.CommandContext(ctx, ffmpeg, "-hide_banner", "-nostats", "-i", input,
		"-vn", "-af", filter, "-f", "null", "-")
	out, err := cmd.CombinedOutput()
	text := string(out)
	if ctx.Err() != nil {
		return nil, Errf(CodeCancelled, "已取消静音检测。")
	}
	if err != nil {
		return nil, Errf(CodeRenderFailed, "静音检测失败：%s", tailText(text, 500))
	}
	return ParseSilenceOutput(text, totalDurationMs), nil
}

func tailText(s string, max int) string {
	s = strings.TrimSpace(s)
	r := []rune(s)
	if len(r) <= max {
		return s
	}
	return "…" + string(r[len(r)-max:])
}
