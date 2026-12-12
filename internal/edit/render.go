package edit

import (
	"bufio"
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"mediadesk-go/internal/store"
)

// RenderOptions overrides persisted render settings for one job.
type RenderOptions struct {
	Width            int    `json:"width"`
	Height           int    `json:"height"`
	FPS              int    `json:"fps"`
	CRF              int    `json:"crf"`
	Preset           string `json:"preset"`
	BurnSubtitles    *bool  `json:"burnSubtitles"`
	OutputName       string `json:"outputName"`
	ExpectedRevision *int   `json:"expectedRevision,omitempty"`
}

func (o RenderOptions) applied(base RenderSettings) RenderSettings {
	out := base
	if o.Width > 0 {
		out.Width = o.Width
	}
	if o.Height > 0 {
		out.Height = o.Height
	}
	if o.FPS > 0 {
		out.FPS = o.FPS
	}
	if o.CRF > 0 {
		out.CRF = o.CRF
	}
	if strings.TrimSpace(o.Preset) != "" {
		out.Preset = o.Preset
	}
	if o.BurnSubtitles != nil {
		out.BurnSubtitles = *o.BurnSubtitles
	}
	return out
}

func validateRenderSettings(r RenderSettings) error {
	if r.Width < 16 || r.Height < 16 || r.Width > 7680 || r.Height > 4320 {
		return Errf(CodeInvalid, "渲染分辨率不合法：%dx%d。", r.Width, r.Height)
	}
	if r.Width%2 != 0 || r.Height%2 != 0 {
		return Errf(CodeInvalid, "H.264 需要偶数分辨率：%dx%d。", r.Width, r.Height)
	}
	if r.FPS < 1 || r.FPS > 120 {
		return Errf(CodeInvalid, "帧率不合法：%d。", r.FPS)
	}
	if r.CRF < 1 || r.CRF > 51 {
		return Errf(CodeInvalid, "CRF 不合法：%d。", r.CRF)
	}
	allowed := map[string]bool{
		"ultrafast": true, "superfast": true, "veryfast": true, "faster": true,
		"fast": true, "medium": true, "slow": true, "slower": true, "veryslow": true,
	}
	if !allowed[r.Preset] {
		return Errf(CodeInvalid, "x264 预设不合法：%s。", r.Preset)
	}
	return nil
}

// RenderProgress is emitted while ffmpeg runs.
type RenderProgress struct {
	OutTimeMs        int64   `json:"outTimeMs"`
	ExpectedDuration int64   `json:"expectedDurationMs"`
	Progress         float64 `json:"progress"`
}

// RenderResult describes a finished export.
type RenderResult struct {
	ProjectID       string `json:"projectId"`
	JobID           string `json:"jobId,omitempty"`
	FileName        string `json:"fileName"`
	RelPath         string `json:"relPath"`
	AbsPath         string `json:"absPath"`
	DurationMs      int64  `json:"durationMs"`
	SizeBytes       int64  `json:"sizeBytes"`
	ElapsedMs       int64  `json:"elapsedMs"`
	ClipCount       int    `json:"clipCount"`
	OutputCueCount  int    `json:"outputCueCount"`
	BurnedSubtitles bool   `json:"burnedSubtitles"`
}

// RenderJob is the pollable background render state.
type RenderJob struct {
	ID               string  `json:"id"`
	ProjectID        string  `json:"projectId"`
	Status           string  `json:"status"` // queued|running|succeeded|failed|cancelled
	Progress         float64 `json:"progress"`
	OutTimeMs        int64   `json:"outTimeMs"`
	ExpectedDuration int64   `json:"expectedDurationMs"`
	FileName         string  `json:"fileName,omitempty"`
	RelPath          string  `json:"relPath,omitempty"`
	AbsPath          string  `json:"absPath,omitempty"`
	SizeBytes        int64   `json:"sizeBytes,omitempty"`
	DurationMs       int64   `json:"durationMs,omitempty"`
	ClipCount        int     `json:"clipCount,omitempty"`
	OutputCueCount   int     `json:"outputCueCount,omitempty"`
	BurnedSubtitles  bool    `json:"burnedSubtitles"`
	Error            string  `json:"error,omitempty"`
	CreatedAt        string  `json:"createdAt"`
	StartedAt        string  `json:"startedAt,omitempty"`
	FinishedAt       string  `json:"finishedAt,omitempty"`
}

