package edit

import (
	"fmt"
	"sort"
	"strings"
)

// MergeRanges sorts, clamps and merges overlapping or touching intervals.
// Empty/invalid intervals are dropped.
func MergeRanges(ranges []Range) []Range {
	clean := make([]Range, 0, len(ranges))
	for _, r := range ranges {
		if r.EndMs <= r.StartMs {
			continue
		}
		clean = append(clean, r)
	}
	sort.Slice(clean, func(i, j int) bool {
		if clean[i].StartMs == clean[j].StartMs {
			return clean[i].EndMs < clean[j].EndMs
		}
		return clean[i].StartMs < clean[j].StartMs
	})
	out := make([]Range, 0, len(clean))
	for _, r := range clean {
		if len(out) == 0 || r.StartMs > out[len(out)-1].EndMs {
			out = append(out, r)
			continue
		}
		if r.EndMs > out[len(out)-1].EndMs {
			out[len(out)-1].EndMs = r.EndMs
		}
	}
	return out
}

// ClampRange clamps r to [0, duration] and reports whether anything remains.
func ClampRange(r Range, duration int64) (Range, bool) {
	if duration <= 0 {
		return Range{}, false
	}
	if r.StartMs < 0 {
		r.StartMs = 0
	}
	if r.EndMs > duration {
		r.EndMs = duration
	}
	if r.EndMs <= r.StartMs {
		return Range{}, false
	}
	return r, true
}

// IntersectRanges returns the pairwise intersections of a and b, sorted.
func IntersectRanges(a, b []Range) []Range {
	out := []Range{}
	for _, x := range a {
		for _, y := range b {
			start := x.StartMs
			if y.StartMs > start {
				start = y.StartMs
			}
			end := x.EndMs
			if y.EndMs < end {
				end = y.EndMs
			}
			if end > start {
				out = append(out, Range{StartMs: start, EndMs: end})
			}
		}
	}
	return MergeRanges(out)
}

// SubtractRanges returns the parts of base covered by none of the removals.
// Both inputs are normalized/clamped to base first.
func SubtractRanges(base Range, removals []Range) []Range {
	if base.EndMs <= base.StartMs {
		return nil
	}
	clipped := make([]Range, 0, len(removals))
	for _, r := range removals {
		if c, ok := ClampRange(r, base.EndMs); ok && c.StartMs < base.EndMs && c.EndMs > base.StartMs {
			clipped = append(clipped, c)
		}
	}
	merged := MergeRanges(clipped)
	out := []Range{}
	cursor := base.StartMs
	for _, r := range merged {
		if r.EndMs <= cursor {
			continue
		}
		if r.StartMs > cursor {
			out = append(out, Range{StartMs: cursor, EndMs: r.StartMs})
		}
		if r.EndMs > cursor {
			cursor = r.EndMs
		}
	}
	if cursor < base.EndMs {
		out = append(out, Range{StartMs: cursor, EndMs: base.EndMs})
	}
	return out
}

// ExpandRange grows r by padding on both sides (clamped later by the caller).
func ExpandRange(r Range, paddingMs int64) Range {
	if paddingMs <= 0 {
		return r
	}
	return Range{StartMs: r.StartMs - paddingMs, EndMs: r.EndMs + paddingMs}
}

// ShrinkRange trims padding from both sides, returning the remainder if any.
func ShrinkRange(r Range, paddingMs int64) (Range, bool) {
	if paddingMs <= 0 {
		return r, r.EndMs > r.StartMs
	}
	return Range{StartMs: r.StartMs + paddingMs, EndMs: r.EndMs - paddingMs},
		r.EndMs-r.StartMs > 2*paddingMs
}

