package api

import (
	"context"
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"mediadesk-go/internal/store"
	"mediadesk-go/internal/watcher"
	"mediadesk-go/internal/workspace"
)

func (s *Server) ensureDropWatcher() *watcher.Watcher {
	s.watcherMu.Lock()
	defer s.watcherMu.Unlock()
	if s.dropWatcher != nil {
		return s.dropWatcher
	}
	w := watcher.New(s.Store.WorkspaceRoot, 2*time.Second, time.Second, watcher.Callbacks{
		HandleRadar:     s.handleRadarDropFile,
		HandleCutReview: s.handleCutReviewFile,
		OnEvent: func(kind string, payload map[string]any) {
			if kind == "dropzone-scan" {
				if results, ok := payload["results"].([]watcher.Result); ok && len(results) > 0 {
					s.Broadcast("dropzone-event", map[string]any{
						"action": "scan", "results": results, "lastScanAt": payload["lastScanAt"],
					})
				}
			}
		},
	})
	s.dropWatcher = w
	return w
}

func (s *Server) StartDropzoneWatcher() {
	_ = s.ensureLayout()
	s.ensureDropWatcher().Start(context.Background())
}

func (s *Server) hotDirStatus() map[string]any {
	w := s.ensureDropWatcher()
	st := w.Status()
	radarExists := dirExists(st.RadarDir)
	cutsExists := dirExists(st.CutsDir)
	return map[string]any{
		"running": st.Running, "root": st.Root, "radarDropDir": st.RadarDir, "cutsReviewDir": st.CutsDir,
		"radarExists": radarExists, "cutsExists": cutsExists, "radarPending": st.RadarFiles,
		"cutPending": st.CutReviewFiles, "lastScanAt": st.LastScanAt, "lastError": st.LastError,
	}
}

func dirExists(path string) bool {
	info, err := os.Stat(path)
	return err == nil && info.IsDir()
}

func (s *Server) handleWatcherStatus(w http.ResponseWriter, args []json.RawMessage) {
	wtr := s.ensureDropWatcher()
	st := wtr.Status()
	_ = json.RawMessage(nil)
	writeOK(w, map[string]any{
		"status": st,
		"dirs": map[string]any{
			"root": st.Root, "radarDropDir": st.RadarDir, "cutsReviewDir": st.CutsDir,
			"radarExists": dirExists(st.RadarDir), "cutsExists": dirExists(st.CutsDir),
		},
	})
}

func (s *Server) handleWatcherScanNow(w http.ResponseWriter, args []json.RawMessage) {
	wtr := s.ensureDropWatcher()
	results := wtr.ScanOnce()
	writeOK(w, map[string]any{"results": results, "status": wtr.Status()})
}

func inferPlatformFromURL(rawURL string) string {
	lower := strings.ToLower(rawURL)
	switch {
	case strings.Contains(lower, "tiktok.com"):
		return "tiktok"
	case strings.Contains(lower, "x.com"), strings.Contains(lower, "twitter.com"):
		return "x"
	case strings.Contains(lower, "channels.weixin"), strings.Contains(lower, "weixin.qq.com"):
		return "channels"
	default:
		return "douyin"
	}
}

func parseURLDropFile(raw []byte) (string, string, string) {
	lines := strings.Split(strings.ReplaceAll(string(raw), "\r\n", "\n"), "\n")
	urlVal, transcript := "", ""
	for _, line := range lines {
		line = strings.TrimSpace(line)
		if line == "" || strings.HasPrefix(line, "[") || strings.HasPrefix(line, ";") {
			continue
		}
		lower := strings.ToLower(line)
		if strings.HasPrefix(lower, "url=") {
			urlVal = strings.TrimSpace(line[4:])
			continue
		}
		if strings.HasPrefix(lower, "title=") && transcript == "" {
			transcript = strings.TrimSpace(line[6:])
			continue
		}
		if strings.HasPrefix(lower, "http://") || strings.HasPrefix(lower, "https://") {
			if urlVal == "" {
				urlVal = line
			}
			continue
		}
		if transcript == "" {
			transcript = line
		} else {
			transcript += "\n" + line
		}
	}
	return urlVal, strings.TrimSpace(transcript), ""
}

