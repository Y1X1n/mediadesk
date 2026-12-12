package edit

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"

	"mediadesk-go/internal/store"
)

type sourceAsset struct {
	ID         string
	Kind       string
	Filename   string
	RelPath    string
	DurationMs int64
	Cues       []Cue
}

// Manager owns timeline persistence and render jobs for one workspace.
type Manager struct {
	Store *store.Store

	// Progress, when set, receives render job snapshots (used by the API to
	// broadcast WebSocket events). It must be safe for concurrent calls.
	Progress func(RenderJob)

	mu   sync.Mutex
	jobs map[string]*renderJobState
	seq  int

	// opMu serializes timeline read-modify-write operations so a render
	// completion (TouchRendered) cannot overwrite a concurrent save.
	opMu sync.Mutex
}

// NewManager creates an edit manager over the shared workspace store.
func NewManager(st *store.Store) *Manager {
	return &Manager{Store: st, jobs: map[string]*renderJobState{}}
}

func (m *Manager) projectFolder(projectID string) (string, error) {
	if strings.TrimSpace(projectID) == "" {
		return "", Errf(CodeInvalid, "缺少 projectId。")
	}
	var folder string
	err := m.Store.DB.QueryRow(`SELECT folder_rel_path FROM projects WHERE id = ?`, projectID).Scan(&folder)
	if errors.Is(err, sql.ErrNoRows) {
		return "", Errf(CodeNotFound, "项目不存在。")
	}
	if err != nil {
		return "", Errf(CodeDB, "读取项目失败：%v", err)
	}
	if strings.TrimSpace(folder) == "" {
		return "", Errf(CodeNotFound, "项目目录未初始化。")
	}
	return folder, nil
}

// ProjectRoot exposes the validated project directory for file serving.
func (m *Manager) ProjectRoot(projectID string) (string, error) {
	return m.projectDir(projectID)
}

func (m *Manager) projectDir(projectID string) (string, error) {
	folder, err := m.projectFolder(projectID)
	if err != nil {
		return "", err
	}
	base := filepath.Join(m.Store.WorkspaceRoot, "projects")
	clean := filepath.Clean(filepath.Join(base, filepath.FromSlash(folder)))
	rel, err := filepath.Rel(base, clean)
	if err != nil || strings.HasPrefix(rel, "..") {
		return "", Errf(CodeInvalid, "项目路径不合法。")
	}
	return clean, nil
}

func (m *Manager) assetPath(projectID, assetID string) (string, sourceAsset, error) {
	var a sourceAsset
	var duration sql.NullInt64
	var asrRaw sql.NullString
	err := m.Store.DB.QueryRow(
		`SELECT id, kind, filename, rel_path, duration_ms, asr_json
		 FROM media_assets WHERE id = ? AND project_id = ?`, assetID, projectID).
		Scan(&a.ID, &a.Kind, &a.Filename, &a.RelPath, &duration, &asrRaw)
	if errors.Is(err, sql.ErrNoRows) {
		return "", a, Errf(CodeNotFound, "素材不存在。")
	}
	if err != nil {
		return "", a, Errf(CodeDB, "读取素材失败：%v", err)
	}
	if duration.Valid {
		a.DurationMs = duration.Int64
	}
	if asrRaw.Valid && strings.TrimSpace(asrRaw.String) != "" {
		var holder struct {
			Cues []Cue `json:"cues"`
		}
		if json.Unmarshal([]byte(asrRaw.String), &holder) == nil {
			a.Cues = holder.Cues
		}
	}
	dir, err := m.projectDir(projectID)
	if err != nil {
		return "", a, err
	}
	path := filepath.Clean(filepath.Join(dir, filepath.FromSlash(a.RelPath)))
	rel, err := filepath.Rel(dir, path)
	if err != nil || strings.HasPrefix(rel, "..") {
		return "", a, Errf(CodeInvalid, "素材路径不合法。")
	}
	return path, a, nil
}