type renderJobState struct {
	job    RenderJob
	cancel context.CancelFunc
}

type tailBuffer struct {
	buf []byte
	max int
}

func (t *tailBuffer) Write(p []byte) (int, error) {
	t.buf = append(t.buf, p...)
	if len(t.buf) > t.max {
		t.buf = append([]byte(nil), t.buf[len(t.buf)-t.max:]...)
	}
	return len(p), nil
}

func (t *tailBuffer) String() string { return string(t.buf) }

// RenderTimeline synchronously renders the timeline's kept clips to MP4.
func (m *Manager) RenderTimeline(ctx context.Context, projectID string, opts RenderOptions, progress func(RenderProgress)) (RenderResult, error) {
	t, err := m.GetTimeline(projectID)
	if err != nil {
		return RenderResult{}, err
	}
	return m.renderTimeline(ctx, t, opts, "", progress)
}

func (m *Manager) renderTimeline(ctx context.Context, t Timeline, opts RenderOptions, jobID string, progress func(RenderProgress)) (RenderResult, error) {
	if ctx.Err() != nil {
		return RenderResult{}, Errf(CodeCancelled, "渲染已取消。")
	}
	ffmpeg := FindFFmpeg()
	if ffmpeg == "" {
		return RenderResult{}, ffmpegMissingError()
	}
	Normalize(&t)
	videoTrack := primaryTrack(&t, TrackVideo)
	if videoTrack == nil || len(videoTrack.Clips) == 0 {
		return RenderResult{}, Errf(CodeInvalid, "当前时间线没有视频片段，Phase 1 只支持视频导出。")
	}
	settings := opts.applied(t.Render)
	if err := validateRenderSettings(settings); err != nil {
		return RenderResult{}, err
	}
	clips := append([]Clip(nil), videoTrack.Clips...)
	sort.SliceStable(clips, func(i, j int) bool { return clips[i].Order < clips[j].Order })

	exportsDir, err := m.exportDir(t.ProjectID, true)
	if err != nil {
		return RenderResult{}, err
	}

	type inputAsset struct {
		path      string
		inputIdx  int
		hasAudio  bool
		duration  int64
		hasVideo  bool
		clipCount int
	}
	assets := map[string]*inputAsset{}
	inputOrder := []string{}
	probeCtx, probeCancel := context.WithTimeout(ctx, 30*time.Second)
	defer probeCancel()
	for _, clip := range clips {
		if _, ok := assets[clip.AssetID]; ok {
			assets[clip.AssetID].clipCount++
			continue
		}
		path, _, err := m.assetPath(t.ProjectID, clip.AssetID)
		if err != nil {
			return RenderResult{}, err
		}
		info, err := ProbeMedia(probeCtx, path)
		if err != nil {
			if ctx.Err() != nil {
				return RenderResult{}, Errf(CodeCancelled, "渲染已取消。")
			}
			return RenderResult{}, Errf(CodeRenderFailed, "读取素材 %s 失败：%v", filepath.Base(path), err)
		}
		if !info.HasVideo {
			return RenderResult{}, Errf(CodeRenderFailed, "素材 %s 没有视频轨道，Phase 1 需要视频素材。", filepath.Base(path))
		}
		assets[clip.AssetID] = &inputAsset{
			path: path, inputIdx: len(inputOrder), hasAudio: info.HasAudio,
			duration: info.DurationMs, hasVideo: info.HasVideo, clipCount: 1,
		}
		inputOrder = append(inputOrder, clip.AssetID)
	}

	totalMs := int64(0)
	type plannedClip struct {
		clip      Clip
		asset     *inputAsset
		startMs   int64
		endMs     int64
		segmentMs int64
	}
	planned := make([]plannedClip, 0, len(clips))
	for _, clip := range clips {
		asset := assets[clip.AssetID]
		start, end := clip.InMs, clip.OutMs
		if start < 0 {
			start = 0
		}
		if asset.duration > 0 && end > asset.duration {
			end = asset.duration
		}
		if end <= start {
			return RenderResult{}, Errf(CodeInvalid, "片段 %s 的入点/出点不合法。", clip.ID)
		}
		planned = append(planned, plannedClip{clip: clip, asset: asset, startMs: start, endMs: end, segmentMs: end - start})
		totalMs += end - start
	}
	if totalMs <= 0 {
		return RenderResult{}, Errf(CodeEmptyCut, "没有可渲染的有效片段。")
	}

	outputCues := BuildOutputCues(t)
	burn := settings.BurnSubtitles && len(outputCues) > 0
	tmpDir, err := os.MkdirTemp("", "mediadesk-render-*")
	if err != nil {
		return RenderResult{}, Errf(CodeIO, "创建渲染临时目录失败：%v", err)
	}
	defer os.RemoveAll(tmpDir)
	if burn {
		ass := FormatASS(outputCues, t.SubtitleStyle, settings.Width, settings.Height)
		if err := os.WriteFile(filepath.Join(tmpDir, "subs.ass"), []byte(ass), 0o644); err != nil {
			return RenderResult{}, Errf(CodeIO, "写入 ASS 字幕失败：%v", err)
		}
	}

	// Build the filter graph. Every segment is normalized (scale/pad/SAR/fps,
	// resample/stereo) before concat, otherwise ffmpeg rejects mismatched inputs.
	var graph strings.Builder
	for i, p := range planned {
		sec := func(ms int64) string { return strconv.FormatFloat(float64(ms)/1000, 'f', 3, 64) }
		fmt.Fprintf(&graph,
			"[%d:v]trim=start=%s:end=%s,setpts=PTS-STARTPTS,scale=%d:%d:force_original_aspect_ratio=decrease,pad=%d:%d:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=%d,format=yuv420p[v%d]",
			p.asset.inputIdx, sec(p.startMs), sec(p.endMs), settings.Width, settings.Height,
			settings.Width, settings.Height, settings.FPS, i)
		graph.WriteString(";")
		if p.asset.hasAudio {
			fmt.Fprintf(&graph,
				"[%d:a]atrim=start=%s:end=%s,asetpts=PTS-STARTPTS,aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo[a%d]",
				p.asset.inputIdx, sec(p.startMs), sec(p.endMs), i)
		} else {
			fmt.Fprintf(&graph,
				"anullsrc=channel_layout=stereo:sample_rate=48000,atrim=duration=%s,asetpts=PTS-STARTPTS,aformat=sample_fmts=fltp:channel_layouts=stereo[a%d]",
				sec(p.segmentMs), i)
		}
		graph.WriteString(";")
	}
	for i := range planned {
		fmt.Fprintf(&graph, "[v%d][a%d]", i, i)
	}
	fmt.Fprintf(&graph, "concat=n=%d:v=1:a=1[vcat][acat]", len(planned))
	videoOut := "[vcat]"
	if burn {
		graph.WriteString(";[vcat]ass=subs.ass[vout]")
		videoOut = "[vout]"
	}

	outputName := opts.OutputName
	if outputName == "" {
		outputName = "chatcut"
	}
	outputName = sanitizeFileStem(outputName)
	fileName, err := uniqueOutputFileName(exportsDir, fmt.Sprintf("%s-%s.mp4", outputName, time.Now().Format("20060102-150405")))
	if err != nil {
		return RenderResult{}, err
	}
	absOut := filepath.Join(exportsDir, fileName)
	partName := ".part-" + newJobID() + ".mp4"
	partOut := filepath.Join(exportsDir, partName)

	args := []string{"-hide_banner", "-nostats", "-y"}
	for _, id := range inputOrder {
		args = append(args, "-i", assets[id].path)
	}
	args = append(args, "-filter_complex", graph.String(),
		"-map", videoOut, "-map", "[acat]",
		"-c:v", "libx264", "-preset", settings.Preset, "-crf", strconv.Itoa(settings.CRF),
		"-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "192k",
		"-movflags", "+faststart", "-progress", "pipe:1",
		partOut)

	cmd := exec.CommandContext(ctx, ffmpeg, args...)
	cmd.Dir = tmpDir // keeps the ass filter path boring (no C:\ or spaces)
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return RenderResult{}, Errf(CodeRenderFailed, "启动 FFmpeg 失败：%v", err)
	}
	stderr := &tailBuffer{max: 12 << 10}
	cmd.Stderr = stderr
	started := time.Now()
	if err := cmd.Start(); err != nil {
		return RenderResult{}, Errf(CodeRenderFailed, "启动 FFmpeg 失败：%v", err)
	}
	var progressMu sync.Mutex
	lastReport := time.Time{}
	done := make(chan struct{})
	go func() {
		defer close(done)
		scanner := bufio.NewScanner(stdout)
		for scanner.Scan() {
			line := scanner.Text()
			ms, ok := parseProgressLine(line)
			if !ok {
				continue
			}
			p := RenderProgress{OutTimeMs: ms, ExpectedDuration: totalMs}
			if totalMs > 0 {
				p.Progress = mathMin(1, float64(ms)/float64(totalMs))
			}
			progressMu.Lock()
			shouldReport := progress != nil && (time.Since(lastReport) > 150*time.Millisecond || p.Progress >= 1)
			if shouldReport {
				lastReport = time.Now()
			}
			progressMu.Unlock()
			if shouldReport {
				progress(p)
			}
		}
	}()
	waitErr := cmd.Wait()
	<-done
	if ctx.Err() != nil {
		_ = os.Remove(partOut)
		return RenderResult{}, Errf(CodeCancelled, "渲染已取消。")
	}
	if waitErr != nil {
		_ = os.Remove(partOut)
		return RenderResult{}, Errf(CodeRenderFailed, "FFmpeg 渲染失败：%s", tailText(stderr.String(), 900))
	}
	if err := os.Rename(partOut, absOut); err != nil {
		_ = os.Remove(partOut)
		return RenderResult{}, Errf(CodeIO, "输出文件落盘失败：%v", err)
	}
	if progress != nil {
		progress(RenderProgress{OutTimeMs: totalMs, ExpectedDuration: totalMs, Progress: 1})
	}
	stat, err := os.Stat(absOut)
	if err != nil {
		return RenderResult{}, Errf(CodeIO, "输出文件不存在：%v", err)
	}
	outDuration := totalMs
	if info, err := ProbeMedia(ctx, absOut); err == nil && info.DurationMs > 0 {
		outDuration = info.DurationMs
	}
	t.Render = settings
	if err := m.rememberDelivery(t, "mp4", fileName, outDuration, burn); err != nil {
		return RenderResult{}, err
	}
	m.TouchRendered(t.ProjectID)
	return RenderResult{
		ProjectID:       t.ProjectID,
		JobID:           jobID,
		FileName:        fileName,
		RelPath:         "exports/" + fileName,
		AbsPath:         absOut,
		DurationMs:      outDuration,
		SizeBytes:       stat.Size(),
		ElapsedMs:       time.Since(started).Milliseconds(),
		ClipCount:       len(planned),
		OutputCueCount:  len(outputCues),
		BurnedSubtitles: burn,
	}, nil
}

