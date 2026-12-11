package edit

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"mediadesk-go/internal/store"
)

func newEditTestManager(t *testing.T) (*Manager, string, string) {
	t.Helper()
	workspace := t.TempDir()
	st, err := store.Open(workspace)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st.Close() })
	projectID := "p-edit-test"
	now := store.NowISO()
	if _, err := st.DB.Exec(
		`INSERT INTO projects (id, account_id, title, stage, goal, folder_rel_path, source_ref_id, source_angle_id, tags_json, script_updated_at, platform, origin_mode, copy_step, created_at, updated_at)
		 VALUES (?, NULL, '剪辑测试', 'editing', '', 'folder-edit', NULL, NULL, '[]', NULL, 'douyin', 'manual', 'input', ?, ?)`,
		projectID, now, now); err != nil {
		t.Fatal(err)
	}
	dir := filepath.Join(workspace, "projects", "folder-edit")
	if err := os.MkdirAll(filepath.Join(dir, "media"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "media", "clip.mp4"), []byte("fake"), 0o644); err != nil {
		t.Fatal(err)
	}
	asr, _ := json.Marshal(map[string]any{"cues": []map[string]any{
		{"startMs": 0, "endMs": 3000, "text": "嗯 我觉得很好"},
		{"startMs": 3000, "endMs": 6000, "text": "第二句内容"},
		{"startMs": 6000, "endMs": 10000, "text": "第三句"},
	}})
	assetID := "asset-1"
	if _, err := st.DB.Exec(
		`INSERT INTO media_assets (id, project_id, kind, filename, rel_path, duration_ms, width, height, asr_json, meta_json, created_at)
		 VALUES (?, ?, 'video', 'clip.mp4', 'media/clip.mp4', 10000, 1920, 1080, ?, '{}', ?)`,
		assetID, projectID, string(asr), now); err != nil {
		t.Fatal(err)
	}
	return NewManager(st), projectID, workspace
}

func TestManagerTimelineLifecycle(t *testing.T) {
	mgr, projectID, workspace := newEditTestManager(t)

	tl, err := mgr.GetTimeline(projectID)
	if err != nil {
		t.Fatal(err)
	}
	if tl.PrimaryAssetID != "asset-1" || tl.SourceDurationMs != 10000 || len(tl.Cues) != 3 {
		t.Fatalf("default timeline=%+v", tl)
	}
	if len(tl.Tracks) != 2 || len(tl.Tracks[0].Clips) != 1 {
		t.Fatalf("tracks=%+v", tl.Tracks)
	}
	if tl.Stats.OutputDurationMs != 10000 {
		t.Fatalf("stats=%+v", tl.Stats)
	}

	// Auto clean fillers only (no ffmpeg dependency).
	noSilence := false
	view, err := mgr.AutoClean(projectID, CleanRequest{RemoveSilence: &noSilence})
	if err != nil {
		t.Fatal(err)
	}
	if view.Timeline.Stats.FillerCount == 0 {
		t.Fatalf("expected filler removals: %+v", view.Timeline.Stats)
	}
	if view.Timeline.Stats.OutputDurationMs >= 10000 {
		t.Fatalf("output should shrink: %+v", view.Timeline.Stats)
	}
	if strings.Contains(view.Timeline.Cues[0].Text, "嗯") {
		t.Fatalf("filler not removed: %q", view.Timeline.Cues[0].Text)
	}

	// Persisted reload.
	reloaded, err := mgr.GetTimeline(projectID)
	if err != nil {
		t.Fatal(err)
	}
	if reloaded.Revision != view.Timeline.Revision {
		t.Fatalf("revision=%d want %d", reloaded.Revision, view.Timeline.Revision)
	}

	// Toggle a cue off -> its interval is cut.
	firstID := reloaded.Cues[0].ID
	toggled, err := mgr.SetCueEnabled(projectID, firstID, false)
	if err != nil {
		t.Fatal(err)
	}
	if toggled.Timeline.Stats.OutputDurationMs >= reloaded.Stats.OutputDurationMs {
		t.Fatalf("disable cue did not shrink output: %+v", toggled.Timeline.Stats)
	}

	// Explicit style update keeps clips.
	updated := toggled.Timeline
	updated.SubtitleStyle.Preset = "yellow"
	updated.SubtitleStyle.PrimaryColor = "#FFE45C"
	updated.SubtitleStyle.FontSize = 72
	saved, err := mgr.UpdateTimeline(updated, false)
	if err != nil {
		t.Fatal(err)
	}
	if saved.SubtitleStyle.Preset != "yellow" || saved.Stats.OutputDurationMs != toggled.Timeline.Stats.OutputDurationMs {
		t.Fatalf("style update=%+v", saved)
	}

	// Manual text-fragment removal from the second cue.
	cue := saved.Cues[1]
	runes := []rune(cue.Text)
	if len(runes) < 3 {
		t.Fatalf("cue too short: %q", cue.Text)
	}
	removedText, err := mgr.RemoveCueText(projectID, cue.ID, 0, 2)
	if err != nil {
		t.Fatal(err)
	}
	if removedText.Timeline.Stats.OutputDurationMs >= saved.Stats.OutputDurationMs {
		t.Fatalf("text removal did not shrink output: %+v", removedText.Timeline.Stats)
	}

	// SRT export writes into exports/ and reflects retained cues.
	content, rel, err := mgr.ExportSRT(projectID)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(content, "-->") || !strings.HasPrefix(rel, "exports/") {
		t.Fatalf("srt content/rel=%q %q", content, rel)
	}
	if _, err := os.Stat(filepath.Join(workspace, "projects", "folder-edit", filepath.FromSlash(rel))); err != nil {
		t.Fatalf("srt not written: %v", err)
	}

	// Delete a cue and persist again.
	deleted, err := mgr.DeleteCue(projectID, removedText.Timeline.Cues[0].ID)
	if err != nil {
		t.Fatal(err)
	}
	if len(deleted.Timeline.Cues) != len(removedText.Timeline.Cues)-1 {
		t.Fatalf("delete cue failed: %+v", deleted.Timeline.Cues)
	}
}