// BuildKeepRanges computes the complement of removals inside [0, duration].
// Removals shorter than JoinGapMs are ignored (avoids micro-cuts), and kept
// islands shorter than MinClipMs are folded into the surrounding removal.
func BuildKeepRanges(durationMs int64, removals []Range, opts CleanOptions) ([]Range, error) {
	if durationMs <= 0 {
		return nil, Errf(CodeEmptyCut, "素材时长为 0，无法生成剪辑区间。")
	}
	clipped := make([]Range, 0, len(removals))
	for _, r := range removals {
		c, ok := ClampRange(r, durationMs)
		if !ok {
			continue
		}
		if opts.JoinGapMs > 0 && c.Length() < opts.JoinGapMs {
			continue
		}
		clipped = append(clipped, c)
	}
	merged := MergeRanges(clipped)
	keep := SubtractRanges(Range{StartMs: 0, EndMs: durationMs}, merged)

	if opts.MinClipMs > 0 && len(keep) > 0 {
		filtered := make([]Range, 0, len(keep))
		for _, k := range keep {
			if k.Length() >= opts.MinClipMs {
				filtered = append(filtered, k)
			}
		}
		keep = filtered
	}
	if len(keep) == 0 {
		return nil, Errf(CodeEmptyCut, "清理后没有可保留的内容，请减少删除范围。")
	}
	return keep, nil
}

// timelineRemovals collects every reason-specific removal in source time.
// Silence ranges are only included while RemoveSilence is enabled.
func timelineRemovals(t *Timeline) []Removal {
	opts := t.CleanOptions
	out := []Removal{}
	if opts.RemoveSilence {
		for _, s := range t.Silences {
			r, ok := ShrinkRange(s, opts.SilencePaddingMs)
			if !ok {
				continue
			}
			if c, ok := ClampRange(r, t.SourceDurationMs); ok {
				out = append(out, Removal{Range: c, Reason: ReasonSilence})
			}
		}
	}
	for _, c := range t.Cues {
		if c.Enabled || c.EndMs <= c.StartMs {
			continue
		}
		r := ExpandRange(c.Range(), opts.CutPaddingMs)
		if c2, ok := ClampRange(r, t.SourceDurationMs); ok {
			out = append(out, Removal{Range: c2, Reason: ReasonCue})
		}
	}
	for _, r := range t.Removed {
		if c, ok := ClampRange(r.Range, t.SourceDurationMs); ok {
			reason := r.Reason
			if reason == "" {
				reason = ReasonManual
			}
			out = append(out, Removal{Range: c, Reason: reason})
		}
	}
	return out
}

// primaryTrack returns the first track of a kind (nil when absent).
func primaryTrack(t *Timeline, kind string) *Track {
	for i := range t.Tracks {
		if t.Tracks[i].Kind == kind {
			return &t.Tracks[i]
		}
	}
	return nil
}

// ensureTrack returns the first track of a kind, creating it when missing.
func ensureTrack(t *Timeline, kind string) *Track {
	if tr := primaryTrack(t, kind); tr != nil {
		return tr
	}
	name := "视频轨"
	if kind == TrackAudio {
		name = "音频轨"
	}
	t.Tracks = append(t.Tracks, Track{ID: "track-" + kind, Kind: kind, Name: name, Clips: []Clip{}})
	return &t.Tracks[len(t.Tracks)-1]
}

func clipsFromRanges(assetID string, ranges []Range, prefix string) []Clip {
	out := make([]Clip, 0, len(ranges))
	for i, r := range ranges {
		out = append(out, Clip{
			ID:      fmt.Sprintf("%s-%d", prefix, i+1),
			AssetID: assetID,
			InMs:    r.StartMs,
			OutMs:   r.EndMs,
			Order:   i,
		})
	}
	return out
}

// Rebuild recomputes the materialized clip list from cues/removals/silences
// and refreshes stats. Every mutation path calls it before persisting, so the
// stored clips can never lag behind the transcript.
func Rebuild(t *Timeline) error {
	Normalize(t)
	if strings.TrimSpace(t.PrimaryAssetID) == "" {
		return Errf(CodeInvalid, "时间线还没有主素材，请先导入并选择视频素材。")
	}
	removals := timelineRemovals(t)
	keep, err := BuildKeepRanges(t.SourceDurationMs, rangesOf(removals), t.CleanOptions)
	if err != nil {
		return err
	}
	ensureTrack(t, TrackVideo)
	ensureTrack(t, TrackAudio)
	// Re-fetch after both appends: the second append may reallocate Tracks and
	// invalidate a pointer obtained before it.
	video := primaryTrack(t, TrackVideo)
	audio := primaryTrack(t, TrackAudio)
	video.Clips = clipsFromRanges(t.PrimaryAssetID, keep, "clip-v")
	audio.Clips = clipsFromRanges(t.PrimaryAssetID, keep, "clip-a")
	t.Stats = computeStats(t, removals, keep)
	return nil
}

