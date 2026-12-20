package api

import (
	"net/http"
	"os"
	"path/filepath"
	"strings"
)

// handleMediaCovers serves localized cover files stored under
// <workspace>/collection/covers/<dataset>/<file> at /media-covers/...
func (s *Server) handleMediaCovers(w http.ResponseWriter, r *http.Request) {
	rel := strings.TrimPrefix(r.URL.Path, "/media-covers/")
	rel = strings.TrimPrefix(rel, "/")
	if rel == "" || strings.Contains(rel, "..") {
		s.writeErr(w, "ERR_NOT_FOUND", "封面不存在。")
		return
	}
	base := filepath.Join(s.Store.WorkspaceRoot, "collection", "covers")
	target := filepath.Join(base, filepath.FromSlash(rel))
	relToBase, err := filepath.Rel(base, target)
	if err != nil || strings.HasPrefix(relToBase, "..") {
		s.writeErr(w, "ERR_NOT_FOUND", "封面不存在。")
		return
	}
	// Resolve symlinks on both sides so a planted link inside the covers
	// tree cannot escape the workspace when served.
	evalBase, err := filepath.EvalSymlinks(base)
	if err != nil {
		s.writeErr(w, "ERR_NOT_FOUND", "封面不存在。")
		return
	}
	evalTarget, err := filepath.EvalSymlinks(target)
	if err != nil {
		s.writeErr(w, "ERR_NOT_FOUND", "封面不存在。")
		return
	}
	if relCheck, err := filepath.Rel(evalBase, evalTarget); err != nil || strings.HasPrefix(relCheck, "..") {
		s.writeErr(w, "ERR_NOT_FOUND", "封面不存在。")
		return
	}
	target = evalTarget
	info, err := os.Stat(target)
	if err != nil || info.IsDir() {
		s.writeErr(w, "ERR_NOT_FOUND", "封面不存在。")
		return
	}
	contentType := "application/octet-stream"
	switch strings.ToLower(filepath.Ext(target)) {
	case ".jpg", ".jpeg":
		contentType = "image/jpeg"
	case ".png":
		contentType = "image/png"
	case ".webp":
		contentType = "image/webp"
	case ".gif":
		contentType = "image/gif"
	}
	w.Header().Set("Content-Type", contentType)
	w.Header().Set("Cache-Control", "public, max-age=86400")
	http.ServeFile(w, r, target)
}