func (m *Manager) listAssets(projectID string) ([]sourceAsset, error) {
	rows, err := m.Store.DB.Query(
		`SELECT id, kind, filename, rel_path, duration_ms, asr_json
		 FROM media_assets WHERE project_id = ? ORDER BY created_at`, projectID)
	if err != nil {
		return nil, Errf(CodeDB, "读取素材失败：%v", err)
	}
	defer rows.Close()
	out := []sourceAsset{}
	for rows.Next() {
		var a sourceAsset
		var duration sql.NullInt64
		var asrRaw sql.NullString
		if err := rows.Scan(&a.ID, &a.Kind, &a.Filename, &a.RelPath, &duration, &asrRaw); err != nil {
			return nil, Errf(CodeDB, "读取素材失败：%v", err)
		}
		if duration.Valid {
			a.DurationMs = duration.Int64
		}
		if asrRaw.Valid && strings.TrimSpace(asrRaw.String) != "" {
			var holder struct {
				Cues []Cue `json:"cues"`
			}
			if json.Unmarshal([]byte(asrRaw.String), &holder) == nil {
				a.Cues = holder.Cues
			}
		}
		out = append(out, a)
	}
	return out, nil
}

func cuesFromAsset(a sourceAsset) []Cue {
	out := make([]Cue, 0, len(a.Cues))
	for i, c := range a.Cues {
		if c.EndMs <= c.StartMs {
			continue
		}
		text := strings.TrimSpace(c.Text)
		if text == "" {
			continue
		}
		out = append(out, Cue{
			ID:      fmt.Sprintf("cue-%d", i+1),
			AssetID: a.ID,
			StartMs: c.StartMs,
			EndMs:   c.EndMs,
			Text:    text,
			Enabled: true,
			Origin:  "asr",
		})
	}
	return out
}

func maxCueEnd(cues []Cue) int64 {
	var end int64
	for _, c := range cues {
		if c.EndMs > end {
			end = c.EndMs
		}
	}
	return end
}

// defaultTimeline derives an initial timeline from the project's media assets.
func (m *Manager) defaultTimeline(projectID string) (Timeline, error) {
	assets, err := m.listAssets(projectID)
	if err != nil {
		return Timeline{}, err
	}
	t := Timeline{
		ProjectID:     projectID,
		Tracks:        []Track{},
		Cues:          []Cue{},
		Removed:       []Removal{},
		Silences:      []Range{},
		CleanOptions:  DefaultCleanOptions(),
		SubtitleStyle: DefaultSubtitleStyle(),
		Render:        DefaultRenderSettings(),
	}
	var primary *sourceAsset
	for i := range assets {
		if assets[i].Kind == TrackVideo {
			primary = &assets[i]
			break
		}
	}
	if primary == nil {
		for i := range assets {
			if assets[i].Kind == TrackAudio {
				primary = &assets[i]
				break
			}
		}
	}
	if primary == nil {
		RecomputeStatsFromClips(&t)
		return t, nil
	}
	t.PrimaryAssetID = primary.ID
	t.SourceDurationMs = primary.DurationMs
	t.Cues = cuesFromAsset(*primary)
	if t.SourceDurationMs == 0 {
		t.SourceDurationMs = maxCueEnd(t.Cues)
	}
	if t.SourceDurationMs == 0 {
		if path, _, err := m.assetPath(projectID, primary.ID); err == nil {
			if info, err := ProbeMedia(context.Background(), path); err == nil {
				t.SourceDurationMs = info.DurationMs
			}
		}
	}
	// Always materialize both tracks, even when the asset duration could not
	// be probed. The UI relies on a non-nil track/clip list; zero-duration
	// media simply has no clips until the user re-imports or probes again.
	t.Tracks = []Track{
		{ID: "track-video", Kind: TrackVideo, Name: "视频轨", Clips: []Clip{}},
		{ID: "track-audio", Kind: TrackAudio, Name: "音频轨", Clips: []Clip{}},
	}
	if t.SourceDurationMs > 0 {
		t.Tracks[0].Clips = clipsFromRanges(primary.ID, []Range{{StartMs: 0, EndMs: t.SourceDurationMs}}, "clip-v")
		t.Tracks[1].Clips = clipsFromRanges(primary.ID, []Range{{StartMs: 0, EndMs: t.SourceDurationMs}}, "clip-a")
	}
	RecomputeStatsFromClips(&t)
	return t, nil
}

