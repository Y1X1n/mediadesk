package ai

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"mediadesk-go/internal/store"
)

var sizeByRatio = map[string]string{
	"3:4": "1024x1536", "4:3": "1536x1024", "16:9": "1536x1024",
	"9:16": "1024x1536", "2.35:1": "1536x1024", "1:1": "1024x1024",
}

func (s *Service) SuggestCoverPrompt(ctx context.Context, projectID string) (string, error) {
	project, script, err := s.readScriptInfo(projectID)
	if err != nil {
		return "", err
	}
	if strings.TrimSpace(script) == "" {
		return "", fmt.Errorf("当前主稿为空，无法根据脚本建议画面")
	}
	text, _, err := s.CompleteText(ctx, "utility",
		"你是短视频封面视觉策划。根据给定脚本，输出一句中文画面提示词，描述主体、场景、光线与构图，不要解释，不要引号，不超过 80 字。",
		fmt.Sprintf("项目：%s\n脚本节选：\n%s", project.Title, truncateRunes(script, 1200)), 200)
	if err != nil {
		return "", err
	}
	cleaned := strings.TrimSpace(text)
	cleaned = strings.Trim(cleaned, "\"“”")
	return truncateRunes(cleaned, 200), nil
}

func (s *Service) GenerateCover(ctx context.Context, projectID, prompt, aspectRatio, kind string) (map[string]any, string, error) {
	if strings.TrimSpace(prompt) == "" {
		suggested, err := s.SuggestCoverPrompt(ctx, projectID)
		if err != nil {
			return nil, "", err
		}
		prompt = suggested
	}
	if kind != "cover" && kind != "image" {
		kind = "cover"
	}
	if aspectRatio == "" {
		if kind == "cover" {
			aspectRatio = "3:4"
		} else {
			aspectRatio = "1:1"
		}
	}
	resolved, err := s.ResolveImageModel()
	if err != nil {
		return nil, "", err
	}
	size := sizeByRatio[aspectRatio]
	if size == "" {
		size = "1024x1024"
	}
	base := strings.TrimRight(resolved.Provider.BaseURL, "/")
	body, _ := json.Marshal(map[string]any{
		"model": resolved.ModelID, "prompt": prompt, "n": 1, "size": size,
	})
	req, reqErr := http.NewRequestWithContext(ctx, http.MethodPost, base+"/images/generations", bytes.NewReader(body))
	if reqErr != nil {
		return nil, "", reqErr
	}
	req.Header.Set("content-type", "application/json")
	if resolved.APIKey != "" {
		req.Header.Set("authorization", "Bearer "+resolved.APIKey)
	}
	applyProviderHeaders(req, resolved.Provider.Headers)
	client := &http.Client{Timeout: 180 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return nil, "", err
	}
	defer resp.Body.Close()
	data, _ := io.ReadAll(io.LimitReader(resp.Body, 32<<20))
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, "", providerHTTPError(resp.StatusCode, data)
	}
	var parsed struct {
		Data []struct {
			B64JSON string `json:"b64_json"`
			URL     string `json:"url"`
		} `json:"data"`
	}
	if json.Unmarshal(data, &parsed) != nil || len(parsed.Data) == 0 {
		return nil, "", fmt.Errorf("生图接口返回了空图片")
	}
	var imageBytes []byte
	item := parsed.Data[0]
	if item.B64JSON != "" {
		imageBytes, err = base64.StdEncoding.DecodeString(item.B64JSON)
		if err != nil {
			return nil, "", fmt.Errorf("生图结果解码失败")
		}
	} else if item.URL != "" {
		if err := validatePublicURL(item.URL); err != nil {
			return nil, "", err
		}
		dlResp, err := safeHTTPClientForPublicURL(60 * time.Second).Get(item.URL)
		if err != nil {
			return nil, "", err
		}
		defer dlResp.Body.Close()
		imageBytes, err = io.ReadAll(io.LimitReader(dlResp.Body, 20<<20))
		if err != nil || len(imageBytes) == 0 {
			return nil, "", fmt.Errorf("生图结果下载失败")
		}
	} else {
		return nil, "", fmt.Errorf("生图接口返回了空图片")
	}
	ext := "jpg"
	if len(imageBytes) > 4 && string(imageBytes[1:4]) == "PNG" {
		ext = "png"
	}
	project, err := s.getProjectInfo(projectID)
	if err != nil {
		return nil, "", err
	}
	dir, err := s.projectDir(project.FolderRelPath)
	if err != nil {
		return nil, "", err
	}
	mediaDir := filepath.Join(dir, "media")
	if err := os.MkdirAll(mediaDir, 0o755); err != nil {
		return nil, "", err
	}
	fileName := uniqueName(mediaDir, fmt.Sprintf("cover_%s.%s", time.Now().Format("20060102_150405"), ext))
	targetPath := filepath.Join(mediaDir, fileName)
	if err := os.WriteFile(targetPath, imageBytes, 0o644); err != nil {
		return nil, "", err
	}
	metaJSON, _ := json.Marshal(map[string]any{"prompt": prompt, "ratio": aspectRatio, "generated": true})
	assetID := newUUID()
	now := store.NowISO()
	if _, err := s.Store.DB.Exec(
		`INSERT INTO media_assets (id, project_id, kind, filename, rel_path, duration_ms, width, height, asr_json, meta_json, created_at)
		 VALUES (?, ?, ?, ?, ?, NULL, NULL, NULL, NULL, ?, ?)`,
		assetID, projectID, kind, fileName, "media/"+fileName, string(metaJSON), now); err != nil {
		return nil, "", err
	}
	asset := s.assetDTOMap(assetID)
	return asset, prompt, nil
}

