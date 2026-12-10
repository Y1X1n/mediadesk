package api

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"mediadesk-go/internal/store"
)

func (s *Server) projectFilePath(projectID, name string) (string, projectRow, error) {
	project, err := s.getProject(projectID)
	if err != nil {
		return "", projectRow{}, fmt.Errorf("项目不存在")
	}
	dir, err := s.projectDir(project.FolderRelPath)
	if err != nil {
		return "", project, err
	}
	if strings.Contains(name, "..") || strings.Contains(name, "/") {
		return "", project, fmt.Errorf("文件名不合法")
	}
	return filepath.Join(dir, name), project, nil
}

func (s *Server) handleMediaReadPlan(w http.ResponseWriter, args []json.RawMessage) {
	projectID := strField(argObject(args, 0), "projectId")
	if projectID == "" {
		projectID = argString(args, 0)
	}
	path, _, err := s.projectFilePath(projectID, "edit_plan.json")
	if err != nil {
		writeErr(w, "ERR_NOT_FOUND", err.Error())
		return
	}
	data, err := os.ReadFile(path)
	if err != nil || len(strings.TrimSpace(string(data))) == 0 {
		writeOK(w, nil)
		return
	}
	var plan any
	if json.Unmarshal(data, &plan) != nil {
		writeOK(w, nil)
		return
	}
	writeOK(w, map[string]any{"plan": plan, "raw": string(data)})
}

func (s *Server) handleMediaSavePlan(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	projectID := strField(obj, "projectId")
	planRaw, ok := obj["plan"]
	if !ok {
		writeErr(w, "ERR_INVALID_ARGUMENT", "缺少 plan")
		return
	}
	path, _, err := s.projectFilePath(projectID, "edit_plan.json")
	if err != nil {
		writeErr(w, "ERR_NOT_FOUND", err.Error())
		return
	}
	data, err := json.MarshalIndent(planRaw, "", "  ")
	if err != nil {
		writeErr(w, "ERR_INVALID_ARGUMENT", "plan 不是合法 JSON 对象")
		return
	}
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, append(data, '\n'), 0o644); err != nil {
		writeErr(w, "ERR_IO", err.Error())
		return
	}
	if err := os.Rename(tmp, path); err != nil {
		writeErr(w, "ERR_IO", err.Error())
		return
	}
	writeOK(w, planRaw)
}

type planClip struct {
	AssetID string `json:"assetId"`
	StartMs int64  `json:"startMs"`
	EndMs   int64  `json:"endMs"`
}