// GetTimeline loads the persisted timeline or derives a fresh one.
func (m *Manager) GetTimeline(projectID string) (Timeline, error) {
	if _, err := m.projectFolder(projectID); err != nil {
		return Timeline{}, err
	}
	var raw, updated string
	var revision int
	err := m.Store.DB.QueryRow(
		`SELECT timeline_json, revision, updated_at FROM edit_timelines WHERE project_id = ?`, projectID).
		Scan(&raw, &revision, &updated)
	if errors.Is(err, sql.ErrNoRows) {
		return m.defaultTimeline(projectID)
	}
	if err != nil {
		return Timeline{}, Errf(CodeDB, "读取剪辑时间线失败：%v", err)
	}
	var t Timeline
	if err := json.Unmarshal([]byte(raw), &t); err != nil {
		return Timeline{}, Errf(CodeDB, "剪辑时间线数据损坏：%v", err)
	}
	t.ProjectID = projectID
	t.Revision = revision
	t.UpdatedAt = updated
	Normalize(&t)
	if t.PrimaryAssetID == "" {
		def, err := m.defaultTimeline(projectID)
		if err != nil {
			return Timeline{}, err
		}
		def.Revision = t.Revision
		def.UpdatedAt = t.UpdatedAt
		return def, nil
	}
	return t, nil
}

// save persists t with a bumped revision.
func (m *Manager) save(t *Timeline) (Timeline, error) {
	Normalize(t)
	t.Revision++
	t.UpdatedAt = store.NowISO()
	raw, err := json.Marshal(t)
	if err != nil {
		return Timeline{}, Errf(CodeInvalid, "时间线无法序列化：%v", err)
	}
	now := t.UpdatedAt
	created := now
	var existing string
	if err := m.Store.DB.QueryRow(`SELECT created_at FROM edit_timelines WHERE project_id = ?`, t.ProjectID).Scan(&existing); err == nil && existing != "" {
		created = existing
	}
	if _, err := m.Store.DB.Exec(
		`INSERT INTO edit_timelines (project_id, timeline_json, revision, created_at, updated_at)
		 VALUES (?, ?, ?, ?, ?)
		 ON CONFLICT(project_id) DO UPDATE SET
		   timeline_json = excluded.timeline_json,
		   revision = excluded.revision,
		   updated_at = excluded.updated_at`,
		t.ProjectID, string(raw), t.Revision, created, now); err != nil {
		return Timeline{}, Errf(CodeDB, "保存剪辑时间线失败：%v", err)
	}
	return *t, nil
}

// SaveTimeline stores a caller-provided document. Clips are trusted when
// present; an empty clip list is rebuilt from cues/removals/options.
func (m *Manager) SaveTimeline(t Timeline) (Timeline, error) {
	m.opMu.Lock()
	defer m.opMu.Unlock()
	if _, err := m.projectFolder(t.ProjectID); err != nil {
		return Timeline{}, err
	}
	Normalize(&t)
	if len(videoRanges(&t)) == 0 {
		if err := Rebuild(&t); err != nil {
			return Timeline{}, err
		}
	} else {
		RecomputeStatsFromClips(&t)
	}
	return m.save(&t)
}

// UpdateTimeline applies an MCP/API document update. rebuild=true regenerates
// the cut list from cues/removals/silences/options; otherwise explicit clips
// are trusted (and rebuilt only when absent).
func (m *Manager) UpdateTimeline(t Timeline, rebuild bool) (Timeline, error) {
	m.opMu.Lock()
	defer m.opMu.Unlock()
	if _, err := m.projectFolder(t.ProjectID); err != nil {
		return Timeline{}, err
	}
	Normalize(&t)
	if rebuild || len(videoRanges(&t)) == 0 {
		if err := Rebuild(&t); err != nil {
			return Timeline{}, err
		}
	} else {
		RecomputeStatsFromClips(&t)
	}
	return m.save(&t)
}

