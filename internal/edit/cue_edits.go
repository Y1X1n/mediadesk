package edit

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
)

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
