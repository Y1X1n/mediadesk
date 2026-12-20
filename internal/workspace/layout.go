// Package workspace owns the five standard workspace folders, normalized asset
// copies, markdown exports and trash file moves. It only uses the standard library.
package workspace

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"time"
	"unicode"
)

const (
	AssetsRoot     = "01_素材库_assets"
	BreakdownsRoot = "02_拆解档案_breakdowns"
	OutputsRoot    = "03_已保存成品_outputs"
	DropzoneRoot   = "04_待处理投递_dropzone"
	TrashRoot      = "99_回收站_trash"

	RefVideosDir    = "ref_videos"
	ProductMediaDir = "product_media"
	BrollProofsDir  = "broll_proofs"
	CutsReviewDir   = "cuts_review"
)

var standardDirs = []string{
	AssetsRoot,
	filepath.Join(AssetsRoot, RefVideosDir),
	filepath.Join(AssetsRoot, ProductMediaDir),
	filepath.Join(AssetsRoot, BrollProofsDir),
	filepath.Join(AssetsRoot, CutsReviewDir),
	BreakdownsRoot,
	filepath.Join(BreakdownsRoot, "accounts"),
	filepath.Join(BreakdownsRoot, "videos"),
	OutputsRoot,
	filepath.Join(OutputsRoot, "matrices"),
	filepath.Join(OutputsRoot, "scripts_final"),
	filepath.Join(OutputsRoot, "reviews"),
	filepath.Join(OutputsRoot, "reports"),
	DropzoneRoot,
	filepath.Join(DropzoneRoot, "radar-drop"),
	filepath.Join(DropzoneRoot, "cuts-review"),
	TrashRoot,
}

// EnsureLayout creates the five standard folder trees under workspace root.
func EnsureLayout(root string) error {
	if strings.TrimSpace(root) == "" {
		return errors.New("工作区目录为空。")
	}
	for _, rel := range standardDirs {
		if err := os.MkdirAll(filepath.Join(root, rel), 0o755); err != nil {
			return err
		}
	}
	return nil
}

// SafeJoin resolves rel inside root and rejects absolute paths or traversal.
func SafeJoin(root, rel string) (string, error) {
	clean := filepath.Clean(strings.TrimSpace(rel))
	if clean == "." || clean == "" || filepath.IsAbs(clean) || strings.HasPrefix(clean, "..") {
		return "", errors.New("工作区相对路径不合法。")
	}
	base, err := filepath.Abs(root)
	if err != nil {
		return "", err
	}
	full := filepath.Join(base, clean)
	relCheck, err := filepath.Rel(base, full)
	if err != nil || strings.HasPrefix(relCheck, "..") {
		return "", errors.New("路径超出工作区范围。")
	}
	return full, nil
}

func AssetSubdir(kind string) string {
	switch kind {
	case "product_media":
		return ProductMediaDir
	case "broll_proof":
		return BrollProofsDir
	case "review_cut":
		return CutsReviewDir
	default:
		return RefVideosDir
	}
}

func SafeSlug(raw string) string {
	var b strings.Builder
	lastDash := false
	count := 0
	for _, r := range strings.ToLower(strings.TrimSpace(raw)) {
		if unicode.IsLetter(r) || unicode.IsDigit(r) {
			if count >= 28 {
				break
			}
			b.WriteRune(r)
			lastDash = false
			count++
		} else if !lastDash && b.Len() > 0 {
			b.WriteByte('-')
			lastDash = true
		}
	}
	slug := strings.Trim(b.String(), "-")
	if slug == "" {
		slug = "media"
	}
	return slug
}

func sanitizeShortID(raw string) string {
	var b strings.Builder
	for _, r := range strings.ToLower(strings.TrimSpace(raw)) {
		if (r >= 'a' && r <= 'z') || (r >= '0' && r <= '9') {
			b.WriteRune(r)
			if b.Len() >= 8 {
				break
			}
		}
	}
	out := b.String()
	if out == "" {
		return "00000000"
	}
	return out
}

func sanitizeExt(ext string) string {
	ext = strings.ToLower(strings.TrimPrefix(strings.TrimSpace(ext), "."))
	var b strings.Builder
	for _, r := range ext {
		if r >= 'a' && r <= 'z' || r >= '0' && r <= '9' {
			b.WriteRune(r)
			if b.Len() >= 8 {
				break
			}
		}
	}
	if b.Len() == 0 {
		return "bin"
	}
	return b.String()
}

func safeKind(kind string) string {
	var b strings.Builder
	for _, r := range strings.ToLower(strings.TrimSpace(kind)) {
		if (r >= 'a' && r <= 'z') || (r >= '0' && r <= '9') || r == '_' {
			b.WriteRune(r)
		}
	}
	if b.Len() == 0 {
		return "asset"
	}
	return b.String()
}

