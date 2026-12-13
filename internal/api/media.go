package api

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"mime/multipart"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"time"

	"mediadesk-go/internal/edit"
	"mediadesk-go/internal/store"
)

type MediaAsset struct {
	ID              string        `json:"id"`
	ProjectID       string        `json:"projectId"`
	Kind            string        `json:"kind"`
	Filename        string        `json:"filename"`
	RelPath         string        `json:"relPath"`
	DurationMs      *int64        `json:"durationMs"`
	Width           *int64        `json:"width"`
	Height          *int64        `json:"height"`
	ASR             []SubtitleCue `json:"asr"`
	SubtitleVersion string        `json:"subtitleVersion"`
	asrSnapshot     sql.NullString
	Meta            map[string]any `json:"meta"`
	CreatedAt       string         `json:"createdAt"`
}

type SubtitleCue struct {
	StartMs int64  `json:"startMs"`
	EndMs   int64  `json:"endMs"`
	Text    string `json:"text"`
}

func scanMediaAsset(row interface{ Scan(dest ...any) error }) (MediaAsset, error) {
	var a MediaAsset
	var duration, width, height sql.NullInt64
	var asrRaw, metaRaw sql.NullString
	err := row.Scan(&a.ID, &a.ProjectID, &a.Kind, &a.Filename, &a.RelPath,
		&duration, &width, &height, &asrRaw, &metaRaw, &a.CreatedAt)
	if err != nil {
		return a, err
	}
	a.DurationMs = scanNullableInt(duration)
	a.Width = scanNullableInt(width)
	a.Height = scanNullableInt(height)
	a.Meta = map[string]any{}
	if metaRaw.Valid {
		_ = json.Unmarshal([]byte(metaRaw.String), &a.Meta)
	}
	if asrRaw.Valid && strings.TrimSpace(asrRaw.String) != "" {
		var holder struct {
			Cues []SubtitleCue `json:"cues"`
		}
		if json.Unmarshal([]byte(asrRaw.String), &holder) == nil {
			a.ASR = holder.Cues
		}
	}
	a.asrSnapshot = asrRaw
	a.SubtitleVersion = subtitleVersion(asrRaw)
	return a, nil
}

const mediaAssetColumns = `id, project_id, kind, filename, rel_path, duration_ms, width, height, asr_json, meta_json, created_at`

func (s *Server) getAsset(id string) (MediaAsset, error) {
	return scanMediaAsset(s.Store.DB.QueryRow(
		`SELECT `+mediaAssetColumns+` FROM media_assets WHERE id = ?`, id))
}

func (s *Server) assetAbsolutePath(asset MediaAsset) (string, error) {
	project, err := s.getProject(asset.ProjectID)
	if err != nil {
		return "", err
	}
	dir, err := s.projectDir(project.FolderRelPath)
	if err != nil {
		return "", err
	}
	return filepath.Join(dir, filepath.FromSlash(asset.RelPath)), nil
}

func mediaKindOf(filename string) string {
	ext := strings.ToLower(filepath.Ext(filename))
	switch ext {
	case ".mp4", ".mov", ".mkv", ".webm", ".avi", ".m4v":
		return "video"
	case ".mp3", ".wav", ".ogg", ".opus", ".m4a", ".flac":
		return "audio"
	case ".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp":
		return "image"
	case ".srt", ".vtt", ".ass":
		return "subtitle"
	default:
		return ""
	}
}

func detectTools() (ffmpegPath, ffprobePath string) {
	// Resolve exactly the same per-process overrides as the editing engine.
	ffmpegPath, _ = localToolPath(edit.FindFFmpeg())
	ffprobePath, _ = localToolPath(edit.FindFFprobe())
	return
}

func (s *Server) configuredYtdlpPath() string {
	var v string
	if ok, _ := s.Store.GetSetting("tools.ytdlp.custom", &v); ok {
		return v
	}
	// also accept object form {path}
	var obj map[string]any
	if ok, _ := s.Store.GetSetting("tools.ytdlp.custom", &obj); ok && obj != nil {
		if p, ok := obj["path"].(string); ok {
			return p
		}
	}
	return ""
}