// SetSource resets the timeline to a different primary asset (keeping style,
// render and clean preferences) and loads that asset's ASR cues.
func (m *Manager) SetSource(projectID, assetID string) (Timeline, error) {
	m.opMu.Lock()
	defer m.opMu.Unlock()
	t, err := m.GetTimeline(projectID)
	if err != nil {
		return Timeline{}, err
	}
	path, asset, err := m.assetPath(projectID, assetID)
	if err != nil {
		return Timeline{}, err
	}
	if asset.Kind != TrackVideo && asset.Kind != TrackAudio {
		return Timeline{}, Errf(CodeInvalid, "只能选择视频或音频素材作为剪辑源。")
	}
	duration := asset.DurationMs
	if duration == 0 {
		if info, err := ProbeMedia(context.Background(), path); err == nil {
			duration = info.DurationMs
		}
	}
	t.PrimaryAssetID = asset.ID
	t.SourceDurationMs = duration
	t.Cues = cuesFromAsset(asset)
	if duration == 0 {
		duration = maxCueEnd(t.Cues)
		t.SourceDurationMs = duration
	}
	t.Removed = []Removal{}
	t.Silences = []Range{}
	t.Stats = TimelineStats{}
	t.Tracks = []Track{
		{ID: "track-video", Kind: TrackVideo, Name: "视频轨"},
		{ID: "track-audio", Kind: TrackAudio, Name: "音频轨"},
	}
	if duration > 0 {
		if err := Rebuild(&t); err != nil {
			return Timeline{}, err
		}
	} else {
		RecomputeStatsFromClips(&t)
	}
	return m.save(&t)
}

// View wraps a timeline with derived cut/output data.
func View(t Timeline) TimelineView {
	return TimelineView{
		Timeline:   t,
		CutList:    CutList(&t),
		OutputCues: BuildOutputCues(t),
	}
}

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

// SetCueEnabled toggles one cue and rebuilds the cut list.
func (m *Manager) SetCueEnabled(projectID, cueID string, enabled bool) (TimelineView, error) {
	m.opMu.Lock()
	defer m.opMu.Unlock()
	t, err := m.GetTimeline(projectID)
	if err != nil {
		return TimelineView{}, err
	}
	found := false
	for i := range t.Cues {
		if t.Cues[i].ID == cueID {
			t.Cues[i].Enabled = enabled
			found = true
			break
		}
	}
	if !found {
		return TimelineView{}, Errf(CodeNotFound, "字幕片段不存在。")
	}
	if err := Rebuild(&t); err != nil {
		return TimelineView{}, err
	}
	saved, err := m.save(&t)
	if err != nil {
		return TimelineView{}, err
	}
	return View(saved), nil
}

// DeleteCue removes a cue and cuts its source interval.
func (m *Manager) DeleteCue(projectID, cueID string) (TimelineView, error) {
	m.opMu.Lock()
	defer m.opMu.Unlock()
	t, err := m.GetTimeline(projectID)
	if err != nil {
		return TimelineView{}, err
	}
	index := -1
	for i := range t.Cues {
		if t.Cues[i].ID == cueID {
			index = i
			break
		}
	}
	if index < 0 {
		return TimelineView{}, Errf(CodeNotFound, "字幕片段不存在。")
	}
	cue := t.Cues[index]
	breakCueGroup(t.Cues, cue.GroupID)
	r := ExpandRange(cue.Range(), t.CleanOptions.CutPaddingMs)
	if c, ok := ClampRange(r, t.SourceDurationMs); ok {
		t.Removed = append(t.Removed, Removal{Range: c, Reason: ReasonCue})
	}
	t.Cues = append(t.Cues[:index], t.Cues[index+1:]...)
	if err := Rebuild(&t); err != nil {
		return TimelineView{}, err
	}
	saved, err := m.save(&t)
	if err != nil {
		return TimelineView{}, err
	}
	return View(saved), nil
}

// RemoveCueText cuts a rune range out of one cue (manual text-fragment edit).
func (m *Manager) RemoveCueText(projectID, cueID string, startRune, endRune int) (TimelineView, error) {
	m.opMu.Lock()
	defer m.opMu.Unlock()
	t, err := m.GetTimeline(projectID)
	if err != nil {
		return TimelineView{}, err
	}
	index := -1
	for i := range t.Cues {
		if t.Cues[i].ID == cueID {
			index = i
			break
		}
	}
	if index < 0 {
		return TimelineView{}, Errf(CodeNotFound, "字幕片段不存在。")
	}
	breakCueGroup(t.Cues, t.Cues[index].GroupID)
	pieces, removals, err := RemoveCueText(t.Cues[index], startRune, endRune, t.CleanOptions.CutPaddingMs)
	if err != nil {
		return TimelineView{}, err
	}
	next := make([]Cue, 0, len(t.Cues)+len(pieces))
	next = append(next, t.Cues[:index]...)
	next = append(next, pieces...)
	next = append(next, t.Cues[index+1:]...)
	t.Cues = next
	t.Removed = append(t.Removed, removals...)
	if err := Rebuild(&t); err != nil {
		return TimelineView{}, err
	}
	saved, err := m.save(&t)
	if err != nil {
		return TimelineView{}, err
	}
	return View(saved), nil
}