func TestManagerSetSourceAndMediaPath(t *testing.T) {
	mgr, projectID, workspace := newEditTestManager(t)
	tl, err := mgr.GetTimeline(projectID)
	if err != nil {
		t.Fatal(err)
	}
	src, err := mgr.SetSource(projectID, tl.PrimaryAssetID)
	if err != nil {
		t.Fatal(err)
	}
	if len(src.Cues) != 3 || src.Revision == 0 {
		t.Fatalf("set source=%+v", src)
	}
	target, rel, err := mgr.ProjectMediaURLPath(projectID, "media/clip.mp4")
	if err != nil || rel != "media/clip.mp4" {
		t.Fatalf("media path=%q %q err=%v", target, rel, err)
	}
	if _, err := os.Stat(target); err != nil {
		t.Fatalf("target missing: %v", err)
	}
	if _, _, err := mgr.ProjectMediaURLPath(projectID, "../secret.txt"); err == nil {
		t.Fatal("traversal must be rejected")
	}
	if _, _, err := mgr.ProjectMediaURLPath(projectID, "script.md"); err == nil {
		t.Fatal("non-media files must be rejected")
	}
	_ = workspace
}

func TestManagerEmptyProjectTimeline(t *testing.T) {
	workspace := t.TempDir()
	st, err := store.Open(workspace)
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	now := store.NowISO()
	if _, err := st.DB.Exec(
		`INSERT INTO projects (id, account_id, title, stage, goal, folder_rel_path, source_ref_id, source_angle_id, tags_json, script_updated_at, platform, origin_mode, copy_step, created_at, updated_at)
		 VALUES ('p-empty', NULL, '空项目', 'idea', '', 'folder-empty', NULL, NULL, '[]', NULL, 'douyin', 'manual', 'input', ?, ?)`,
		now, now); err != nil {
		t.Fatal(err)
	}
	mgr := NewManager(st)
	tl, err := mgr.GetTimeline("p-empty")
	if err != nil {
		t.Fatal(err)
	}
	if len(tl.Tracks) != 0 || tl.PrimaryAssetID != "" {
		t.Fatalf("empty timeline=%+v", tl)
	}
	if _, err := mgr.AutoClean("p-empty", CleanRequest{}); err == nil {
		t.Fatal("auto clean without media must fail clearly")
	}
}