func (s *Server) toolsStatus() map[string]any {
	ffmpegPath, ffprobePath := detectTools()
	detectedYtdlp := ""
	if p, err := exec.LookPath("yt-dlp"); err == nil {
		detectedYtdlp = p
	}
	configuredYtdlp := s.configuredYtdlpPath()
	ytdlpPath := detectedYtdlp
	if configuredYtdlp != "" {
		if p, err := localToolPath(configuredYtdlp); err == nil {
			ytdlpPath = p
		}
	}
	tools := map[string]any{
		"ffmpegPath":          nilIfEmpty(ffmpegPath),
		"ffprobePath":         nilIfEmpty(ffprobePath),
		"ytdlpPath":           nilIfEmpty(ytdlpPath),
		"detectedYtdlpPath":   nilIfEmpty(detectedYtdlp),
		"configuredYtdlpPath": nilIfEmpty(configuredYtdlp),
	}
	return map[string]any{"tools": tools, "asr": s.asrInfo()}
}

func homeDirPath() string {
	home, _ := os.UserHomeDir()
	return home
}

func nilIfEmpty(s string) any {
	if s == "" {
		return nil
	}
	return s
}

func (s *Server) handleMediaToolsStatus(w http.ResponseWriter) {
	writeOK(w, s.toolsStatus())
}

func (s *Server) handleMediaRefreshTools(w http.ResponseWriter) {
	writeOK(w, s.toolsStatus())
}

func probeMediaFile(path, ffprobePath string) (durationMs, width, height *int64, meta map[string]any) {
	meta = map[string]any{"probed": false}
	if ffprobePath == "" {
		return nil, nil, nil, meta
	}
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	out, err := exec.CommandContext(ctx, ffprobePath, "-v", "quiet", "-print_format", "json",
		"-show_format", "-show_streams", path).Output()
	if err != nil {
		return nil, nil, nil, meta
	}
	var parsed struct {
		Streams []struct {
			Width     *int64 `json:"width"`
			Height    *int64 `json:"height"`
			CodecType string `json:"codec_type"`
			// ffprobe emits duration as a JSON string ("8.000000") in most
			// builds, but some return a number; accept both.
			Duration any `json:"duration"`
		} `json:"streams"`
		Format struct {
			Duration any `json:"duration"`
		} `json:"format"`
	}
	if json.Unmarshal(out, &parsed) != nil {
		return nil, nil, nil, meta
	}
	meta["probed"] = true
	durSeconds := jsonSeconds(parsed.Format.Duration)
	for _, st := range parsed.Streams {
		if st.Width != nil && width == nil {
			width = st.Width
		}
		if st.Height != nil && height == nil {
			height = st.Height
		}
		if durSeconds == 0 {
			durSeconds = jsonSeconds(st.Duration)
		}
	}
	if durSeconds > 0 {
		ms := int64(durSeconds * 1000)
		durationMs = &ms
	}
	return durationMs, width, height, meta
}

// jsonSeconds accepts ffprobe's string-or-number duration representation.
func jsonSeconds(v any) float64 {
	switch value := v.(type) {
	case float64:
		return value
	case string:
		parsed, err := strconv.ParseFloat(value, 64)
		if err == nil {
			return parsed
		}
	}
	return 0
}

func (s *Server) handleMediaList(w http.ResponseWriter, args []json.RawMessage) {
	projectID := strField(argObject(args, 0), "projectId")
	if projectID == "" {
		projectID = argString(args, 0)
	}
	rows, err := s.Store.DB.Query(
		`SELECT `+mediaAssetColumns+` FROM media_assets WHERE project_id = ? ORDER BY created_at`, projectID)
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	defer rows.Close()
	out := []MediaAsset{}
	for rows.Next() {
		a, err := scanMediaAsset(rows)
		if err != nil {
			s.writeErr(w, "ERR_DB", err.Error())
			return
		}
		out = append(out, a)
	}
	writeOK(w, out)
}

