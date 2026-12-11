package edit

import (
	"fmt"
	"math"
	"os"
	"runtime"
	"sort"
	"strconv"
	"strings"
)

// SRTCue is a subtitle already mapped to output time.
type SRTCue struct {
	StartMs int64  `json:"startMs"`
	EndMs   int64  `json:"endMs"`
	Text    string `json:"text"`
}

// FormatSRT renders cues as SRT with numbered entries and sanitized text.
func FormatSRT(cues []SRTCue) string {
	var b strings.Builder
	index := 0
	for _, cue := range cues {
		text := EscapeSRTText(cue.Text)
		if text == "" || cue.EndMs <= cue.StartMs {
			continue
		}
		index++
		b.WriteString(strconv.Itoa(index))
		b.WriteString("\n")
		b.WriteString(SRTTimestamp(cue.StartMs))
		b.WriteString(" --> ")
		b.WriteString(SRTTimestamp(cue.EndMs))
		b.WriteString("\n")
		b.WriteString(text)
		b.WriteString("\n\n")
	}
	return b.String()
}

// SRTTimestamp formats milliseconds as HH:MM:SS,mmm.
func SRTTimestamp(ms int64) string {
	if ms < 0 {
		ms = 0
	}
	return fmt.Sprintf("%02d:%02d:%02d,%03d",
		ms/3_600_000, (ms%3_600_000)/60_000, (ms%60_000)/1000, ms%1000)
}

// EscapeSRTText keeps one physical SRT line per cue: newlines become spaces and
// blank-line sequences cannot terminate the cue early.
func EscapeSRTText(text string) string {
	text = strings.ReplaceAll(text, "\r\n", "\n")
	text = strings.ReplaceAll(text, "\r", "\n")
	text = strings.ReplaceAll(text, "\x00", "")
	lines := strings.Split(text, "\n")
	clean := make([]string, 0, len(lines))
	for _, line := range lines {
		if line = strings.TrimSpace(line); line != "" {
			clean = append(clean, line)
		}
	}
	return strings.Join(clean, " ")
}

// BuildOutputCues maps enabled transcript cues through the cut list. A cue cut
// in the middle is split and its text is sliced proportionally, so the burned
// subtitles and exported SRT match the rendered video.
func BuildOutputCues(t Timeline) []OutputCue {
	keep := videoRanges(&t)
	out := []OutputCue{}
	if len(keep) == 0 {
		return out
	}
	type keptRange struct {
		Range
		OutStart int64
	}
	kept := make([]keptRange, 0, len(keep))
	var cursor int64
	for _, k := range keep {
		kept = append(kept, keptRange{Range: k, OutStart: cursor})
		cursor += k.Length()
	}
	for _, cue := range t.Cues {
		if !cue.Enabled {
			continue
		}
		text := strings.TrimSpace(cue.Text)
		duration := cue.EndMs - cue.StartMs
		if text == "" || duration <= 0 {
			continue
		}
		runes := []rune(text)
		n := len(runes)
		for _, k := range kept {
			inter, ok := ClampRange(Range{
				StartMs: max64(cue.StartMs, k.StartMs),
				EndMs:   min64(cue.EndMs, k.EndMs),
			}, t.SourceDurationMs)
			if !ok {
				continue
			}
			startIdx := int(roundFraction(inter.StartMs-cue.StartMs, duration, n))
			endIdx := int(roundFraction(inter.EndMs-cue.StartMs, duration, n))
			startIdx = clampInt(startIdx, 0, n)
			endIdx = clampInt(endIdx, 0, n)
			if endIdx <= startIdx {
				continue
			}
			piece := strings.TrimSpace(string(runes[startIdx:endIdx]))
			if piece == "" {
				continue
			}
			out = append(out, OutputCue{
				StartMs: k.OutStart + (inter.StartMs - k.StartMs),
				EndMs:   k.OutStart + (inter.EndMs - k.StartMs),
				Text:    piece,
				Style:   cue.Style,
			})
		}
	}
	sort.SliceStable(out, func(i, j int) bool {
		if out[i].StartMs == out[j].StartMs {
			return out[i].EndMs < out[j].EndMs
		}
		return out[i].StartMs < out[j].StartMs
	})
	return out
}

func roundFraction(offset, total int64, count int) int64 {
	if total <= 0 || count <= 0 {
		return 0
	}
	return (offset*int64(count) + total/2) / total
}

func clampInt(v, lo, hi int) int {
	if v < lo {
		return lo
	}
	if v > hi {
		return hi
	}
	return v
}

func max64(a, b int64) int64 {
	if a > b {
		return a
	}
	return b
}

func min64(a, b int64) int64 {
	if a < b {
		return a
	}
	return b
}

// OutputSRTCues converts output cues into SRT-ready values.
func OutputSRTCues(cues []OutputCue) []SRTCue {
	out := make([]SRTCue, 0, len(cues))
	for _, c := range cues {
		out = append(out, SRTCue{StartMs: c.StartMs, EndMs: c.EndMs, Text: c.Text})
	}
	return out
}