func TestAutoCleanRecomputesFillerRemovals(t *testing.T) {
	mgr, projectID, _ := newEditTestManager(t)
	noSilence := false
	yes := true
	cues := []Cue{{ID: "c1", StartMs: 0, EndMs: 3000, Text: "嗯 我觉得很好就是", Enabled: true}}
	words1 := []string{"嗯"}
	view, err := mgr.AutoClean(projectID, CleanRequest{
		RemoveSilence: &noSilence, RemoveFillers: &yes, FillerWords: &words1, Cues: &cues,
	})
	if err != nil {
		t.Fatal(err)
	}
	if got := view.Timeline.Cues[0].Text; got != "我觉得很好就是" {
		t.Fatalf("first clean text=%q", got)
	}
	if view.Timeline.Stats.FillerCount != 1 {
		t.Fatalf("first filler count=%+v", view.Timeline.Stats)
	}

	words2 := []string{"嗯", "就是"}
	view2, err := mgr.AutoClean(projectID, CleanRequest{
		RemoveSilence: &noSilence, RemoveFillers: &yes, FillerWords: &words2,
	})
	if err != nil {
		t.Fatal(err)
	}
	if got := view2.Timeline.Cues[0].Text; got != "我觉得很好" {
		t.Fatalf("second clean text=%q", got)
	}
	if view2.Timeline.Stats.FillerCount != 2 {
		t.Fatalf("second filler count=%+v", view2.Timeline.Stats)
	}

	// Same settings twice must stay idempotent (old ranges recomputed, not lost).
	view3, err := mgr.AutoClean(projectID, CleanRequest{
		RemoveSilence: &noSilence, RemoveFillers: &yes, FillerWords: &words2,
	})
	if err != nil {
		t.Fatal(err)
	}
	if got := view3.Timeline.Cues[0].Text; got != "我觉得很好" {
		t.Fatalf("idempotent text=%q", got)
	}
	if view3.Timeline.Stats.OutputDurationMs != view2.Timeline.Stats.OutputDurationMs ||
		view3.Timeline.Stats.FillerCount != 2 {
		t.Fatalf("idempotent stats changed: %+v -> %+v", view2.Timeline.Stats, view3.Timeline.Stats)
	}

	// Clearing the word list restores the original text and removes the cuts.
	empty := []string{}
	view4, err := mgr.AutoClean(projectID, CleanRequest{
		RemoveSilence: &noSilence, RemoveFillers: &yes, FillerWords: &empty,
	})
	if err != nil {
		t.Fatal(err)
	}
	if got := view4.Timeline.Cues[0].Text; got != "嗯 我觉得很好就是" {
		t.Fatalf("empty word list text=%q", got)
	}
	if view4.Timeline.Stats.FillerCount != 0 {
		t.Fatalf("empty word list still has fillers: %+v", view4.Timeline.Stats)
	}
	if view4.Timeline.Stats.OutputDurationMs != 10000 {
		t.Fatalf("empty word list output=%d", view4.Timeline.Stats.OutputDurationMs)
	}
	if len(view4.Timeline.CleanOptions.FillerWords) != 0 {
		t.Fatalf("empty word list not persisted: %v", view4.Timeline.CleanOptions.FillerWords)
	}

	// A manual text edit invalidates old filler ranges instead of keeping them.
	if _, err := mgr.AutoClean(projectID, CleanRequest{
		RemoveSilence: &noSilence, RemoveFillers: &yes, FillerWords: &words2,
	}); err != nil {
		t.Fatal(err)
	}
	tl, err := mgr.GetTimeline(projectID)
	if err != nil {
		t.Fatal(err)
	}
	tl.Cues[0].Text = "手动改"
	if _, err := mgr.SaveTimeline(tl); err != nil {
		t.Fatal(err)
	}
	view5, err := mgr.AutoClean(projectID, CleanRequest{
		RemoveSilence: &noSilence, RemoveFillers: &yes, FillerWords: &words2,
	})
	if err != nil {
		t.Fatal(err)
	}
	if view5.Timeline.Stats.FillerCount != 0 || view5.Timeline.Stats.OutputDurationMs != 10000 {
		t.Fatalf("manual edit kept stale filler cuts: %+v", view5.Timeline.Stats)
	}
}