func (s *Server) handleMediaImport(w http.ResponseWriter, args []json.RawMessage) {
	projectID := argString(args, 0)
	if projectID == "" {
		projectID = strField(argObject(args, 0), "projectId")
	}
	var paths []string
	if len(args) > 1 {
		_ = json.Unmarshal(args[1], &paths)
	}
	if len(paths) == 0 {
		if obj := argObject(args, 0); obj != nil {
			if raw, ok := obj["paths"].([]any); ok {
				for _, v := range raw {
					if str, ok := v.(string); ok {
						paths = append(paths, str)
					}
				}
			}
			if projectID == "" {
				projectID = strField(obj, "projectId")
			}
		}
	}
	if len(paths) == 0 {
		s.writeErr(w, "ERR_UNSUPPORTED", "系统文件选择对话框将在发布里程碑接入；当前可通过 paths 参数传入文件绝对路径数组。")
		return
	}
	project, err := s.getProject(projectID)
	if err != nil {
		s.writeErr(w, "ERR_NOT_FOUND", "项目不存在。")
		return
	}
	dir, err := s.projectDir(project.FolderRelPath)
	if err != nil {
		s.writeErr(w, "ERR_IO", err.Error())
		return
	}
	mediaDir := filepath.Join(dir, "media")
	_ = os.MkdirAll(mediaDir, 0o755)
	_, ffprobePath := detectTools()
	assets := []MediaAsset{}
	warnings := []string{}
	for _, sourcePath := range paths {
		fileName := filepath.Base(sourcePath)
		kind := mediaKindOf(fileName)
		if kind == "" {
			warnings = append(warnings, fmt.Sprintf("%s：不支持的文件类型，已跳过。", fileName))
			continue
		}
		if !filepath.IsAbs(sourcePath) {
			warnings = append(warnings, fmt.Sprintf("%s：请使用完整文件路径。", fileName))
			continue
		}
		info, err := os.Stat(sourcePath)
		if err != nil || !info.Mode().IsRegular() {
			warnings = append(warnings, fmt.Sprintf("%s：文件不存在或无法读取。", fileName))
			continue
		}
		if info.Size() > 2*1024*1024*1024 {
			warnings = append(warnings, fmt.Sprintf("%s：文件超过 2GB，已跳过。", fileName))
			continue
		}
		targetName, err := copyNewMedia(sourcePath, mediaDir, fileName)
		if err != nil {
			warnings = append(warnings, fmt.Sprintf("%s：复制失败（%v）。", fileName, err))
			continue
		}
		targetPath := filepath.Join(mediaDir, targetName)
		durationMs, width, height, meta := probeMediaFile(targetPath, ffprobePath)
		probed, _ := meta["probed"].(bool)
		meta["sourceExt"] = strings.ToLower(strings.TrimPrefix(filepath.Ext(fileName), "."))
		if !probed && (kind == "video" || kind == "audio") {
			meta["warning"] = "未探测时长"
			warnings = append(warnings, fmt.Sprintf("%s：未探测到时长（可选安装 FFmpeg/ffprobe 后重新导入）。", fileName))
		}
		metaJSON, _ := json.Marshal(meta)
		id := newUUID()
		now := store.NowISO()
		if _, err := s.Store.DB.Exec(
			`INSERT INTO media_assets (id, project_id, kind, filename, rel_path, duration_ms, width, height, asr_json, meta_json, created_at)
			 VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`,
			id, projectID, kind, targetName, "media/"+targetName, durationMs, width, height, string(metaJSON), now); err != nil {
			s.writeErr(w, "ERR_DB", err.Error())
			return
		}
		asset, _ := s.getAsset(id)
		assets = append(assets, asset)
	}
	writeOK(w, map[string]any{"assets": assets, "warnings": warnings})
}

// ---------- subtitles / ASR ----------

func srtTimestamp(ms int64) string {
	if ms < 0 {
		ms = 0
	}
	h := ms / 3600000
	m := (ms % 3600000) / 60000
	s := (ms % 60000) / 1000
	rem := ms % 1000
	return fmt.Sprintf("%02d:%02d:%02d,%03d", h, m, s, rem)
}

func cuesToSRT(cues []SubtitleCue) string {
	var b strings.Builder
	for i, cue := range cues {
		b.WriteString(fmt.Sprintf("%d\n%s --> %s\n%s\n\n", i+1, srtTimestamp(cue.StartMs), srtTimestamp(cue.EndMs), cue.Text))
	}
	return b.String()
}

func (s *Server) handleMediaSaveSubtitles(w http.ResponseWriter, args []json.RawMessage) {
	asset, ok := s.originalAsset(w, args)
	if !ok {
		return
	}
	var cues []SubtitleCue
	var payload []byte
	if raw, ok := argObject(args, 0)["cues"]; ok {
		payload, _ = json.Marshal(raw)
	} else if len(args) > 1 {
		payload = args[1]
	}
	if json.Unmarshal(payload, &cues) != nil {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "字幕格式无效，原稿未改变。")
		return
	}
	result, ok := s.commitSubtitles(w, asset, cues, "manual", "manual")
	if ok {
		writeOK(w, result)
	}
}

