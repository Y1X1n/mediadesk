package edit

import (
	"context"
	"fmt"
	"sort"
	"strings"
	"time"

	"mediadesk-go/internal/store"
)

// CleanRequest overrides clean options for one auto-clean run. Nil fields keep
// the project's current value.
type CleanRequest struct {
	RemoveFillers        *bool     `json:"removeFillers"`
	RemoveSilence        *bool     `json:"removeSilence"`
	FillerWords          *[]string `json:"fillerWords"`
	FillerPaddingMs      *int64    `json:"fillerPaddingMs"`
	SilenceThresholdDb   *float64  `json:"silenceThresholdDb"`
	SilenceMinDurationMs *int64    `json:"silenceMinDurationMs"`
	SilencePaddingMs     *int64    `json:"silencePaddingMs"`
	CutPaddingMs         *int64    `json:"cutPaddingMs"`
	JoinGapMs            *int64    `json:"joinGapMs"`
	MinClipMs            *int64    `json:"minClipMs"`
	Cues                 *[]Cue    `json:"cues"`
}

func (r CleanRequest) apply(t *Timeline) {
	o := &t.CleanOptions
	if r.RemoveFillers != nil {
		o.RemoveFillers = *r.RemoveFillers
	}
	if r.RemoveSilence != nil {
		o.RemoveSilence = *r.RemoveSilence
	}
	if r.FillerWords != nil {
		words := make([]string, len(*r.FillerWords))
		copy(words, *r.FillerWords)
		o.FillerWords = words
	}
	if r.FillerPaddingMs != nil {
		o.FillerPaddingMs = *r.FillerPaddingMs
	}
	if r.SilenceThresholdDb != nil {
		o.SilenceThresholdDb = *r.SilenceThresholdDb
	}
	if r.SilenceMinDurationMs != nil {
		o.SilenceMinDurationMs = *r.SilenceMinDurationMs
	}
	if r.SilencePaddingMs != nil {
		o.SilencePaddingMs = *r.SilencePaddingMs
	}
	if r.CutPaddingMs != nil {
		o.CutPaddingMs = *r.CutPaddingMs
	}
	if r.JoinGapMs != nil {
		o.JoinGapMs = *r.JoinGapMs
	}
	if r.MinClipMs != nil {
		o.MinClipMs = *r.MinClipMs
	}
	if r.Cues != nil {
		t.Cues = normalizeIncomingCues(*r.Cues, t.PrimaryAssetID, t.SourceDurationMs)
	}
}

func normalizeIncomingCues(cues []Cue, assetID string, duration int64) []Cue {
	out := make([]Cue, 0, len(cues))
	for i, c := range cues {
		if c.ID == "" {
			c.ID = fmt.Sprintf("cue-%d", i+1)
		}
		if c.AssetID == "" {
			c.AssetID = assetID
		}
		c.Text = strings.TrimSpace(c.Text)
		if c.EndMs < c.StartMs {
			c.StartMs, c.EndMs = c.EndMs, c.StartMs
		}
		if c.StartMs < 0 {
			c.StartMs = 0
		}
		if duration > 0 && c.EndMs > duration {
			c.EndMs = duration
		}
		if c.Origin == "" {
			c.Origin = "manual"
		}
		out = append(out, c)
	}
	sort.SliceStable(out, func(i, j int) bool {
		if out[i].StartMs == out[j].StartMs {
			return out[i].EndMs < out[j].EndMs
		}
		return out[i].StartMs < out[j].StartMs
	})
	return out
}

// AutoClean removes configured fillers and/or detected silences, then rebuilds
// the cut list and persists the result.
func (m *Manager) AutoClean(projectID string, req CleanRequest) (TimelineView, error) {
	m.opMu.Lock()
	defer m.opMu.Unlock()
	t, err := m.GetTimeline(projectID)
	if err != nil {
		return TimelineView{}, err
	}
	req.apply(&t)
	Normalize(&t)
	if t.PrimaryAssetID == "" {
		return TimelineView{}, Errf(CodeInvalid, "项目还没有可剪辑的素材，请先导入视频。")
	}
	if t.CleanOptions.RemoveSilence {
		path, _, err := m.assetPath(projectID, t.PrimaryAssetID)
		if err != nil {
			return TimelineView{}, err
		}
		// Bound the external probe/detect work so a pathological long video
		// cannot hang the request forever. ProbeMedia is called once and its
		// duration/audio info is reused for both fallbacks and the silence skip.
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Minute)
		defer cancel()
		info, probeErr := ProbeMedia(ctx, path)
		if probeErr == nil && t.SourceDurationMs == 0 {
			t.SourceDurationMs = info.DurationMs
		}
		if t.SourceDurationMs == 0 {
			t.SourceDurationMs = maxCueEnd(t.Cues)
		}
		if t.SourceDurationMs == 0 {
			return TimelineView{}, Errf(CodeInvalid, "素材时长为 0，无法检测静音。")
		}
		// A video without an audio stream has no silence to detect; skip the
		// ffmpeg call instead of surfacing a confusing "stream not found" error.
		if probeErr == nil && !info.HasAudio {
			t.Silences = []Range{}
		} else {
			silences, err := DetectSilences(ctx, path,
				t.CleanOptions.SilenceThresholdDb, t.CleanOptions.SilenceMinDurationMs, t.SourceDurationMs)
			if err != nil {
				return TimelineView{}, err
			}
			t.Silences = silences
		}
	}
	// Filler cuts are derived from the pre-clean text, so every run starts
	// from a clean slate. Otherwise changing the word list would keep old
	// ranges while the cue text already changed (and could never be undone).
	// Rehydrate only cues consumed in full by the prior automatic pass. A
	// partial split never carries this snapshot, so a manual delete stays cut.
	seen := make(map[string]bool, len(t.Cues))
	for _, c := range t.Cues {
		seen[c.ID] = true
	}
	restored := false
	for _, r := range t.Removed {
		c := r.WholeFillerCue
		if r.Reason != ReasonFiller || c == nil || c.ID == "" || seen[c.ID] ||
			(c.AssetID != "" && c.AssetID != t.PrimaryAssetID) {
			continue
		}
		t.Cues = append(t.Cues, *c)
		seen[c.ID], restored = true, true
	}
	if restored {
		sort.SliceStable(t.Cues, func(i, j int) bool { return t.Cues[i].StartMs < t.Cues[j].StartMs })
	}
	t.Removed = withoutReason(t.Removed, ReasonFiller)
	t.Cues = regroupCuesForCleaning(t.Cues)
	if t.CleanOptions.RemoveFillers {
		cleaned, removals, _ := CleanCues(t.Cues, t.CleanOptions.FillerWords, t.CleanOptions.FillerPaddingMs)
		t.Cues = cleaned
		t.Removed = append(t.Removed, removals...)
	}
	t.Stats.LastCleanedAt = store.NowISO()
	if err := Rebuild(&t); err != nil {
		return TimelineView{}, err
	}
	saved, err := m.save(&t)
	if err != nil {
		return TimelineView{}, err
	}
	return View(saved), nil
}