// DefaultFontFamily picks a CJK-capable system font. Users can override with
// MEDIADESK_SUBTITLE_FONT without touching the UI.
func DefaultFontFamily() string {
	if v := strings.TrimSpace(os.Getenv("MEDIADESK_SUBTITLE_FONT")); v != "" {
		return v
	}
	switch runtime.GOOS {
	case "windows":
		return "Microsoft YaHei"
	case "darwin":
		return "PingFang SC"
	default:
		return "Noto Sans CJK SC"
	}
}

// SubtitlePreset is a named style starting point for the UI.
type SubtitlePreset struct {
	ID    string        `json:"id"`
	Label string        `json:"label"`
	Style SubtitleStyle `json:"style"`
}

// SubtitlePresets returns the built-in style presets.
func SubtitlePresets() []SubtitlePreset {
	base := DefaultSubtitleStyle()
	yellow := base
	yellow.Preset = "yellow"
	yellow.PrimaryColor = "#FFE45C"
	yellow.OutlineColor = "#000000"
	yellow.OutlineWidth = 5
	yellow.FontSize = 64
	yellow.Bold = true
	big := base
	big.Preset = "big"
	big.FontSize = 76
	big.OutlineWidth = 6
	big.Bold = true
	big.MarginV = 80
	top := base
	top.Preset = "top"
	top.Position = "top"
	top.MarginV = 72
	center := base
	center.Preset = "center"
	center.Position = "middle"
	center.FontSize = 66
	center.Bold = true
	return []SubtitlePreset{
		{ID: "default", Label: "默认白字", Style: base},
		{ID: "yellow", Label: "大字黄字", Style: yellow},
		{ID: "big", Label: "超大强调", Style: big},
		{ID: "top", Label: "顶部标题", Style: top},
		{ID: "center", Label: "居中强调", Style: center},
	}
}

func mergeStyle(base, override SubtitleStyle) SubtitleStyle {
	if override.FontFamily != "" {
		base.FontFamily = override.FontFamily
	}
	if override.FontSize > 0 {
		base.FontSize = override.FontSize
	}
	if override.PrimaryColor != "" {
		base.PrimaryColor = override.PrimaryColor
	}
	if override.OutlineColor != "" {
		base.OutlineColor = override.OutlineColor
	}
	if override.BackColor != "" {
		base.BackColor = override.BackColor
	}
	if override.OutlineWidth > 0 {
		base.OutlineWidth = override.OutlineWidth
	}
	if override.Shadow > 0 {
		base.Shadow = override.Shadow
	}
	if override.Bold {
		base.Bold = true
	}
	if override.Position != "" {
		base.Position = override.Position
	}
	if override.MarginV > 0 {
		base.MarginV = override.MarginV
	}
	if override.Preset != "" {
		base.Preset = override.Preset
	}
	return base
}

// normalizeStyleForRender fills only missing identity/color fields. Numeric
// zeros stay zero so users can disable outline/shadow/margin explicitly.
func normalizeStyleForRender(style SubtitleStyle) SubtitleStyle {
	defaults := DefaultSubtitleStyle()
	if style.FontFamily == "" {
		style.FontFamily = defaults.FontFamily
	}
	if style.FontSize <= 0 {
		style.FontSize = defaults.FontSize
	}
	if style.PrimaryColor == "" {
		style.PrimaryColor = defaults.PrimaryColor
	}
	if style.OutlineColor == "" {
		style.OutlineColor = defaults.OutlineColor
	}
	if style.BackColor == "" {
		style.BackColor = defaults.BackColor
	}
	if style.Position == "" {
		style.Position = defaults.Position
	}
	if style.Preset == "" {
		style.Preset = defaults.Preset
	}
	if style.OutlineWidth < 0 {
		style.OutlineWidth = 0
	}
	if style.Shadow < 0 {
		style.Shadow = 0
	}
	if style.MarginV < 0 {
		style.MarginV = 0
	}
	return style
}