func parseProgressLine(line string) (int64, bool) {
	line = strings.TrimSpace(line)
	switch {
	case strings.HasPrefix(line, "out_time_us="):
		v, err := strconv.ParseInt(strings.TrimPrefix(line, "out_time_us="), 10, 64)
		if err == nil && v >= 0 {
			return v / 1000, true
		}
	case strings.HasPrefix(line, "out_time_ms="):
		// Despite the name, ffmpeg reports microseconds here.
		v, err := strconv.ParseInt(strings.TrimPrefix(line, "out_time_ms="), 10, 64)
		if err == nil && v >= 0 {
			return v / 1000, true
		}
	case strings.HasPrefix(line, "out_time="):
		v := strings.TrimPrefix(line, "out_time=")
		parts := strings.Split(v, ":")
		if len(parts) == 3 {
			h, e1 := strconv.ParseFloat(parts[0], 64)
			m, e2 := strconv.ParseFloat(parts[1], 64)
			s, e3 := strconv.ParseFloat(parts[2], 64)
			if e1 == nil && e2 == nil && e3 == nil {
				return int64((h*3600 + m*60 + s) * 1000), true
			}
		}
	}
	return 0, false
}

func mathMin(a, b float64) float64 {
	if a < b {
		return a
	}
	return b
}

