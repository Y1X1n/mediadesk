// Package edit implements the ChatCut-style transcript-driven editing core:
// timeline/cut-list math, filler and silence cleaning, subtitle output
// (SRT/ASS) and the ffmpeg render pipeline. It is shared by the local HTTP API
// and the MCP server so both surfaces behave identically.
package edit

import (
	"encoding/json"
	"fmt"
	"strings"
)

const (
	TrackVideo = "video"
	TrackAudio = "audio"

	ReasonCue     = "cue"
	ReasonFiller  = "filler"
	ReasonSilence = "silence"
	ReasonManual  = "manual"
)

// DefaultFillerWords is the starting Chinese/English filler list. Users can
// replace it per project; matching is literal for CJK and word-bounded for
// ASCII (see FindFillerSpans).
var DefaultFillerWords = []string{
	"嗯", "嗯嗯", "啊", "啊啊", "呃", "额", "哎呀",
	"那个", "这个", "就是", "就是说", "然后就是",
	"um", "uh", "erm", "hmm", "you know",
}

// Range is a half-open millisecond interval [StartMs, EndMs).
type Range struct {
	StartMs int64 `json:"startMs"`
	EndMs   int64 `json:"endMs"`
}

// Length returns the interval duration in milliseconds.
func (r Range) Length() int64 { return r.EndMs - r.StartMs }

// Removal records an interval removed from the source timeline.
type Removal struct {
	Range
	Reason string `json:"reason"`
	// A completely removed filler has no surviving piece to carry its text.
	// Optional in existing timeline JSON; not a separate subtitle or clip.
	WholeFillerCue *Cue `json:"wholeFillerCue,omitempty"`
}

// Clip is one kept interval of a source asset on a track.
type Clip struct {
	ID      string `json:"id"`
	AssetID string `json:"assetId"`
	InMs    int64  `json:"inMs"`
	OutMs   int64  `json:"outMs"`
	Order   int    `json:"order"`
}

// Track groups clips. Phase 1 produces one video and one mirrored audio track,
// but the shape is intentionally multi-track ready.
type Track struct {
	ID    string `json:"id"`
	Kind  string `json:"kind"`
	Name  string `json:"name"`
	Muted bool   `json:"muted,omitempty"`
	Clips []Clip `json:"clips"`
}

// SubtitleStyle controls ASS/SRT rendering. FontSize and MarginV are expressed
// against a 1080p reference height and scaled to the render resolution.
type SubtitleStyle struct {
	Preset       string `json:"preset"`
	FontFamily   string `json:"fontFamily"`
	FontSize     int    `json:"fontSize"`
	PrimaryColor string `json:"primaryColor"`
	OutlineColor string `json:"outlineColor"`
	BackColor    string `json:"backColor"`
	OutlineWidth int    `json:"outlineWidth"`
	Shadow       int    `json:"shadow"`
	Bold         bool   `json:"bold"`
	Position     string `json:"position"` // bottom | middle | top
	MarginV      int    `json:"marginV"`
}

// Cue is a transcript subtitle in source-asset time.
type Cue struct {
	ID       string         `json:"id"`
	AssetID  string         `json:"assetId"`
	StartMs  int64          `json:"startMs"`
	EndMs    int64          `json:"endMs"`
	Text     string         `json:"text"`
	Enabled  bool           `json:"enabled"`
	Origin   string         `json:"origin,omitempty"`
	Style    *SubtitleStyle `json:"style,omitempty"`
	Original string         `json:"originalText,omitempty"`
	// GroupID/OriginalStartMs/OriginalEndMs/CleanedText let a later auto-clean
	// recompute filler cuts from the pre-clean text instead of only appending
	// new ranges. CleanedText also detects manual edits: when Text differs the
	// cue is treated as a new source and no longer regroups.
	GroupID         string `json:"groupId,omitempty"`
	OriginalStartMs int64  `json:"originalStartMs,omitempty"`
	OriginalEndMs   int64  `json:"originalEndMs,omitempty"`
	CleanedText     string `json:"cleanedText,omitempty"`
}

// UnmarshalJSON makes missing enabled flags default to true so hand-written
// MCP payloads and older saved timelines keep all cues.
func (c *Cue) UnmarshalJSON(data []byte) error {
	type cueAlias Cue
	aux := struct {
		Enabled *bool `json:"enabled"`
		*cueAlias
	}{cueAlias: (*cueAlias)(c)}
	if err := json.Unmarshal(data, &aux); err != nil {
		return err
	}
	if aux.Enabled == nil {
		c.Enabled = true
	} else {
		c.Enabled = *aux.Enabled
	}
	return nil
}

// Range returns the cue span.
func (c Cue) Range() Range { return Range{StartMs: c.StartMs, EndMs: c.EndMs} }