// NormalizeAssetFileName returns YYYYMMDD_<kind>_<slug>_<shortId>.ext.
func NormalizeAssetFileName(now time.Time, kind, slug, shortID, ext string) string {
	return fmt.Sprintf("%s_%s_%s_%s.%s",
		now.Format("20060102"), safeKind(kind), SafeSlug(slug), sanitizeShortID(shortID), sanitizeExt(ext))
}

func HashFile(path string) (string, int64, error) {
	f, err := os.Open(path)
	if err != nil {
		return "", 0, err
	}
	defer f.Close()
	h := sha256.New()
	n, err := io.Copy(h, f)
	if err != nil {
		return "", 0, err
	}
	return hex.EncodeToString(h.Sum(nil)), n, nil
}

// ImportAssetFromFile copies src into 01_素材库_assets/<kind subdir>/ with a
// canonical filename and returns its workspace-relative path and SHA-256.
func ImportAssetFromFile(root, src, kind, slug, shortID string, now time.Time) (string, string, int64, error) {
	if err := EnsureLayout(root); err != nil {
		return "", "", 0, err
	}
	in, err := os.Open(src)
	if err != nil {
		return "", "", 0, err
	}
	defer in.Close()
	ext := filepath.Ext(src)
	name := NormalizeAssetFileName(now, kind, slug, shortID, ext)
	rel := filepath.ToSlash(filepath.Join(AssetsRoot, AssetSubdir(kind), name))
	dest, err := SafeJoin(root, rel)
	if err != nil {
		return "", "", 0, err
	}
	if err := os.MkdirAll(filepath.Dir(dest), 0o755); err != nil {
		return "", "", 0, err
	}
	tmp := dest + ".part"
	out, err := os.OpenFile(tmp, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0o644)
	if err != nil {
		return "", "", 0, err
	}
	h := sha256.New()
	n, copyErr := io.Copy(io.MultiWriter(out, h), in)
	closeErr := out.Close()
	if copyErr != nil || closeErr != nil {
		_ = os.Remove(tmp)
		if copyErr != nil {
			return "", "", 0, copyErr
		}
		return "", "", 0, closeErr
	}
	if err := os.Rename(tmp, dest); err != nil {
		_ = os.Remove(tmp)
		return "", "", 0, err
	}
	return rel, hex.EncodeToString(h.Sum(nil)), n, nil
}

func safeExportName(raw string) string {
	name := strings.TrimSpace(raw)
	name = strings.TrimSuffix(strings.TrimSuffix(name, ".md"), ".MD")
	var b strings.Builder
	lastDash := false
	count := 0
	for _, r := range name {
		if unicode.IsLetter(r) || unicode.IsDigit(r) || r == '_' {
			if count >= 72 {
				break
			}
			b.WriteRune(r)
			lastDash = false
			count++
		} else if !lastDash && b.Len() > 0 {
			b.WriteByte('-')
			lastDash = true
		}
	}
	slug := strings.Trim(b.String(), "-")
	if slug == "" {
		slug = "export"
	}
	return slug + ".md"
}

func safeCode(raw string) string {
	var b strings.Builder
	for _, r := range strings.TrimSpace(raw) {
		if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') || r == '-' || r == '_' {
			b.WriteRune(r)
			if b.Len() >= 32 {
				break
			}
		}
	}
	if b.Len() == 0 {
		return "item"
	}
	return b.String()
}

func writeMarkdown(root, relDir, baseName, content string) (string, error) {
	if err := EnsureLayout(root); err != nil {
		return "", err
	}
	name := safeExportName(baseName)
	rel := filepath.ToSlash(filepath.Join(relDir, name))
	full, err := SafeJoin(root, rel)
	if err != nil {
		return "", err
	}
	if err := os.MkdirAll(filepath.Dir(full), 0o755); err != nil {
		return "", err
	}
	if err := os.WriteFile(full, []byte(content), 0o644); err != nil {
		return "", err
	}
	return rel, nil
}

func ScriptFinalRel(code, title string) string {
	name := safeExportName(safeCode(code) + "_" + SafeSlug(title))
	return filepath.ToSlash(filepath.Join(OutputsRoot, "scripts_final", name))
}

func ExportScriptFinal(root, code, title, md string) (string, error) {
	rel := ScriptFinalRel(code, title)
	full, err := SafeJoin(root, rel)
	if err != nil {
		return "", err
	}
	if err := os.MkdirAll(filepath.Dir(full), 0o755); err != nil {
		return "", err
	}
	if err := os.WriteFile(full, []byte(md), 0o644); err != nil {
		return "", err
	}
	return rel, nil
}