func uniqueOutputFileName(dir, name string) (string, error) {
	ext := filepath.Ext(name)
	stem := strings.TrimSuffix(name, ext)
	candidate := name
	for i := 2; ; i++ {
		if _, err := os.Lstat(filepath.Join(dir, candidate)); os.IsNotExist(err) {
			return candidate, nil
		} else if err != nil || i > 1000 {
			return "", Errf(CodeIO, "无法创建新成片，请缩短文件名或检查输出目录。")
		}
		candidate = fmt.Sprintf("%s-%d%s", stem, i, ext)
	}
}

// ---------- background jobs ----------

func newJobID() string {
	b := make([]byte, 8)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}

// StartRender queues a background render and returns its job snapshot.
func (m *Manager) StartRender(projectID string, opts RenderOptions) (RenderJob, error) {
	// Validate early (timeline, ffmpeg, settings) so obvious failures are
	// returned synchronously instead of only surfacing in the job.
	t, err := m.GetTimeline(projectID)
	if err != nil {
		return RenderJob{}, err
	}
	if opts.ExpectedRevision != nil && t.Revision != *opts.ExpectedRevision {
		return RenderJob{}, Errf(CodeInvalid, "时间线已变化，请重新载入后再渲染。")
	}
	if len(strings.TrimSpace(opts.OutputName)) > 180 {
		return RenderJob{}, Errf(CodeInvalid, "成片文件名太长，请缩短后重试。")
	}
	if FindFFmpeg() == "" {
		return RenderJob{}, ffmpegMissingError()
	}
	if tr := primaryTrack(&t, TrackVideo); tr == nil || len(tr.Clips) == 0 {
		return RenderJob{}, Errf(CodeInvalid, "当前时间线没有视频片段。")
	}
	settings := opts.applied(t.Render)
	if err := validateRenderSettings(settings); err != nil {
		return RenderJob{}, err
	}
	jobID := newJobID()
	now := store.NowISO()
	ctx, cancel := context.WithCancel(context.Background())
	state := &renderJobState{
		job: RenderJob{
			ID: jobID, ProjectID: projectID, Status: "queued",
			ExpectedDuration: OutputDuration(&t), CreatedAt: now,
		},
		cancel: cancel,
	}
	m.mu.Lock()
	for _, existing := range m.jobs {
		j := existing.job
		if j.ProjectID == projectID && (j.Status == "queued" || j.Status == "running" || j.Status == "cancelling") {
			m.mu.Unlock()
			cancel()
			return RenderJob{}, Errf(CodeInvalid, "本项目正在渲染或取消中，请等待结束后重试。")
		}
	}
	m.jobs[jobID] = state
	m.seq++
	if len(m.jobs) > 40 {
		m.pruneJobsLocked()
	}
	snapshot := state.job
	m.mu.Unlock()
	m.emit(snapshot)

	go func() {
		m.updateJob(jobID, func(j *RenderJob) {
			if j.Status == "cancelling" {
				return
			}
			j.Status = "running"
			j.StartedAt = store.NowISO()
		})
		result, err := m.renderTimeline(ctx, t, opts, jobID, func(p RenderProgress) {
			m.updateJob(jobID, func(j *RenderJob) {
				j.Progress = p.Progress
				j.OutTimeMs = p.OutTimeMs
				j.ExpectedDuration = p.ExpectedDuration
			})
		})
		cancel()
		m.updateJob(jobID, func(j *RenderJob) {
			j.FinishedAt = store.NowISO()
			if err != nil {
				var editErr *Error
				if errors.As(err, &editErr) && editErr.Code == CodeCancelled {
					j.Status = "cancelled"
					j.Error = "渲染已取消。"
				} else {
					j.Status = "failed"
					j.Error = err.Error()
				}
				return
			}
			j.Status = "succeeded"
			j.Progress = 1
			j.FileName = result.FileName
			j.RelPath = result.RelPath
			j.AbsPath = result.AbsPath
			j.SizeBytes = result.SizeBytes
			j.DurationMs = result.DurationMs
			j.ClipCount = result.ClipCount
			j.OutputCueCount = result.OutputCueCount
			j.BurnedSubtitles = result.BurnedSubtitles
		})
	}()
	return snapshot, nil
}