// CleanOptions controls transcript cleanup and cut-list shaping.
type CleanOptions struct {
	RemoveFillers        bool     `json:"removeFillers"`
	FillerWords          []string `json:"fillerWords"`
	FillerPaddingMs      int64    `json:"fillerPaddingMs"`
	RemoveSilence        bool     `json:"removeSilence"`
	SilenceThresholdDb   float64  `json:"silenceThresholdDb"`
	SilenceMinDurationMs int64    `json:"silenceMinDurationMs"`
	SilencePaddingMs     int64    `json:"silencePaddingMs"`
	CutPaddingMs         int64    `json:"cutPaddingMs"`
	JoinGapMs            int64    `json:"joinGapMs"`
	MinClipMs            int64    `json:"minClipMs"`
}

// RenderSettings are persisted with the timeline and overridable per render.
type RenderSettings struct {
	Width         int    `json:"width"`
	Height        int    `json:"height"`
	FPS           int    `json:"fps"`
	CRF           int    `json:"crf"`
	Preset        string `json:"preset"`
	BurnSubtitles bool   `json:"burnSubtitles"`
}

// TimelineStats is a derived summary returned to the UI/MCP.
type TimelineStats struct {
	SourceDurationMs int64  `json:"sourceDurationMs"`
	OutputDurationMs int64  `json:"outputDurationMs"`
	RemovedMs        int64  `json:"removedMs"`
	RemovedCueMs     int64  `json:"removedCueMs"`
	RemovedFillerMs  int64  `json:"removedFillerMs"`
	RemovedSilenceMs int64  `json:"removedSilenceMs"`
	RemovedManualMs  int64  `json:"removedManualMs"`
	CutCount         int    `json:"cutCount"`
	CueCount         int    `json:"cueCount"`
	EnabledCueCount  int    `json:"enabledCueCount"`
	FillerCount      int    `json:"fillerCount"`
	SilenceCount     int    `json:"silenceCount"`
	LastCleanedAt    string `json:"lastCleanedAt,omitempty"`
	LastRenderedAt   string `json:"lastRenderedAt,omitempty"`
}

// Timeline is the project-level edit document persisted in edit_timelines.
type Timeline struct {
	ProjectID        string         `json:"projectId"`
	Revision         int            `json:"revision"`
	PrimaryAssetID   string         `json:"primaryAssetId"`
	SourceDurationMs int64          `json:"sourceDurationMs"`
	Tracks           []Track        `json:"tracks"`
	Cues             []Cue          `json:"cues"`
	Removed          []Removal      `json:"removed"`
	Silences         []Range        `json:"silences"`
	CleanOptions     CleanOptions   `json:"cleanOptions"`
	SubtitleStyle    SubtitleStyle  `json:"subtitleStyle"`
	Render           RenderSettings `json:"render"`
	Stats            TimelineStats  `json:"stats"`
	UpdatedAt        string         `json:"updatedAt"`
}

// OutputCue is a subtitle piece mapped onto the rendered (cut) timeline.
type OutputCue struct {
	StartMs int64          `json:"startMs"`
	EndMs   int64          `json:"endMs"`
	Text    string         `json:"text"`
	Style   *SubtitleStyle `json:"style,omitempty"`
}

// TimelineView is the API/MCP read shape: the document plus derived output.
type TimelineView struct {
	Timeline   Timeline    `json:"timeline"`
	CutList    []Range     `json:"cutList"`
	OutputCues []OutputCue `json:"outputCues"`
}

// Error carries a stable API error code alongside a human message.
type Error struct {
	Code    string
	Message string
}

func (e *Error) Error() string { return e.Message }

// Errf builds an Error with a stable code.
func Errf(code, format string, args ...any) *Error {
	return &Error{Code: code, Message: fmt.Sprintf(format, args...)}
}

// Error codes shared with the API envelope.
const (
	CodeInvalid      = "ERR_INVALID_ARGUMENT"
	CodeNotFound     = "ERR_NOT_FOUND"
	CodeToolMissing  = "ERR_TOOL_MISSING"
	CodeRenderFailed = "ERR_RENDER_FAILED"
	CodeEmptyCut     = "ERR_EMPTY_CUT"
	CodeCancelled    = "ERR_CANCELLED"
	CodeIO           = "ERR_IO"
	CodeDB           = "ERR_DB"
)

// DefaultCleanOptions returns Phase 1 defaults (silence + fillers enabled).
func DefaultCleanOptions() CleanOptions {
	return CleanOptions{
		RemoveFillers:        true,
		FillerWords:          append([]string(nil), DefaultFillerWords...),
		FillerPaddingMs:      60,
		RemoveSilence:        true,
		SilenceThresholdDb:   -35,
		SilenceMinDurationMs: 450,
		SilencePaddingMs:     120,
		CutPaddingMs:         60,
		JoinGapMs:            80,
		MinClipMs:            180,
	}
}

// DefaultRenderSettings returns the 1080p H.264/AAC baseline.
func DefaultRenderSettings() RenderSettings {
	return RenderSettings{
		Width: 1920, Height: 1080, FPS: 30, CRF: 20, Preset: "veryfast",
		BurnSubtitles: true,
	}
}

// DefaultSubtitleStyle returns a bottom-centered white-on-black-outline style.
func DefaultSubtitleStyle() SubtitleStyle {
	return SubtitleStyle{
		Preset:       "default",
		FontFamily:   "",
		FontSize:     60,
		PrimaryColor: "#FFFFFF",
		OutlineColor: "#000000",
		BackColor:    "#00000000",
		OutlineWidth: 4,
		Shadow:       1,
		Bold:         false,
		Position:     "bottom",
		MarginV:      56,
	}
}