// RecomputeStatsFromClips refreshes stats without touching the clip list. It is
// used when a caller persists an explicit clip list (e.g. MCP update).
func RecomputeStatsFromClips(t *Timeline) {
	Normalize(t)
	removals := timelineRemovals(t)
	keep := videoRanges(t)
	t.Stats = computeStats(t, removals, keep)
}

func rangesOf(removals []Removal) []Range {
	out := make([]Range, 0, len(removals))
	for _, r := range removals {
		out = append(out, r.Range)
	}
	return out
}

func countReason(removals []Removal, reason string) int {
	n := 0
	for _, r := range removals {
		if r.Reason == reason {
			n++
		}
	}
	return n
}

func rangesByReason(removals []Removal, reason string, duration int64) []Range {
	rs := []Range{}
	for _, r := range removals {
		if r.Reason != reason {
			continue
		}
		if c, ok := ClampRange(r.Range, duration); ok {
			rs = append(rs, c)
		}
	}
	return MergeRanges(rs)
}

func sumRanges(ranges []Range) int64 {
	var total int64
	for _, r := range ranges {
		total += r.Length()
	}
	return total
}

// subtractAll removes removals from every base interval, returning a merged
// remainder. Used to attribute overlapping removal reasons without double
// counting.
func subtractAll(base []Range, removals []Range) []Range {
	out := append([]Range(nil), base...)
	for _, r := range removals {
		next := []Range{}
		for _, b := range out {
			next = append(next, SubtractRanges(b, []Range{r})...)
		}
		out = next
		if len(out) == 0 {
			break
		}
	}
	return MergeRanges(out)
}

func computeStats(t *Timeline, removals []Removal, keep []Range) TimelineStats {
	stats := t.Stats // preserve LastCleanedAt/LastRenderedAt
	stats.SourceDurationMs = t.SourceDurationMs
	stats.OutputDurationMs = 0
	for _, k := range keep {
		stats.OutputDurationMs += k.Length()
	}
	stats.RemovedMs = t.SourceDurationMs - stats.OutputDurationMs
	if stats.RemovedMs < 0 {
		stats.RemovedMs = 0
	}
	// Attribute the actually cut area in priority order so overlapping cue /
	// filler / silence / manual ranges are counted once and the category totals
	// always add up to RemovedMs.
	remaining := SubtractRanges(Range{StartMs: 0, EndMs: t.SourceDurationMs}, keep)
	take := func(reason string) int64 {
		inter := IntersectRanges(rangesByReason(removals, reason, t.SourceDurationMs), remaining)
		remaining = subtractAll(remaining, inter)
		return sumRanges(inter)
	}
	stats.RemovedCueMs = take(ReasonCue)
	stats.RemovedSilenceMs = take(ReasonSilence)
	stats.RemovedFillerMs = take(ReasonFiller)
	stats.RemovedManualMs = take(ReasonManual) + sumRanges(remaining)
	stats.CutCount = len(keep)
	stats.CueCount = len(t.Cues)
	stats.EnabledCueCount = 0
	for _, c := range t.Cues {
		if c.Enabled {
			stats.EnabledCueCount++
		}
	}
	stats.FillerCount = countReason(removals, ReasonFiller)
	stats.SilenceCount = countReason(removals, ReasonSilence)
	return stats
}

// videoRanges returns the video track clips as ranges in source time. It
// always returns a non-nil slice so JSON consumers never receive null.
func videoRanges(t *Timeline) []Range {
	out := []Range{}
	tr := primaryTrack(t, TrackVideo)
	if tr == nil {
		return out
	}
	for _, c := range tr.Clips {
		out = append(out, Range{StartMs: c.InMs, EndMs: c.OutMs})
	}
	return out
}

// CutList returns the current materialized keep list.
func CutList(t *Timeline) []Range { return videoRanges(t) }

// OutputDuration sums the materialized clips.
func OutputDuration(t *Timeline) int64 {
	var total int64
	for _, r := range videoRanges(t) {
		total += r.Length()
	}
	return total
}