func ExportBreakdown(root, area, name, md string) (string, error) {
	sub := "videos"
	if area == "accounts" {
		sub = "accounts"
	}
	return writeMarkdown(root, filepath.Join(BreakdownsRoot, sub), name, md)
}

func ExportOutput(root, area, name, md string) (string, error) {
	switch area {
	case "matrices", "scripts_final", "reviews", "reports":
	default:
		area = "reports"
	}
	return writeMarkdown(root, filepath.Join(OutputsRoot, area), name, md)
}

func ExportReview(root, scriptCode, cutVersion, md string) (string, error) {
	name := strings.TrimSpace(scriptCode) + "_" + strings.TrimSpace(cutVersion) + "_审片单.md"
	return writeMarkdown(root, filepath.Join(OutputsRoot, "reviews"), name, md)
}

// ArchiveToTrash moves an exported workspace file into 99_回收站_trash and
// returns the new trash-relative path. Missing files are treated as success.
func ArchiveToTrash(root, relPath string) (string, error) {
	if strings.TrimSpace(relPath) == "" {
		return "", nil
	}
	src, err := SafeJoin(root, relPath)
	if err != nil {
		return "", err
	}
	if _, err := os.Stat(src); os.IsNotExist(err) {
		return "", nil
	}
	if err := os.MkdirAll(filepath.Join(root, TrashRoot), 0o755); err != nil {
		return "", err
	}
	base := filepath.Base(src)
	trashName := time.Now().UTC().Format("20060102T150405.000") + "_" + base
	rel := filepath.ToSlash(filepath.Join(TrashRoot, trashName))
	dest, err := SafeJoin(root, rel)
	if err != nil {
		return "", err
	}
	if err := os.Rename(src, dest); err != nil {
		// Cross-device or locked source: fall back to copy then remove.
		raw, readErr := os.ReadFile(src)
		if readErr != nil {
			return "", err
		}
		if writeErr := os.WriteFile(dest, raw, 0o644); writeErr != nil {
			return "", writeErr
		}
		_ = os.Remove(src)
	}
	return rel, nil
}

func findTrashMatch(root, base string) (string, bool) {
	trashDir := filepath.Join(root, TrashRoot)
	found := ""
	latest := ""
	_ = filepath.WalkDir(trashDir, func(path string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return nil
		}
		if strings.HasSuffix(d.Name(), "_"+base) {
			info, statErr := d.Info()
			if statErr == nil && info.ModTime().UTC().Format(time.RFC3339Nano) >= latest {
				latest = info.ModTime().UTC().Format(time.RFC3339Nano)
				found = path
			}
		}
		return nil
	})
	return found, found != ""
}

// RestoreFromWorkspaceTrash moves the newest trashed copy back to its original
// workspace-relative path. Missing trash copies are ignored.
func RestoreFromWorkspaceTrash(root, originalRel string) error {
	if strings.TrimSpace(originalRel) == "" {
		return nil
	}
	dest, err := SafeJoin(root, originalRel)
	if err != nil {
		return err
	}
	match, ok := findTrashMatch(root, filepath.Base(dest))
	if !ok {
		return nil
	}
	if err := os.MkdirAll(filepath.Dir(dest), 0o755); err != nil {
		return err
	}
	if err := os.Rename(match, dest); err != nil {
		raw, readErr := os.ReadFile(match)
		if readErr != nil {
			return err
		}
		if writeErr := os.WriteFile(dest, raw, 0o644); writeErr != nil {
			return writeErr
		}
		_ = os.Remove(match)
	}
	return nil
}

// PurgeFromWorkspaceTrash physically removes any trashed copies of originalRel.
func PurgeFromWorkspaceTrash(root, originalRel string) error {
	if strings.TrimSpace(originalRel) == "" {
		return nil
	}
	base := filepath.Base(filepath.Clean(originalRel))
	trashDir := filepath.Join(root, TrashRoot)
	return filepath.WalkDir(trashDir, func(path string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return nil
		}
		if strings.HasSuffix(d.Name(), "_"+base) {
			_ = os.Remove(path)
		}
		return nil
	})
}

// RemoveWorkspaceFile removes a workspace-relative file and empty parent dirs.
func RemoveWorkspaceFile(root, relPath string) error {
	full, err := SafeJoin(root, relPath)
	if err != nil {
		return err
	}
	if err := os.Remove(full); err != nil && !os.IsNotExist(err) {
		return err
	}
	return nil
}

func Exists(root, relPath string) bool {
	full, err := SafeJoin(root, relPath)
	if err != nil {
		return false
	}
	_, err = os.Stat(full)
	return err == nil
}