func (s *Server) handleMediaReadSrt(w http.ResponseWriter, args []json.RawMessage) {
	asset, err := s.getAsset(strField(argObject(args, 0), "assetId"))
	if err != nil {
		if id := argString(args, 0); id != "" {
			asset, err = s.getAsset(id)
		}
	}
	if err != nil {
		s.writeErr(w, "ERR_NOT_FOUND", "素材不存在。")
		return
	}
	writeOK(w, map[string]any{"srt": cuesToSRT(asset.ASR)})
}

func (s *Server) handleMediaExportSrt(w http.ResponseWriter, args []json.RawMessage) {
	asset, ok := s.originalAsset(w, args)
	if !ok {
		return
	}
	if len(asset.ASR) == 0 {
		s.writeErr(w, "ERR_EMPTY_TRANSCRIPT", "此素材还没有已保存的原始字幕。")
		return
	}
	project, err := s.getProject(asset.ProjectID)
	if err != nil {
		s.writeErr(w, "ERR_NOT_FOUND", "找不到当前项目。")
		return
	}
	dir, err := s.projectDir(project.FolderRelPath)
	if err != nil {
		s.writeErr(w, "ERR_IO", "无法打开当前项目。")
		return
	}
	stem := strings.TrimSuffix(asset.Filename, filepath.Ext(asset.Filename))
	output, err := reserveMediaFile(filepath.Join(dir, "media"), stem+".srt")
	if err != nil {
		s.writeErr(w, "ERR_IO", "无法在项目素材目录创建新的 SRT 文件。")
		return
	}
	content := cuesToSRT(asset.ASR)
	_, writeErr := output.WriteString(content)
	closeErr := output.Close()
	if writeErr != nil || closeErr != nil {
		_ = os.Remove(output.Name())
		s.writeErr(w, "ERR_IO", "原始字幕导出未完成，请检查磁盘空间。")
		return
	}
	name := filepath.Base(output.Name())
	writeOK(w, map[string]any{"assetId": asset.ID, "projectId": asset.ProjectID, "relPath": "media/" + name, "fileName": name, "content": content})
}

func (s *Server) handleMediaReadImage(w http.ResponseWriter, args []json.RawMessage) {
	asset, err := s.getAsset(strField(argObject(args, 0), "assetId"))
	if err != nil {
		if id := argString(args, 0); id != "" {
			asset, err = s.getAsset(id)
		}
	}
	if err != nil {
		s.writeErr(w, "ERR_NOT_FOUND", "素材不存在。")
		return
	}
	if asset.Kind != "image" && asset.Kind != "cover" {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "该素材不是图片。")
		return
	}
	absPath, err := s.assetAbsolutePath(asset)
	if err != nil {
		s.writeErr(w, "ERR_IO", err.Error())
		return
	}
	info, err := os.Stat(absPath)
	if err != nil {
		s.writeErr(w, "ERR_IO", err.Error())
		return
	}
	if info.Size() > 20*1024*1024 {
		s.writeErr(w, "ERR_FILE_TOO_LARGE", "图片超过 20MB，无法预览。")
		return
	}
	data, err := os.ReadFile(absPath)
	if err != nil {
		s.writeErr(w, "ERR_IO", err.Error())
		return
	}
	mimeType := "image/jpeg"
	if strings.HasSuffix(strings.ToLower(asset.Filename), ".png") {
		mimeType = "image/png"
	}
	writeOK(w, map[string]any{
		"dataUrl":  "data:" + mimeType + ";base64," + base64.StdEncoding.EncodeToString(data),
		"mimeType": mimeType,
	})
}

func (s *Server) handleMediaSetCover(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	assetID := strField(obj, "assetId")
	asset, err := s.getAsset(assetID)
	if err != nil {
		s.writeErr(w, "ERR_NOT_FOUND", "素材不存在。")
		return
	}
	if _, err := s.Store.DB.Exec(`UPDATE media_assets SET kind = 'cover' WHERE id = ?`, assetID); err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	asset.Kind = "cover"
	writeOK(w, asset)
}