func (s *Server) handleMediaExportJianying(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	projectID := strField(obj, "projectId")
	copyToDraftRoot := obj["copyToDraftRoot"] == true
	project, err := s.getProject(projectID)
	if err != nil {
		writeErr(w, "ERR_NOT_FOUND", "项目不存在。")
		return
	}
	rows, err := s.Store.DB.Query(
		`SELECT `+mediaAssetColumns+` FROM media_assets WHERE project_id = ? ORDER BY created_at`, projectID)
	if err != nil {
		writeErr(w, "ERR_DB", err.Error())
		return
	}
	assets := []MediaAsset{}
	byID := map[string]MediaAsset{}
	for rows.Next() {
		a, err := scanMediaAsset(rows)
		if err != nil {
			rows.Close()
			writeErr(w, "ERR_DB", err.Error())
			return
		}
		if a.Kind == "video" || a.Kind == "audio" {
			assets = append(assets, a)
			byID[a.ID] = a
		}
	}
	rows.Close()
	if len(assets) == 0 {
		writeErr(w, "ERR_INVALID_ARGUMENT", "项目里还没有视频或音频素材，无法生成剪映草稿。")
		return
	}
	warnings := []string{}
	// clips: from edit_plan.json when present, else sequential full assets
	clips := []planClip{}
	planPath, _, _ := s.projectFilePath(projectID, "edit_plan.json")
	if data, err := os.ReadFile(planPath); err == nil && len(strings.TrimSpace(string(data))) > 0 {
		var plan struct {
			Clips []planClip `json:"clips"`
		}
		if json.Unmarshal(data, &plan) == nil {
			for _, c := range plan.Clips {
				if _, ok := byID[c.AssetID]; ok && c.EndMs > c.StartMs {
					clips = append(clips, c)
				}
			}
		}
	}
	if len(clips) == 0 {
		for _, a := range assets {
			end := int64(5000)
			if a.DurationMs != nil && *a.DurationMs > 0 {
				end = *a.DurationMs
			} else {
				warnings = append(warnings, fmt.Sprintf("%s 未探测到时长，已按 5 秒占位", a.Filename))
			}
			clips = append(clips, planClip{AssetID: a.ID, StartMs: 0, EndMs: end})
		}
	}
	var totalMs int64
	for _, c := range clips {
		totalMs += c.EndMs - c.StartMs
	}
	if totalMs <= 0 {
		writeErr(w, "ERR_INVALID_ARGUMENT", "剪辑时间轴为空，无法导出草稿。")
		return
	}
	dir, err := s.projectDir(project.FolderRelPath)
	if err != nil {
		writeErr(w, "ERR_IO", err.Error())
		return
	}
	exportRel := "exports/jianying_" + timestampName()
	absDir := filepath.Join(dir, filepath.FromSlash(exportRel))
	materialsDir := filepath.Join(absDir, "materials")
	if err := os.MkdirAll(materialsDir, 0o755); err != nil {
		writeErr(w, "ERR_IO", err.Error())
		return
	}
	type copiedMat struct {
		fileName   string
		path       string
		durationMs int64
	}
	copied := map[string]copiedMat{}
	usedNames := map[string]bool{}
	for _, clip := range clips {
		if _, done := copied[clip.AssetID]; done {
			continue
		}
		asset := byID[clip.AssetID]
		srcPath, err := s.assetAbsolutePath(asset)
		if err != nil {
			writeErr(w, "ERR_IO", err.Error())
			return
		}
		ext := filepath.Ext(asset.Filename)
		stem := sanitizeSegment(strings.TrimSuffix(asset.Filename, ext), "material")
		fileName := stem + ext
		for i := 2; usedNames[fileName]; i++ {
			fileName = fmt.Sprintf("%s-%d%s", stem, i, ext)
		}
		usedNames[fileName] = true
		target := filepath.Join(materialsDir, fileName)
		if err := copyFile(srcPath, target); err != nil {
			writeErr(w, "ERR_IO", err.Error())
			return
		}
		durMs := clip.EndMs - clip.StartMs
		if asset.DurationMs != nil && *asset.DurationMs > durMs {
			durMs = *asset.DurationMs
		}
		copied[clip.AssetID] = copiedMat{fileName: fileName, path: target, durationMs: durMs}
	}
	videoMats := []map[string]any{}
	audioMats := []map[string]any{}
	textMats := []map[string]any{}
	videoSegs := []map[string]any{}
	audioSegs := []map[string]any{}
	textSegs := []map[string]any{}
	matIDByAsset := map[string]string{}
	var cursorMs int64
	for _, clip := range clips {
		asset := byID[clip.AssetID]
		mat := copied[clip.AssetID]
		matID, exists := matIDByAsset[clip.AssetID]
		if !exists {
			matID = newUUID()
			matIDByAsset[clip.AssetID] = matID
			entry := map[string]any{
				"id": matID, "local_material_id": matID, "material_name": mat.fileName,
				"path": mat.path, "duration": mat.durationMs * 1000,
			}
			if asset.Kind == "video" {
				entry["type"] = "video"
				videoMats = append(videoMats, entry)
			} else {
				entry["type"] = "audio"
				audioMats = append(audioMats, entry)
			}
		}
		segDur := clip.EndMs - clip.StartMs
		segment := map[string]any{
			"id": newUUID(), "material_id": matID,
			"target_timerange": map[string]any{"start": cursorMs * 1000, "duration": segDur * 1000},
			"source_timerange": map[string]any{"start": clip.StartMs * 1000, "duration": segDur * 1000},
		}
		if asset.Kind == "video" {
			videoSegs = append(videoSegs, segment)
		} else {
			audioSegs = append(audioSegs, segment)
		}
		// subtitle texts from asset cues inside the clip range
		for _, cue := range asset.ASR {
			if cue.EndMs <= clip.StartMs || cue.StartMs >= clip.EndMs {
				continue
			}
			textID := newUUID()
			textMats = append(textMats, map[string]any{
				"id": textID, "content": cue.Text,
				"font_size": 12.0, "alignment": 1,
			})
			startInClip := cue.StartMs - clip.StartMs
			if startInClip < 0 {
				startInClip = 0
			}
			endInClip := cue.EndMs - clip.StartMs
			if endInClip > segDur {
				endInClip = segDur
			}
			if endInClip <= startInClip {
				continue
			}
			textSegs = append(textSegs, map[string]any{
				"id": newUUID(), "material_id": textID,
				"target_timerange": map[string]any{
					"start": (cursorMs + startInClip) * 1000, "duration": (endInClip - startInClip) * 1000,
				},
				"source_timerange": map[string]any{"start": 0, "duration": (endInClip - startInClip) * 1000},
			})
		}
		cursorMs += segDur
	}
	draftContent := map[string]any{
		"canvas_config": map[string]any{"height": 1080, "width": 1920, "ratio": "16:9"},
		"config":        map[string]any{"maintain_aspect_ratio": true, "video_mute": false},
		"materials": map[string]any{
			"videos": videoMats, "audios": audioMats, "texts": textMats,
		},
		"tracks": []map[string]any{
			{"type": "video", "segments": videoSegs},
			{"type": "audio", "segments": audioSegs},
			{"type": "text", "segments": textSegs},
		},
		"duration": cursorMs * 1000,
	}
	contentData, _ := json.MarshalIndent(draftContent, "", "  ")
	if err := os.WriteFile(filepath.Join(absDir, "draft_content.json"), append(contentData, '\n'), 0o644); err != nil {
		writeErr(w, "ERR_IO", err.Error())
		return
	}
	draftName := filepath.Base(exportRel)
	metaInfo := map[string]any{
		"draft_name": draftName, "draft_root_path": absDir, "draft_fold_path": absDir,
		"tm_draft_create": time.Now().UnixMilli(), "tm_draft_modified": time.Now().UnixMilli(),
	}
	metaData, _ := json.MarshalIndent(metaInfo, "", "  ")
	_ = os.WriteFile(filepath.Join(absDir, "draft_meta_info.json"), append(metaData, '\n'), 0o644)

	copiedToDraftRoot := false
	var draftRootPath *string
	root := s.jianyingRoot()
	if copyToDraftRoot && root != "" {
		dest := filepath.Join(root, draftName)
		if _, err := os.Stat(dest); err == nil {
			dest = filepath.Join(root, fmt.Sprintf("%s_%d", draftName, time.Now().Unix()))
		}
		if err := copyDirRecursive(absDir, dest); err == nil {
			copiedToDraftRoot = true
			draftRootPath = &dest
		} else {
			warnings = append(warnings, "复制到剪映草稿目录失败: "+err.Error())
		}
	}
	writeOK(w, map[string]any{
		"exportRelPath": exportRel, "absoluteDir": absDir, "draftName": draftName,
		"copiedToDraftRoot": copiedToDraftRoot, "draftRootPath": draftRootPath,
		"trackCounts": map[string]any{
			"video": len(videoSegs), "audio": len(audioSegs), "text": len(textSegs),
		},
		"segmentCount": len(videoSegs) + len(audioSegs) + len(textSegs),
		"warnings":     warnings,
	})
}

func copyDirRecursive(src, dst string) error {
	return filepath.Walk(src, func(path string, info os.FileInfo, err error) error {
		if err != nil {
			return err
		}
		rel, _ := filepath.Rel(src, path)
		target := filepath.Join(dst, rel)
		if info.IsDir() {
			return os.MkdirAll(target, 0o755)
		}
		return copyFile(path, target)
	})
}

var _ = sql.ErrNoRows
var _ = store.NowISO