// ExportSRT writes the retained, output-timed subtitles into the project's
// exports directory and returns the content plus project-relative path.
func (m *Manager) ExportSRT(projectID string) (string, string, error) {
	return m.ExportSRTAt(projectID, nil)
}

// ExportSRTAt binds a browser request to the snapshot the user just reviewed.
// Older RPC clients may omit the expected revision.
func (m *Manager) ExportSRTAt(projectID string, expected *int) (string, string, error) {
	t, err := m.GetTimeline(projectID)
	if err != nil {
		return "", "", err
	}
	if expected != nil && t.Revision != *expected {
		return "", "", Errf(CodeInvalid, "时间线已变化，请重新载入后再导出。")
	}
	content := FormatSRT(OutputSRTCues(BuildOutputCues(t)))
	if strings.TrimSpace(content) == "" {
		return "", "", Errf(CodeEmptyCut, "剪后没有可导出的字幕。")
	}
	dir, err := m.exportDir(projectID, true)
	if err != nil {
		return "", "", err
	}
	stem := "timeline"
	if t.PrimaryAssetID != "" {
		if _, asset, err := m.assetPath(projectID, t.PrimaryAssetID); err == nil {
			stem = sanitizeFileStem(strings.TrimSuffix(asset.Filename, filepath.Ext(asset.Filename)))
		}
	}
	// Reserve a distinct filename even if two windows export within one second.
	stem = strings.TrimLeft(stem, ".")
	if stem == "" || len(stem) > 170 {
		stem = "timeline"
	}
	pattern := fmt.Sprintf("%s-v%d-%s.cut.srt", strings.ReplaceAll(stem, "*", "-"), t.Revision, "*")
	file, err := os.CreateTemp(dir, pattern)
	if err != nil {
		return "", "", Errf(CodeIO, "无法在项目中创建新字幕文件。")
	}
	name := filepath.Base(file.Name())
	_, writeErr := file.WriteString(content)
	closeErr := file.Close()
	if writeErr != nil || closeErr != nil {
		_ = os.Remove(file.Name())
		return "", "", Errf(CodeIO, "字幕写入失败，请检查目录空间和权限。")
	}
	if err := m.rememberDelivery(t, "srt", name, OutputDuration(&t), false); err != nil {
		return "", "", err
	}
	return content, "exports/" + name, nil
}

func sanitizeFileStem(stem string) string {
	replacer := strings.NewReplacer("/", "-", "\\", "-", ":", "-", "*", "-", "?", "-", `"`, "-", "<", "-", ">", "-", "|", "-")
	stem = strings.TrimSpace(replacer.Replace(stem))
	if stem == "" {
		return "timeline"
	}
	return stem
}

// ProjectMediaURLPath validates that a project-relative path may be served for
// preview (media inputs and exports only).
func (m *Manager) ProjectMediaURLPath(projectID, relPath string) (string, string, error) {
	dir, err := m.projectDir(projectID)
	if err != nil {
		return "", "", err
	}
	cleanRel := filepath.ToSlash(filepath.Clean(filepath.FromSlash(relPath)))
	if strings.HasPrefix(cleanRel, "../") || cleanRel == ".." || strings.HasPrefix(cleanRel, "/") {
		return "", "", Errf(CodeInvalid, "路径不合法。")
	}
	if !strings.HasPrefix(cleanRel, "media/") && !strings.HasPrefix(cleanRel, "exports/") {
		return "", "", Errf(CodeInvalid, "只允许预览项目素材或导出文件。")
	}
	target := filepath.Join(dir, filepath.FromSlash(cleanRel))
	rel, err := filepath.Rel(dir, target)
	if err != nil || strings.HasPrefix(rel, "..") {
		return "", "", Errf(CodeInvalid, "路径超出项目目录。")
	}
	return target, cleanRel, nil
}

// TouchRendered records the last render timestamp and persists it.
func (m *Manager) TouchRendered(projectID string) {
	m.opMu.Lock()
	defer m.opMu.Unlock()
	t, err := m.GetTimeline(projectID)
	if err != nil {
		return
	}
	t.Stats.LastRenderedAt = store.NowISO()
	_, _ = m.save(&t)
}
