package edit

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"path/filepath"
	"strings"
	"sync"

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