func (s *Server) handleMediaTranscribe(w http.ResponseWriter, args []json.RawMessage) {
	asset, ok := s.originalAsset(w, args)
	if !ok {
		return
	}
	assetID := asset.ID
	absPath, err := s.assetAbsolutePath(asset)
	if err != nil {
		s.writeErr(w, "ERR_IO", err.Error())
		return
	}
	settings := s.asrConfig()
	mode, _ := settings["mode"].(string)
	if mode == "" {
		mode = "whisper"
	}
	baseURL, _ := settings["baseUrl"].(string)
	model, _ := settings["model"].(string)
	apiKey := ""
	if mode == "deepseek" {
		apiKey = s.Secrets.KeyOf("deepseek")
	} else {
		apiKey = s.Secrets.KeyOf("asr-whisper")
		if apiKey == "" {
			apiKey = s.Secrets.KeyOf("openai")
		}
	}
	if strings.TrimSpace(apiKey) == "" {
		if mode == "deepseek" {
			s.writeErr(w, "ERR_PROVIDER_AUTH", "语音转写需要 DeepSeek API Key，请先在设置页配置 DeepSeek。")
		} else {
			s.writeErr(w, "ERR_PROVIDER_AUTH", "语音转写需要 Whisper 兼容接口的 API Key，请先在设置页配置语音转写密钥。")
		}
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Minute)
	defer cancel()
	key := transcriptionKey{s, assetID}
	job := &transcription{requestID: strField(argObject(args, 0), "requestId"), cancel: cancel}
	if _, running := transcribeCancels.LoadOrStore(key, job); running {
		s.writeErr(w, "ERR_ASR_BUSY", "此素材正在转写，结束后再试。")
		return
	}
	defer transcribeCancels.CompareAndDelete(key, job)
	ffmpegPath, _ := detectTools()
	uploadPath := absPath
	tmpDir, err := os.MkdirTemp("", "mediadesk-asr-*")
	if err != nil {
		s.writeErr(w, "ERR_IO", "无法创建转写临时目录。")
		return
	}
	defer os.RemoveAll(tmpDir)
	if mode == "deepseek" {
		ext := strings.ToLower(filepath.Ext(absPath))
		info, _ := os.Stat(absPath)
		if ext != ".wav" && ext != ".ogg" && ext != ".opus" {
			if ffmpegPath == "" {
				s.writeErr(w, "ERR_UNSUPPORTED", "DeepSeek 转写需要 FFmpeg 将音频转为 WAV，请先安装 FFmpeg。")
				return
			}
			converted := filepath.Join(tmpDir, "deepseek-input.wav")
			conversion, stopConversion := context.WithTimeout(ctx, 5*time.Minute)
			defer stopConversion()
			cmd := exec.CommandContext(conversion, ffmpegPath, "-y", "-i", absPath, "-vn", "-ac", "1", "-ar", "16000", converted)
			if out, err := cmd.CombinedOutput(); err != nil {
				if ctx.Err() != nil {
					s.writeErr(w, "ERR_CANCELLED", "转写已停止，未替换字幕。")
					return
				}
				s.writeErr(w, "ERR_PROVIDER_REQUEST", fmt.Sprintf("音频转换失败: %s", string(out)))
				return
			}
			uploadPath = converted
		}
		if info, _ := os.Stat(uploadPath); info != nil && info.Size() > 8*1024*1024 {
			s.writeErr(w, "ERR_FILE_TOO_LARGE", "音频超过 DeepSeek 转写 8MB 上限。")
			return
		}
		if asset.DurationMs != nil && *asset.DurationMs > 120000 {
			s.writeErr(w, "ERR_FILE_TOO_LARGE", "DeepSeek 语音转写单次上限 120 秒，请先切成短音频再转写。")
			return
		}
		_ = info
	}
	var buf bytes.Buffer
	mw := multipart.NewWriter(&buf)
	fileWriter, _ := mw.CreateFormFile("file", filepath.Base(uploadPath))
	data, err := os.ReadFile(uploadPath)
	if err != nil {
		s.writeErr(w, "ERR_IO", err.Error())
		return
	}
	_, _ = fileWriter.Write(data)
	_ = mw.WriteField("model", model)
	_ = mw.WriteField("response_format", "verbose_json")
	_ = mw.Close()
	endpoint := strings.TrimRight(baseURL, "/") + "/v1/audio/transcriptions"
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, &buf)
	if err != nil {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "转写服务地址无效，请核对设置。")
		return
	}
	req.Header.Set("content-type", mw.FormDataContentType())
	req.Header.Set("authorization", "Bearer "+apiKey)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		if ctx.Err() != nil {
			s.writeErr(w, "ERR_CANCELLED", "转写已停止，未替换字幕。")
			return
		}
		s.writeErr(w, "ERR_PROVIDER_REQUEST", "语音转写请求失败: "+err.Error())
		return
	}
	defer resp.Body.Close()
	respBody, err := io.ReadAll(io.LimitReader(resp.Body, (16<<20)+1))
	if ctx.Err() != nil {
		s.writeErr(w, "ERR_CANCELLED", "转写已停止，未替换字幕。")
		return
	}
	if err != nil || len(respBody) > 16<<20 {
		s.writeErr(w, "ERR_PROVIDER_REQUEST", "未能读取完整转写结果，未替换字幕。")
		return
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		code := "ERR_PROVIDER_REQUEST"
		if resp.StatusCode == 401 || resp.StatusCode == 403 {
			code = "ERR_PROVIDER_AUTH"
		}
		s.writeErr(w, code, fmt.Sprintf("语音转写请求失败：HTTP %d", resp.StatusCode))
		return
	}
	var parsed struct {
		Text     string `json:"text"`
		Segments []struct {
			Start float64 `json:"start"`
			End   float64 `json:"end"`
			Text  string  `json:"text"`
		} `json:"segments"`
	}
	if json.Unmarshal(respBody, &parsed) != nil {
		s.writeErr(w, "ERR_PROVIDER_REQUEST", "语音转写返回了非 JSON 响应。")
		return
	}
	cues := []SubtitleCue{}
	for _, seg := range parsed.Segments {
		text := strings.TrimSpace(seg.Text)
		if text == "" {
			continue
		}
		cues = append(cues, SubtitleCue{
			StartMs: int64(seg.Start * 1000), EndMs: int64(seg.End * 1000), Text: text,
		})
	}
	timingMode := "provider"
	if len(cues) == 0 && strings.TrimSpace(parsed.Text) != "" {
		endMs := int64(0)
		if asset.DurationMs != nil {
			endMs = *asset.DurationMs
		}
		cues = []SubtitleCue{{StartMs: 0, EndMs: endMs, Text: strings.TrimSpace(parsed.Text)}}
		timingMode = "estimated"
	}
	// A stop request and the final commit must be mutually exclusive.
	job.mu.Lock()
	if ctx.Err() != nil {
		job.mu.Unlock()
		s.writeErr(w, "ERR_CANCELLED", "转写已停止，未替换字幕。")
		return
	}
	job.committing = true
	job.mu.Unlock()
	updated, ok := s.commitSubtitles(w, asset, cues, mode, timingMode)
	if !ok {
		return
	}
	writeOK(w, map[string]any{
		"asset": updated, "cues": cues,
		"provider": mode, "timingMode": timingMode,
	})
}