// FormatASS renders an ASS subtitle file. FontSize/MarginV/OutlineWidth are
// normalized against a 1080p reference and scaled to the requested height, so
// the same style looks consistent at 720p/1080p/vertical exports.
func FormatASS(cues []OutputCue, style SubtitleStyle, width, height int) string {
	if width <= 0 {
		width = 1920
	}
	if height <= 0 {
		height = 1080
	}
	style = normalizeStyleForRender(style)
	scale := float64(height) / 1080.0
	if scale <= 0 {
		scale = 1
	}
	fontSize := int(math.Round(float64(style.FontSize) * scale))
	if fontSize < 8 {
		fontSize = 8
	}
	marginV := int(math.Round(float64(style.MarginV) * scale))
	if marginV < 0 {
		marginV = 0
	}
	align := 2
	switch style.Position {
	case "top":
		align = 8
	case "middle", "center":
		align = 5
	}
	font := sanitizeASSFont(style.FontFamily)
	if font == "" {
		font = DefaultFontFamily()
	}
	bold := 0
	if style.Bold {
		bold = -1
	}
	primary := assColor(style.PrimaryColor, "&H00FFFFFF")
	outline := assColor(style.OutlineColor, "&H00000000")
	back := assColor(style.BackColor, "&H00000000")

	var b strings.Builder
	b.WriteString("[Script Info]\n")
	b.WriteString("; Generated by MediaDesk ChatCut\n")
	b.WriteString("ScriptType: v4.00+\n")
	b.WriteString("WrapStyle: 0\n")
	b.WriteString("ScaledBorderAndShadow: yes\n")
	b.WriteString("YCbCr Matrix: TV.709\n")
	fmt.Fprintf(&b, "PlayResX: %d\n", width)
	fmt.Fprintf(&b, "PlayResY: %d\n", height)
	b.WriteString("\n[V4+ Styles]\n")
	b.WriteString("Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\n")
	fmt.Fprintf(&b, "Style: Default,%s,%d,%s,%s,%s,%s,%d,0,0,0,100,100,0,0,1,%d,%d,%d,40,40,%d,1\n",
		font, fontSize, primary, primary, outline, back, bold,
		maxInt(style.OutlineWidth, 0), maxInt(style.Shadow, 0), align, marginV)
	b.WriteString("\n[Events]\n")
	b.WriteString("Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n")
	for _, cue := range cues {
		text := strings.TrimSpace(cue.Text)
		if text == "" || cue.EndMs <= cue.StartMs {
			continue
		}
		escaped := EscapeASSText(text)
		// Per-cue styles are rare; render them inline so the Dialogue line can
		// keep using the single Default style.
		if cue.Style != nil {
			escaped = inlineASSOverride(mergeStyle(style, *cue.Style), height) + escaped
		}
		fmt.Fprintf(&b, "Dialogue: 0,%s,%s,Default,,0,0,0,,%s\n",
			ASSTimestamp(cue.StartMs), ASSTimestamp(cue.EndMs), escaped)
	}
	return b.String()
}

func inlineASSOverride(style SubtitleStyle, height int) string {
	scale := float64(height) / 1080.0
	if scale <= 0 {
		scale = 1
	}
	size := int(math.Round(float64(style.FontSize) * scale))
	font := sanitizeASSFont(style.FontFamily)
	if font == "" {
		font = DefaultFontFamily()
	}
	primary := assColor(style.PrimaryColor, "&H00FFFFFF")
	outline := assColor(style.OutlineColor, "&H00000000")
	bold := 0
	if style.Bold {
		bold = -1
	}
	return fmt.Sprintf("{\\fn%s\\fs%d\\c%s\\3c%s\\b%d\\bord%d\\shad%d}",
		font, size, primary, outline, bold,
		maxInt(style.OutlineWidth, 0), maxInt(style.Shadow, 0))
}

func maxInt(a, b int) int {
	if a > b {
		return a
	}
	return b
}

func sanitizeASSFont(font string) string {
	font = strings.TrimSpace(font)
	if font == "" {
		return ""
	}
	replacer := strings.NewReplacer(",", " ", "\r", " ", "\n", " ", "{", " ", "}", " ")
	return strings.TrimSpace(replacer.Replace(font))
}

// ASSTimestamp formats milliseconds as H:MM:SS.cc (centiseconds).
func ASSTimestamp(ms int64) string {
	if ms < 0 {
		ms = 0
	}
	cs := (ms + 5) / 10
	h := cs / 360000
	cs %= 360000
	m := cs / 6000
	cs %= 6000
	s := cs / 100
	cs %= 100
	return fmt.Sprintf("%d:%02d:%02d.%02d", h, m, s, cs)
}

// EscapeASSText neutralizes override blocks and newlines.
func EscapeASSText(text string) string {
	text = strings.ReplaceAll(text, "\r\n", "\n")
	text = strings.ReplaceAll(text, "\r", "\n")
	text = strings.ReplaceAll(text, "\\", "\\\\")
	text = strings.ReplaceAll(text, "{", "\\{")
	text = strings.ReplaceAll(text, "}", "\\}")
	text = strings.ReplaceAll(text, "\n", "\\N")
	return text
}

// assColor converts #RGB/#RRGGBB/#RRGGBBAA to ASS &HAABBGGRR.
func assColor(hex, fallback string) string {
	h := strings.TrimSpace(hex)
	h = strings.TrimPrefix(h, "#")
	if len(h) == 3 {
		h = string([]byte{h[0], h[0], h[1], h[1], h[2], h[2]})
	}
	if len(h) != 6 && len(h) != 8 {
		return fallback
	}
	var r, g, b, a uint64
	var err error
	if r, err = strconv.ParseUint(h[0:2], 16, 8); err != nil {
		return fallback
	}
	if g, err = strconv.ParseUint(h[2:4], 16, 8); err != nil {
		return fallback
	}
	if b, err = strconv.ParseUint(h[4:6], 16, 8); err != nil {
		return fallback
	}
	if len(h) == 8 {
		if a, err = strconv.ParseUint(h[6:8], 16, 8); err != nil {
			return fallback
		}
		// UI alpha is 00=transparent..FF=opaque; ASS alpha is inverted.
		a = 255 - a
	}
	return fmt.Sprintf("&H%02X%02X%02X%02X", a, b, g, r)
}