// handleRadarDropFile archives a dropped radar file, registers it in the asset
// library and cross_category sourcing pool, then optionally auto-migrates it.
func (s *Server) handleRadarDropFile(rf watcher.ReadyFile) error {
	if err := s.ensureLayout(); err != nil {
		return err
	}
	ext := strings.ToLower(filepath.Ext(rf.Name))
	slug := strings.TrimSuffix(rf.Name, filepath.Ext(rf.Name))
	now := store.NowISO()
	nowTime := time.Now()
	sourceURL, title, transcript := "", slug, ""
	switch ext {
	case ".url":
		raw, err := os.ReadFile(rf.Path)
		if err != nil {
			return err
		}
		parsedURL, parsedTitle, _ := parseURLDropFile(raw)
		sourceURL = parsedURL
		if parsedTitle != "" {
			title = parsedTitle
		} else if sourceURL != "" {
			title = sourceURL
		}
	case ".txt":
		raw, err := os.ReadFile(rf.Path)
		if err != nil {
			return err
		}
		transcript = strings.TrimSpace(string(raw))
		if transcript != "" {
			title = truncateText(strings.Split(strings.ReplaceAll(transcript, "\r\n", "\n"), "\n")[0], 48)
		}
	}
	productID := s.defaultProductID()
	var pidPtr *string
	if productID != "" {
		p := productID
		pidPtr = &p
	}
	shortID := strings.ReplaceAll(newUUID(), "-", "")[:8]
	sha, _, err := workspace.HashFile(rf.Path)
	if err != nil {
		return err
	}
	deduped := false
	var asset store.PlaybookAssetRow
	if existing, ok, err := s.Store.FindPlaybookAssetBySHA(sha); err == nil && ok {
		asset, deduped = existing, true
		_ = os.Remove(rf.Path)
	} else {
		rel, copiedSHA, size, err := workspace.ImportAssetFromFile(s.Store.WorkspaceRoot, rf.Path, "ref_video", slug, shortID, nowTime)
		if err != nil {
			return err
		}
		_ = os.Remove(rf.Path)
		tags, _ := json.Marshal([]string{"热目录", "跨类目雷达"})
		asset = store.PlaybookAssetRow{
			ID: newUUID(), ProductID: pidPtr, Kind: "ref_video", Title: title, RelPath: rel,
			SHA256: copiedSHA, MimeType: mimeForPath(rf.Path), SizeBytes: size,
			TagsJSON: string(tags), Notes: "来自 04_待处理投递_dropzone/radar-drop 热目录投递",
			CreatedAt: now, UpdatedAt: now,
		}
		if err := s.Store.InsertPlaybookAsset(asset); err != nil {
			return err
		}
	}

	var ref store.PlaybookRefRow
	foundRef := false
	if sourceURL != "" {
		if id, ok := s.Store.FindPlaybookRefByURL(sourceURL); ok {
			if row, err := s.Store.GetPlaybookReference(id); err == nil {
				ref, foundRef = row, true
			}
		}
	}
	mediaAbs := ""
	if ext != ".url" && ext != ".txt" {
		if abs, err := workspace.SafeJoin(s.Store.WorkspaceRoot, asset.RelPath); err == nil {
			mediaAbs = abs
		}
	}
	if foundRef {
		changed := false
		if transcript != "" && ref.Transcript == "" {
			ref.Transcript, changed = transcript, true
		}
		if mediaAbs != "" && ref.LocalMediaPath == "" {
			ref.LocalMediaPath, changed = mediaAbs, true
		}
		if ref.ProductID == nil && productID != "" {
			p := productID
			ref.ProductID, changed = &p, true
		}
		if changed {
			ref.UpdatedAt = now
			_ = s.Store.UpdatePlaybookReference(ref)
		}
	} else {
		ref = store.PlaybookRefRow{
			ID: newUUID(), ProductID: pidPtr, Tier: "cross_category", Platform: inferPlatformFromURL(sourceURL),
			Title: title, Author: "热目录投递", URL: sourceURL, LocalMediaPath: mediaAbs, Transcript: transcript,
			CommentsText: "", MetricsJSON: "{}", ShellStatus: "pending", MatchScore: 85,
			ShellReason: "热目录拖入的跨类目刷感参考片，等待 AI 5 层骨相拆片", CreatedAt: now, UpdatedAt: now,
		}
		if err := s.Store.InsertPlaybookReference(ref); err != nil {
			return err
		}
	}
	if asset.SourceRefID == "" {
		asset.SourceRefID = ref.ID
		asset.UpdatedAt = now
		_ = s.Store.UpdatePlaybookAsset(asset)
	}
	dispatched := false
	if !deduped && productID != "" && s.AI != nil {
		if setup := s.AI.UtilitySetup(); setup.Target != nil && setup.Target.Proof != "" {
			dispatched = s.dispatchCrossMigrateAsync(ref.ID, productID, setup.Target.Proof)
		}
	}
	s.Broadcast("dropzone-event", map[string]any{
		"action": "radar_drop", "file": rf.Name, "deduped": deduped, "dispatched": dispatched,
		"asset": assetRowToDTO(asset), "reference": refRowToDTO(ref),
	})
	return nil
}