func (s *Service) assetDTOMap(assetID string) map[string]any {
	var a struct {
		ID, ProjectID, Kind, Filename, RelPath, CreatedAt string
		DurationMs, Width, Height                         sql.NullInt64
		ASR                                               sql.NullString
		Meta                                              string
	}
	err := s.Store.DB.QueryRow(
		`SELECT id, project_id, kind, filename, rel_path, duration_ms, width, height, asr_json, meta_json, created_at
		 FROM media_assets WHERE id = ?`, assetID).
		Scan(&a.ID, &a.ProjectID, &a.Kind, &a.Filename, &a.RelPath, &a.DurationMs, &a.Width, &a.Height, &a.ASR, &a.Meta, &a.CreatedAt)
	if err != nil {
		return map[string]any{"id": assetID}
	}
	meta := map[string]any{}
	_ = json.Unmarshal([]byte(a.Meta), &meta)
	var cues any
	if a.ASR.Valid && strings.TrimSpace(a.ASR.String) != "" {
		var holder struct {
			Cues any `json:"cues"`
		}
		if json.Unmarshal([]byte(a.ASR.String), &holder) == nil {
			cues = holder.Cues
		}
	}
	return map[string]any{
		"id": a.ID, "projectId": a.ProjectID, "kind": a.Kind, "filename": a.Filename,
		"relPath": a.RelPath, "durationMs": nullIntValue(a.DurationMs), "width": nullIntValue(a.Width),
		"height": nullIntValue(a.Height), "asr": cues, "meta": meta, "createdAt": a.CreatedAt,
	}
}

func nullIntValue(v sql.NullInt64) any {
	if !v.Valid {
		return nil
	}
	return v.Int64
}

func uniqueName(dir, fileName string) string {
	candidate := fileName
	ext := filepath.Ext(fileName)
	stem := strings.TrimSuffix(fileName, ext)
	for i := 2; ; i++ {
		if _, err := os.Stat(filepath.Join(dir, candidate)); os.IsNotExist(err) {
			return candidate
		}
		candidate = fmt.Sprintf("%s-%d%s", stem, i, ext)
	}
}