func withoutReason(removals []Removal, reason string) []Removal {
	out := make([]Removal, 0, len(removals))
	for _, r := range removals {
		if r.Reason != reason {
			out = append(out, r)
		}
	}
	return out
}

// regroupCuesForCleaning collapses previously cleaned cue pieces back into
// their original cue so filler cuts can be recomputed with the current word
// list. Manually edited pieces are treated as new sources and never collapsed.
func regroupCuesForCleaning(cues []Cue) []Cue {
	// If any piece in a group was edited or individually toggled, keep every
	// piece as its own baseline instead of recreating the original cue and
	// silently undoing the edit/toggle.
	editedGroups := map[string]bool{}
	groupTotal := map[string]int{}
	groupEnabled := map[string]int{}
	for _, cue := range cues {
		if cue.GroupID == "" {
			continue
		}
		groupTotal[cue.GroupID]++
		if cue.Enabled {
			groupEnabled[cue.GroupID]++
		}
		reusable := cue.Original != "" && cue.CleanedText != "" && cue.Text == cue.CleanedText
		if !reusable {
			editedGroups[cue.GroupID] = true
		}
	}
	for groupID, total := range groupTotal {
		if enabled := groupEnabled[groupID]; enabled > 0 && enabled < total {
			editedGroups[groupID] = true
		}
	}
	order := []string{}
	groups := map[string][]int{}
	for i, cue := range cues {
		reusable := cue.GroupID != "" && cue.Original != "" && cue.CleanedText != "" && cue.Text == cue.CleanedText
		if editedGroups[cue.GroupID] {
			reusable = false
		}
		key := cue.GroupID
		if !reusable {
			key = fmt.Sprintf("\x00%d-%s", i, cue.ID)
		}
		if _, ok := groups[key]; !ok {
			order = append(order, key)
		}
		groups[key] = append(groups[key], i)
	}
	out := make([]Cue, 0, len(cues))
	for _, key := range order {
		idxs := groups[key]
		first := cues[idxs[0]]
		reusable := first.GroupID != "" && first.Original != "" && first.CleanedText != "" && first.Text == first.CleanedText
		if editedGroups[first.GroupID] {
			reusable = false
		}
		if !reusable {
			// Reset identity so a manual edit becomes the new baseline.
			first.Original = ""
			first.GroupID = ""
			first.OriginalStartMs = 0
			first.OriginalEndMs = 0
			first.CleanedText = ""
			out = append(out, first)
			continue
		}
		start, end := first.OriginalStartMs, first.OriginalEndMs
		if end == 0 {
			start, end = first.StartMs, first.EndMs
			for _, i := range idxs[1:] {
				if cues[i].StartMs < start {
					start = cues[i].StartMs
				}
				if cues[i].EndMs > end {
					end = cues[i].EndMs
				}
			}
		}
		enabled := false
		for _, i := range idxs {
			if cues[i].Enabled {
				enabled = true
				break
			}
		}
		out = append(out, Cue{
			ID: first.GroupID, AssetID: first.AssetID,
			StartMs: start, EndMs: end, Text: first.Original, Enabled: enabled,
			Origin: "cleaned", Style: first.Style,
			Original: first.Original, GroupID: first.GroupID,
			OriginalStartMs: start, OriginalEndMs: end, CleanedText: first.Original,
		})
	}
	return out
}

// breakCueGroup turns a group of cleaned cue pieces into independent cues after
// a manual delete/edit so a later auto-clean cannot recreate the removed text.
func breakCueGroup(cues []Cue, groupID string) {
	if groupID == "" {
		return
	}
	for i := range cues {
		if cues[i].GroupID != groupID {
			continue
		}
		cues[i].GroupID = ""
		cues[i].Original = ""
		cues[i].OriginalStartMs = 0
		cues[i].OriginalEndMs = 0
		cues[i].CleanedText = ""
	}
}