// Normalize fills zero values with defaults and clamps ranges. It is called on
// every load/save so stored JSON from older or hand-written sources is safe.
func Normalize(t *Timeline) {
	if t.CleanOptions.FillerWords == nil {
		t.CleanOptions.FillerWords = append([]string(nil), DefaultFillerWords...)
	}
	if t.CleanOptions.SilenceThresholdDb == 0 {
		t.CleanOptions.SilenceThresholdDb = DefaultCleanOptions().SilenceThresholdDb
	}
	if t.CleanOptions.SilenceMinDurationMs <= 0 {
		t.CleanOptions.SilenceMinDurationMs = DefaultCleanOptions().SilenceMinDurationMs
	}
	if t.CleanOptions.FillerPaddingMs < 0 {
		t.CleanOptions.FillerPaddingMs = 0
	}
	if t.CleanOptions.SilencePaddingMs < 0 {
		t.CleanOptions.SilencePaddingMs = 0
	}
	if t.CleanOptions.CutPaddingMs < 0 {
		t.CleanOptions.CutPaddingMs = 0
	}
	if t.CleanOptions.JoinGapMs < 0 {
		t.CleanOptions.JoinGapMs = 0
	}
	if t.CleanOptions.MinClipMs <= 0 {
		t.CleanOptions.MinClipMs = DefaultCleanOptions().MinClipMs
	}
	if t.SourceDurationMs < 0 {
		t.SourceDurationMs = 0
	}
	if t.Tracks == nil {
		t.Tracks = []Track{}
	}
	if t.Cues == nil {
		t.Cues = []Cue{}
	}
	if t.Removed == nil {
		t.Removed = []Removal{}
	}
	if t.Silences == nil {
		t.Silences = []Range{}
	}
	if t.Render.Width <= 0 || t.Render.Height <= 0 {
		d := DefaultRenderSettings()
		t.Render.Width, t.Render.Height = d.Width, d.Height
	}
	if t.Render.FPS <= 0 {
		t.Render.FPS = DefaultRenderSettings().FPS
	}
	if t.Render.CRF <= 0 || t.Render.CRF > 51 {
		t.Render.CRF = DefaultRenderSettings().CRF
	}
	if strings.TrimSpace(t.Render.Preset) == "" {
		t.Render.Preset = DefaultRenderSettings().Preset
	}
	if t.SubtitleStyle.PrimaryColor == "" || t.SubtitleStyle.OutlineColor == "" {
		d := DefaultSubtitleStyle()
		if t.SubtitleStyle.PrimaryColor == "" {
			t.SubtitleStyle.PrimaryColor = d.PrimaryColor
		}
		if t.SubtitleStyle.OutlineColor == "" {
			t.SubtitleStyle.OutlineColor = d.OutlineColor
		}
	}
	if t.SubtitleStyle.FontSize <= 0 {
		t.SubtitleStyle.FontSize = DefaultSubtitleStyle().FontSize
	}
	if t.SubtitleStyle.OutlineWidth < 0 {
		t.SubtitleStyle.OutlineWidth = 0
	}
	if t.SubtitleStyle.Shadow < 0 {
		t.SubtitleStyle.Shadow = 0
	}
	if t.SubtitleStyle.Position == "" {
		t.SubtitleStyle.Position = "bottom"
	}
	if t.SubtitleStyle.MarginV < 0 {
		t.SubtitleStyle.MarginV = 0
	}
	for i := range t.Tracks {
		t.Tracks[i].Clips = normalizeClips(t.Tracks[i].Clips, t.SourceDurationMs)
	}
	seen := map[string]bool{}
	for i := range t.Cues {
		c := &t.Cues[i]
		if strings.TrimSpace(c.ID) == "" {
			c.ID = fmt.Sprintf("cue-%d", i+1)
		}
		for seen[c.ID] {
			c.ID = fmt.Sprintf("%s-%d", c.ID, i+1)
		}
		seen[c.ID] = true
		if c.EndMs < c.StartMs {
			c.StartMs, c.EndMs = c.EndMs, c.StartMs
		}
		if c.StartMs < 0 {
			c.StartMs = 0
		}
		if t.SourceDurationMs > 0 && c.EndMs > t.SourceDurationMs {
			c.EndMs = t.SourceDurationMs
		}
	}
}

func normalizeClips(clips []Clip, duration int64) []Clip {
	out := make([]Clip, 0, len(clips))
	for _, c := range clips {
		if c.OutMs < c.InMs {
			c.InMs, c.OutMs = c.OutMs, c.InMs
		}
		if c.InMs < 0 {
			c.InMs = 0
		}
		if duration > 0 && c.OutMs > duration {
			c.OutMs = duration
		}
		if c.OutMs <= c.InMs {
			continue
		}
		c.Order = len(out)
		if strings.TrimSpace(c.ID) == "" {
			c.ID = fmt.Sprintf("clip-%d", len(out)+1)
		}
		out = append(out, c)
	}
	return out
}