func scriptMatchesDropFile(scripts []store.PlaybookScriptRow, fileName string) (store.PlaybookScriptRow, bool) {
	lower := strings.ToLower(fileName)
	for _, sc := range scripts {
		code := strings.ToLower(strings.TrimSpace(sc.Code))
		if code != "" && strings.Contains(lower, code) {
			return sc, true
		}
	}
	best := store.PlaybookScriptRow{}
	for _, sc := range scripts {
		title := strings.ToLower(strings.TrimSpace(sc.Title))
		if title != "" && strings.Contains(lower, title) {
			if len(title) > len(best.Title) {
				best = sc
			}
		}
	}
	if best.ID != "" {
		return best, true
	}
	return store.PlaybookScriptRow{}, false
}

func (s *Server) handleCutReviewFile(rf watcher.ReadyFile) error {
	if err := s.ensureLayout(); err != nil {
		return err
	}
	scripts, err := s.Store.ListPlaybookScripts("")
	if err != nil {
		return err
	}
	script, ok := scriptMatchesDropFile(scripts, rf.Name)
	if !ok {
		return &dropMatchError{name: rf.Name}
	}
	now := store.NowISO()
	slug := strings.TrimSuffix(rf.Name, filepath.Ext(rf.Name))
	shortID := strings.ReplaceAll(newUUID(), "-", "")[:8]
	rel, sha, size, err := workspace.ImportAssetFromFile(s.Store.WorkspaceRoot, rf.Path, "review_cut", slug, shortID, time.Now())
	if err != nil {
		return err
	}
	_ = os.Remove(rf.Path)
	abs, _ := workspace.SafeJoin(s.Store.WorkspaceRoot, rel)
	pid := script.ProductID
	tags, _ := json.Marshal([]string{"热目录", "待审片", script.Code})
	asset := store.PlaybookAssetRow{
		ID: newUUID(), ProductID: &pid, Kind: "review_cut", Title: "审片 " + script.Code + " · " + rf.Name,
		RelPath: rel, SHA256: sha, MimeType: mimeForPath(rf.Name), SizeBytes: size,
		TagsJSON: string(tags), Notes: "来自 04_待处理投递_dropzone/cuts-review 热目录投递",
		CreatedAt: now, UpdatedAt: now,
	}
	if err := s.Store.InsertPlaybookAsset(asset); err != nil {
		return err
	}
	existing, _ := s.Store.ListPlaybookReviews(pid, script.ID)
	for _, rv := range existing {
		if rv.VideoPath == abs && rv.Verdict == "pending" {
			s.Broadcast("dropzone-event", map[string]any{
				"action": "cut_review", "file": rf.Name, "deduped": true, "reviewId": rv.ID,
				"scriptId": script.ID, "scriptCode": script.Code, "asset": assetRowToDTO(asset),
			})
			return nil
		}
	}
	ver := s.Store.NextCutVersion(script.ID)
	review := store.PlaybookReviewRow{
		ID: newUUID(), ScriptID: script.ID, ProductID: pid, CutVersion: ver,
		VideoPath: abs, CutNotes: "热目录投递：" + rf.Name, Verdict: "pending",
		CreatedAt: now, UpdatedAt: now,
	}
	if err := s.Store.InsertPlaybookReview(review); err != nil {
		return err
	}
	if script.Status == "draft" || script.Status == "ready" {
		script.Status = "in_review"
		script.UpdatedAt = now
		_ = s.Store.UpdatePlaybookScript(script)
	}
	dispatched := false
	if s.AI != nil {
		if setup := s.AI.UtilitySetup(); setup.Target != nil && setup.Target.Proof != "" {
			dest := setup.Target.Proof
			reviewID := review.ID
			dispatched = true
			go func() {
				ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
				defer cancel()
				dto, err := s.runAIReview(ctx, reviewID, dest)
				if err != nil {
					s.Broadcast("dropzone-event", map[string]any{"action": "cut_review_failed", "reviewId": reviewID, "error": err.Error()})
					return
				}
				s.Broadcast("dropzone-event", map[string]any{"action": "cut_review_reviewed", "reviewId": reviewID, "verdict": dto.Verdict})
			}()
		}
	}
	s.Broadcast("dropzone-event", map[string]any{
		"action": "cut_review", "file": rf.Name, "deduped": false, "dispatched": dispatched,
		"reviewId": review.ID, "scriptId": script.ID, "scriptCode": script.Code,
		"asset": assetRowToDTO(asset), "review": s.reviewRowToDTO(review),
	})
	return nil
}

type dropMatchError struct{ name string }

func (e *dropMatchError) Error() string {
	return "审片文件 " + e.name + " 未匹配到任何脚本编号或标题，请改名为包含 S01 / 标题 后再投递。"
}
