package workspace

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestEnsureLayoutAssetNamingExportAndTrashMoves(t *testing.T) {
	root := t.TempDir()
	if err := EnsureLayout(root); err != nil {
		t.Fatal(err)
	}
	for _, rel := range []string{
		"01_素材库_assets/ref_videos", "01_素材库_assets/product_media", "01_素材库_assets/broll_proofs", "01_素材库_assets/cuts_review",
		"02_拆解档案_breakdowns/accounts", "02_拆解档案_breakdowns/videos",
		"03_已保存成品_outputs/matrices", "03_已保存成品_outputs/scripts_final", "03_已保存成品_outputs/reviews", "03_已保存成品_outputs/reports",
		"04_待处理投递_dropzone/radar-drop", "04_待处理投递_dropzone/cuts-review",
		"99_回收站_trash",
	} {
		info, err := os.Stat(filepath.Join(root, rel))
		if err != nil || !info.IsDir() {
			t.Fatalf("workspace dir missing: %s err=%v", rel, err)
		}
	}

	src := filepath.Join(root, "incoming.MP4")
	raw := []byte("synthetic-video-bytes")
	if err := os.WriteFile(src, raw, 0o644); err != nil {
		t.Fatal(err)
	}
	when := time.Date(2026, 12, 15, 9, 0, 0, 0, time.UTC)
	rel, sha, size, err := ImportAssetFromFile(root, src, "ref_video", "松手立球 Hook!", "ABCDEF123456", when)
	if err != nil {
		t.Fatal(err)
	}
	if size != int64(len(raw)) || len(sha) != 64 {
		t.Fatalf("hash/size wrong: %s %d", sha, size)
	}
	base := filepath.Base(rel)
	if !strings.HasPrefix(base, "20261215_ref_video_松手立球-hook_abcdef12.mp4") {
		t.Fatalf("canonical filename wrong: %s", base)
	}
	if !strings.HasPrefix(rel, "01_素材库_assets/ref_videos/") {
		t.Fatalf("asset not in ref_videos: %s", rel)
	}
	hash, n, err := HashFile(filepath.Join(root, rel))
	if err != nil || hash != sha || n != size {
		t.Fatalf("copied asset hash mismatch: %s %d err=%v", hash, n, err)
	}
	_ = os.Remove(src)
	if _, err := SafeJoin(root, "../escape.txt"); err == nil {
		t.Fatal("path traversal must be rejected")
	}

	mdRel, err := ExportScriptFinal(root, "S01", "长口播 · 圣诞球实测", "# 标题\n\n哈喽大家好，正文很长也不截断。\n")
	if err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(mdRel, "03_已保存成品_outputs/scripts_final/S01_") || !strings.HasSuffix(mdRel, ".md") {
		t.Fatalf("unexpected script export path: %s", mdRel)
	}
	content, _ := os.ReadFile(filepath.Join(root, mdRel))
	if !strings.Contains(string(content), "正文很长也不截断") {
		t.Fatal("script markdown content missing")
	}
	accRel, err := ExportBreakdown(root, "accounts", "账号A_7维CT", "# 账号 CT\n")
	if err != nil || !strings.HasPrefix(accRel, "02_拆解档案_breakdowns/accounts/") {
		t.Fatalf("account export wrong: %s %v", accRel, err)
	}
	revRel, err := ExportReview(root, "S01", "V1", "# 审片单\n")
	if err != nil || !strings.Contains(revRel, "reviews/S01_V1_") {
		t.Fatalf("review export wrong: %s %v", revRel, err)
	}

	// Soft-delete moves export to trash; restore brings it back; purge removes trash copy.
	trashRel, err := ArchiveToTrash(root, mdRel)
	if err != nil || !strings.HasPrefix(trashRel, "99_回收站_trash/") {
		t.Fatalf("archive to trash failed: %s %v", trashRel, err)
	}
	if Exists(root, mdRel) {
		t.Fatal("original export should leave its path after soft delete")
	}
	if err := RestoreFromWorkspaceTrash(root, mdRel); err != nil {
		t.Fatal(err)
	}
	if !Exists(root, mdRel) {
		t.Fatal("restore should put export back")
	}
	if _, err := ArchiveToTrash(root, mdRel); err != nil {
		t.Fatal(err)
	}
	if err := PurgeFromWorkspaceTrash(root, mdRel); err != nil {
		t.Fatal(err)
	}
	if Exists(root, mdRel) {
		t.Fatal("purge should remove trashed file")
	}
	if err := RemoveWorkspaceFile(root, rel); err != nil || Exists(root, rel) {
		t.Fatalf("physical asset remove failed: %v", err)
	}
}