func TestSetSourceWithoutDurationKeepsTracks(t *testing.T) {
	mgr, projectID, _ := newEditTestManager(t)
	now := store.NowISO()
	if _, err := mgr.Store.DB.Exec(
		`INSERT INTO media_assets (id, project_id, kind, filename, rel_path, duration_ms, width, height, asr_json, meta_json, created_at)
		 VALUES ('asset-nodur', ?, 'video', 'missing.mp4', 'media/missing.mp4', NULL, NULL, NULL, NULL, '{}', ?)`,
		projectID, now); err != nil {
		t.Fatal(err)
	}
	tl, err := mgr.SetSource(projectID, "asset-nodur")
	if err != nil {
		t.Fatal(err)
	}
	if tl.PrimaryAssetID != "asset-nodur" {
		t.Fatalf("primary=%q", tl.PrimaryAssetID)
	}
	if len(tl.Tracks) != 2 {
		t.Fatalf("tracks=%+v", tl.Tracks)
	}
	view := View(tl)
	if view.CutList == nil || len(view.CutList) != 0 {
		t.Fatalf("cutList=%v (nil=%v)", view.CutList, view.CutList == nil)
	}
}

func TestDefaultTimelineWithoutProbedDurationKeepsTracks(t *testing.T) {
	workspace := t.TempDir()
	st, err := store.Open(workspace)
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	now := store.NowISO()
	if _, err := st.DB.Exec(
		`INSERT INTO projects (id, account_id, title, stage, goal, folder_rel_path, source_ref_id, source_angle_id, tags_json, script_updated_at, platform, origin_mode, copy_step, created_at, updated_at)
		 VALUES ('p-nodur', NULL, '无时长项目', 'idea', '', 'folder-nodur', NULL, NULL, '[]', NULL, 'douyin', 'manual', 'input', ?, ?)`,
		now, now); err != nil {
		t.Fatal(err)
	}
	if _, err := st.DB.Exec(
		`INSERT INTO media_assets (id, project_id, kind, filename, rel_path, duration_ms, width, height, asr_json, meta_json, created_at)
		 VALUES ('asset-nodur', 'p-nodur', 'video', 'missing.mp4', 'media/missing.mp4', NULL, NULL, NULL, NULL, '{}', ?)`,
		now); err != nil {
		t.Fatal(err)
	}
	tl, err := NewManager(st).GetTimeline("p-nodur")
	if err != nil {
		t.Fatal(err)
	}
	if tl.PrimaryAssetID != "asset-nodur" || len(tl.Tracks) != 2 {
		t.Fatalf("timeline=%+v", tl)
	}
	for _, track := range tl.Tracks {
		if track.Clips == nil {
			t.Fatalf("track %s clips is nil", track.Kind)
		}
	}
	view := View(tl)
	if view.CutList == nil || len(view.CutList) != 0 {
		t.Fatalf("cutList=%v (nil=%v)", view.CutList, view.CutList == nil)
	}
}

func TestAutoCleanAfterDeletingCleanedPieceDoesNotRecreateText(t *testing.T) {
	mgr, projectID, _ := newEditTestManager(t)
	noSilence := false
	yes := true
	cues := []Cue{{ID: "c1", StartMs: 0, EndMs: 3000, Text: "今天 嗯 很好", Enabled: true}}
	words := []string{"嗯"}
	view, err := mgr.AutoClean(projectID, CleanRequest{
		RemoveSilence: &noSilence, RemoveFillers: &yes, FillerWords: &words, Cues: &cues,
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(view.Timeline.Cues) != 2 {
		t.Fatalf("expected split pieces, got %+v", view.Timeline.Cues)
	}
	var deletedID string
	for _, cue := range view.Timeline.Cues {
		if cue.Text == "很好" {
			deletedID = cue.ID
		}
	}
	if deletedID == "" {
		t.Fatalf("missing tail piece: %+v", view.Timeline.Cues)
	}
	afterDelete, err := mgr.DeleteCue(projectID, deletedID)
	if err != nil {
		t.Fatal(err)
	}
	if len(afterDelete.Timeline.Cues) != 1 || afterDelete.Timeline.Cues[0].Text != "今天" {
		t.Fatalf("delete failed: %+v", afterDelete.Timeline.Cues)
	}
	afterClean, err := mgr.AutoClean(projectID, CleanRequest{
		RemoveSilence: &noSilence, RemoveFillers: &yes, FillerWords: &words,
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(afterClean.Timeline.Cues) != 1 || afterClean.Timeline.Cues[0].Text != "今天" {
		t.Fatalf("deleted text recreated: %+v", afterClean.Timeline.Cues)
	}
	if afterClean.Timeline.Stats.OutputDurationMs >= 10000 {
		t.Fatalf("deleted piece was not cut: %+v", afterClean.Timeline.Stats)
	}
}