func (m *Manager) emit(job RenderJob) {
	if m.Progress != nil {
		m.Progress(job)
	}
}

func (m *Manager) updateJob(id string, mutate func(*RenderJob)) {
	m.mu.Lock()
	state, ok := m.jobs[id]
	if !ok {
		m.mu.Unlock()
		return
	}
	mutate(&state.job)
	snapshot := state.job
	m.mu.Unlock()
	m.emit(snapshot)
}

func (m *Manager) pruneJobsLocked() {
	type entry struct {
		id string
		at string
	}
	finished := []entry{}
	for id, st := range m.jobs {
		if st.job.Status == "succeeded" || st.job.Status == "failed" || st.job.Status == "cancelled" {
			finished = append(finished, entry{id: id, at: st.job.CreatedAt})
		}
	}
	sort.Slice(finished, func(i, j int) bool { return finished[i].at < finished[j].at })
	for len(m.jobs) > 30 && len(finished) > 0 {
		delete(m.jobs, finished[0].id)
		finished = finished[1:]
	}
}

// RenderJob returns a snapshot for polling.
func (m *Manager) RenderJob(id string) (RenderJob, bool) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if st, ok := m.jobs[id]; ok {
		return st.job, true
	}
	return RenderJob{}, false
}

// JobForProject returns the newest job for a project (for reconnect polling).
func (m *Manager) JobForProject(projectID string) (RenderJob, bool) {
	m.mu.Lock()
	defer m.mu.Unlock()
	var best *RenderJob
	for _, st := range m.jobs {
		if st.job.ProjectID != projectID {
			continue
		}
		if best == nil || st.job.CreatedAt > best.CreatedAt {
			copy := st.job
			best = &copy
		}
	}
	if best == nil {
		return RenderJob{}, false
	}
	return *best, true
}

// CancelRender cancels a running job. It reports whether the job exists.
// Terminal jobs are left untouched: setting them back to "cancelling" would
// make the status poll stick forever after a completed/failed render.
func (m *Manager) CancelRender(id string) bool {
	m.mu.Lock()
	state, ok := m.jobs[id]
	var cancel context.CancelFunc
	var snapshot RenderJob
	active := false
	if ok {
		switch state.job.Status {
		case "queued", "running":
			active = true
			cancel = state.cancel
			state.job.Status = "cancelling"
			snapshot = state.job
		}
	}
	m.mu.Unlock()
	if active && cancel != nil {
		cancel()
		m.emit(snapshot)
	}
	return ok
}

// Close cancels all background jobs.
func (m *Manager) Close() {
	m.mu.Lock()
	cancels := make([]context.CancelFunc, 0, len(m.jobs))
	for _, st := range m.jobs {
		if st.cancel != nil {
			cancels = append(cancels, st.cancel)
		}
	}
	m.mu.Unlock()
	for _, cancel := range cancels {
		cancel()
	}
}