func (s *Server) handleMediaOpenPath(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	projectID := strField(obj, "projectId")
	if projectID == "" {
		projectID = argString(args, 0)
	}
	relPath := strField(obj, "relPath")
	if relPath == "" {
		relPath = argString(args, 1)
	}
	project, err := s.getProject(projectID)
	if err != nil {
		s.writeErr(w, "ERR_NOT_FOUND", "项目不存在。")
		return
	}
	dir, err := s.projectDir(project.FolderRelPath)
	if err != nil {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", err.Error())
		return
	}
	target := filepath.Clean(filepath.Join(dir, filepath.FromSlash(relPath)))
	base := filepath.Clean(dir)
	if target != base && !strings.HasPrefix(target, base+string(filepath.Separator)) {
		s.writeErr(w, "ERR_PATH_TRAVERSAL", "路径超出项目目录。")
		return
	}
	var cmdName string
	var cmdArgs []string
	switch runtime.GOOS {
	case "darwin":
		cmdName, cmdArgs = "open", []string{target}
	case "windows":
		cmdName, cmdArgs = "explorer.exe", []string{target}
	default:
		cmdName, cmdArgs = "xdg-open", []string{target}
	}
	if err := exec.Command(cmdName, cmdArgs...).Start(); err != nil {
		s.writeErr(w, "ERR_IO", err.Error())
		return
	}
	writeOK(w, map[string]any{"opened": true})
}
