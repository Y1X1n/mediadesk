package api

import (
	"context"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
	"time"
)

// ---------- maitian publish.json v1 format (upstream publish-format.ts port) ----------

type PublishProjectBuildInput struct {
	ID          string
	Name        string
	Script      string
	Tags        []string
	Video       *string
	DurationSec *int
	Subtitle    *string
	Schedule    *string
	Covers      map[string]*string // keys: 3x4, 4x3, 16x9
}

type maitianCovers struct {
	Cover3x4  *string `json:"3x4,omitempty"`
	Cover4x3  *string `json:"4x3,omitempty"`
	Cover16x9 *string `json:"16x9,omitempty"`
}

type maitianPublishJSON struct {
	Version      int            `json:"version"`
	ID           string         `json:"id"`
	Name         string         `json:"name"`
	SourceBackup string         `json:"source_backup"`
	Video        *string        `json:"video"`
	DurationSec  *int           `json:"durationSec,omitempty"`
	Subtitle     *string        `json:"subtitle"`
	RequiredTags []string       `json:"requiredTags"`
	Schedule     *string        `json:"schedule,omitempty"`
	Covers       maitianCovers  `json:"covers"`
	Platforms    map[string]any `json:"platforms"`
}

// normalizeSchedule 把 "2026-12-10 18:00" 规范为麦田 v1 的 +08:00 ISO 字符串。
func normalizeSchedule(raw *string) *string {
	if raw == nil {
		return nil
	}
	value := strings.TrimSpace(*raw)
	if value == "" {
		return nil
	}
	compact := regexp.MustCompile(`^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})$`).FindStringSubmatch(value)
	if compact != nil {
		out := fmt.Sprintf("%s-%s-%sT%s:%s:00+08:00", compact[1], compact[2], compact[3], compact[4], compact[5])
		return &out
	}
	layouts := []string{time.RFC3339, "2006-01-02 15:04:05", "2006-01-02 15:04", "2006/01/02 15:04", "2006/01/02 15:04:05", time.RFC1123, time.RFC1123Z, "2006-01-02T15:04:05", "2006-01-02T15:04"}
	parsedOK := false
	for _, layout := range layouts {
		if _, err := time.Parse(layout, value); err == nil {
			parsedOK = true
			break
		}
	}
	if !parsedOK {
		return nil
	}
	// 已带时区或可被 Date.parse 的非规范写法：原样返回（与上游一致）
	return &value
}

func dedupePublishTags(tags []string) []string {
	seen := map[string]bool{}
	out := []string{}
	for _, tag := range tags {
		cleaned := strings.TrimSpace(strings.TrimPrefix(strings.TrimSpace(tag), "#"))
		if cleaned == "" || seen[cleaned] {
			continue
		}
		seen[cleaned] = true
		out = append(out, cleaned)
	}
	return out
}

func coverArray(covers map[string]*string, keys ...string) []string {
	out := []string{}
	for _, key := range keys {
		value := covers[key]
		if value == nil {
			continue
		}
		found := false
		for _, existing := range out {
			if existing == *value {
				found = true
			}
		}
		if !found {
			out = append(out, *value)
		}
	}
	return out
}

func truncateRunesStr(s string, max int) string {
	r := []rune(s)
	if len(r) > max {
		return string(r[:max])
	}
	return s
}

// buildPublishJSON 是麦田兼容 publish.json v1：字段名、六平台对象与封面优先级严格对齐。
func buildPublishJSON(input PublishProjectBuildInput) maitianPublishJSON {
	tags := dedupePublishTags(input.Tags)
	body := strings.TrimSpace(input.Script)
	desc := truncateRunesStr(body, 1000)
	shortTitle := truncateRunesStr(input.Name, 16)
	var topCovers maitianCovers
	topCovers.Cover3x4 = input.Covers["3x4"]
	topCovers.Cover4x3 = input.Covers["4x3"]
	topCovers.Cover16x9 = input.Covers["16x9"]
	xText := input.Name + "\n\n" + truncateRunesStr(body, 180)
	if len(tags) > 0 {
		hashtags := []string{}
		for _, tag := range tags {
			hashtags = append(hashtags, "#"+tag)
		}
		xText += "\n\n" + strings.Join(hashtags, " ")
	}
	return maitianPublishJSON{
		Version: 1, ID: input.ID, Name: input.Name, SourceBackup: "发布素材.md",
		Video: input.Video, DurationSec: input.DurationSec, Subtitle: input.Subtitle,
		RequiredTags: tags, Schedule: input.Schedule, Covers: topCovers,
		Platforms: map[string]any{
			"bilibili": map[string]any{"covers": coverArray(input.Covers, "16x9"), "title": input.Name, "desc": desc, "tags": tags},
			"xhs":      map[string]any{"covers": coverArray(input.Covers, "3x4"), "title": input.Name, "body": body, "topics": tags},
			"douyin":   map[string]any{"covers": coverArray(input.Covers, "4x3", "3x4"), "title": input.Name, "body": body, "topics": tags},
			"channels": map[string]any{"covers": coverArray(input.Covers, "4x3", "3x4"), "shortTitle": shortTitle, "body": body, "topics": tags},
			"youtube":  map[string]any{"covers": coverArray(input.Covers, "16x9"), "title": input.Name, "desc": desc, "tags": tags},
			"x":        map[string]any{"covers": []string{}, "text": xText},
		},
	}
}

func buildPublishMarkdown(input PublishProjectBuildInput) string {
	tags := dedupePublishTags(input.Tags)
	tagText := ""
	if len(tags) > 0 {
		parts := []string{}
		for _, tag := range tags {
			parts = append(parts, "#"+tag)
		}
		tagText = strings.Join(parts, " ")
	}
	video := "未提供"
	if input.Video != nil {
		video = *input.Video
	}
	subtitle := "未提供"
	if input.Subtitle != nil {
		subtitle = *input.Subtitle
	}
	schedule := "不定时"
	if input.Schedule != nil {
		schedule = *input.Schedule
	}
	tagsOrNone := tagText
	if tagsOrNone == "" {
		tagsOrNone = "无"
	}
	coverOr := func(key string) string {
		if v := input.Covers[key]; v != nil {
			return *v
		}
		return "未提供"
	}
	douyinCover := coverOr("4x3")
	if input.Covers["4x3"] == nil && input.Covers["3x4"] != nil {
		douyinCover = *input.Covers["3x4"]
	}
	script := strings.TrimSpace(input.Script)
	lines := []string{
		"# " + input.Name,
		"",
		"## 一、发布信息",
		"- 成片：" + video,
		"- 字幕：" + subtitle,
		"- 定时发布：" + schedule,
		"- 必需标签：" + tagsOrNone,
		"",
		"## 二、通用文案",
		"```",
		script,
		"```",
		"",
		"## 三、B站",
		"标题：" + input.Name,
		"",
		"简介：",
		truncateRunesStr(script, 1000),
		"",
		"标签：" + tagsOrNone,
		"封面：" + coverOr("16x9"),
		"",
		"## 四、小红书",
		"标题：" + input.Name,
		"",
		"正文：",
		script,
		"",
		"话题：" + tagsOrNone,
		"封面：" + coverOr("3x4"),
		"",
		"## 五、抖音",
		"标题：" + input.Name,
		"",
		"正文：",
		script,
		"",
		"话题：" + tagsOrNone,
		"封面：" + douyinCover,
		"",
		"## 六、视频号",
		"短标题：" + truncateRunesStr(input.Name, 16),
		"",
		"正文：",
		script,
		"",
		"话题：" + tagsOrNone,
		"封面：" + douyinCover,
		"",
		"## 七、YouTube",
		"Title：" + input.Name,
		"",
		"Description：",
		truncateRunesStr(script, 1000),
		"",
		"Tags：" + tagsOrNone,
		"Cover：" + coverOr("16x9"),
		"",
		"## 八、X",
		input.Name,
		"",
		truncateRunesStr(script, 180),
		"",
		tagText,
		"",
	}
	return strings.Join(lines, "\n")
}

// ---------- MP4 faststart (upstream faststart.ts port) ----------

type FaststartCheck struct {
	AtomOrder      []string `json:"atomOrder"`
	MoovBeforeMdat bool     `json:"moovBeforeMdat"`
	IsFaststart    bool     `json:"isFaststart"`
}

func isPrintableBoxType(s string) bool {
	if len(s) != 4 {
		return false
	}
	for _, r := range s {
		if r < 0x20 || r > 0x7e {
			return false
		}
	}
	return true
}

// analyzeMp4Atoms 纯函数：解析 MP4 box 顺序，判断 moov 是否位于 mdat 之前（faststart）。
func analyzeMp4Atoms(buffer []byte) FaststartCheck {
	atomOrder := []string{}
	offset := 0
	for guard := 0; offset+8 <= len(buffer) && guard < 1000; guard++ {
		size32 := binary.BigEndian.Uint32(buffer[offset : offset+4])
		boxType := string(buffer[offset+4 : offset+8])
		if !isPrintableBoxType(boxType) {
			break
		}
		atomOrder = append(atomOrder, boxType)
		var boxSize int
		headerSize := 8
		if size32 == 1 {
			if offset+16 > len(buffer) {
				break
			}
			size64 := binary.BigEndian.Uint64(buffer[offset+8 : offset+16])
			if size64 > uint64(^uint(0)>>1) {
				break
			}
			boxSize = int(size64)
			headerSize = 16
		} else if size32 == 0 {
			boxSize = len(buffer) - offset
		} else {
			boxSize = int(size32)
		}
		if boxSize < headerSize || offset+boxSize > len(buffer) {
			break
		}
		offset += boxSize
	}
	moovIdx, mdatIdx := -1, -1
	for i, name := range atomOrder {
		if name == "moov" && moovIdx < 0 {
			moovIdx = i
		}
		if name == "mdat" && mdatIdx < 0 {
			mdatIdx = i
		}
	}
	before := moovIdx >= 0 && mdatIdx >= 0 && moovIdx < mdatIdx
	return FaststartCheck{AtomOrder: atomOrder, MoovBeforeMdat: before, IsFaststart: before}
}

// checkFaststartFile 流式读取 MP4 顶层 box 头，避免把大视频整个读进内存。
func checkFaststartFile(filePath string) (*FaststartCheck, error) {
	info, err := os.Stat(filePath)
	if err != nil {
		return nil, err
	}
	f, err := os.Open(filePath)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	atomOrder := []string{}
	var position int64 = 0
	for guard := 0; position+8 <= info.Size() && guard < 1000; guard++ {
		header := make([]byte, 16)
		n, err := f.ReadAt(header, position)
		if err != nil && err != io.EOF {
			return nil, err
		}
		if n < 8 {
			break
		}
		size32 := binary.BigEndian.Uint32(header[0:4])
		boxType := string(header[4:8])
		if !isPrintableBoxType(boxType) {
			break
		}
		atomOrder = append(atomOrder, boxType)
		var boxSize int64
		headerSize := int64(8)
		if size32 == 1 {
			if n < 16 {
				break
			}
			boxSize = int64(binary.BigEndian.Uint64(header[8:16]))
			headerSize = 16
		} else if size32 == 0 {
			boxSize = info.Size() - position
		} else {
			boxSize = int64(size32)
		}
		if boxSize < headerSize {
			break
		}
		position += boxSize
	}
	moovIdx, mdatIdx := -1, -1
	for i, name := range atomOrder {
		if name == "moov" && moovIdx < 0 {
			moovIdx = i
		}
		if name == "mdat" && mdatIdx < 0 {
			mdatIdx = i
		}
	}
	before := moovIdx >= 0 && mdatIdx >= 0 && moovIdx < mdatIdx
	return &FaststartCheck{AtomOrder: atomOrder, MoovBeforeMdat: before, IsFaststart: before}, nil
}

// ---------- export / fix handlers ----------

func atomicWriteFileBytes(path string, data []byte) error {
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, data, 0o644); err != nil {
		return err
	}
	return os.Rename(tmp, path)
}

func copyFileBytes(src, dst string) error {
	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer in.Close()
	tmp := dst + ".tmp"
	out, err := os.Create(tmp)
	if err != nil {
		return err
	}
	if _, err := io.Copy(out, in); err != nil {
		out.Close()
		return err
	}
	if err := out.Close(); err != nil {
		return err
	}
	return os.Rename(tmp, dst)
}

func (s *Server) listProjectAssets(projectID string) ([]MediaAsset, error) {
	rows, err := s.Store.DB.Query(
		`SELECT `+mediaAssetColumns+` FROM media_assets WHERE project_id = ? ORDER BY created_at`, projectID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []MediaAsset{}
	for rows.Next() {
		a, err := scanMediaAsset(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, a)
	}
	return out, rows.Err()
}

func runFFmpegRemux(ctx context.Context, ffmpegPath, input, output string) error {
	cmd := exec.CommandContext(ctx, ffmpegPath, "-y", "-i", input, "-c", "copy", "-movflags", "+faststart", output)
	out, err := cmd.CombinedOutput()
	if err != nil {
		return fmt.Errorf("ffmpeg 封装为 mp4 失败：%s", strings.TrimSpace(string(out)))
	}
	return nil
}

func runFFmpegFrame(ctx context.Context, ffmpegPath, input, output string, width, height int) error {
	vf := fmt.Sprintf("scale=%d:%d:force_original_aspect_ratio=increase,crop=%d:%d", width, height, width, height)
	cmd := exec.CommandContext(ctx, ffmpegPath, "-y", "-ss", "1", "-i", input, "-frames:v", "1", "-vf", vf, output)
	out, err := cmd.CombinedOutput()
	if err != nil {
		return fmt.Errorf("%s", strings.TrimSpace(string(out)))
	}
	return nil
}

func (s *Server) handlePublishExportMaitian(w http.ResponseWriter, args []json.RawMessage) {
	ctx, cancel := context.WithTimeout(context.Background(), 300*time.Second)
	defer cancel()
	obj := argObject(args, 0)
	projectID := strField(obj, "projectId")
	project, err := s.getProject(projectID)
	if err != nil {
		s.writeErr(w, "ERR_NOT_FOUND", "项目不存在。")
		return
	}
	assets, err := s.listProjectAssets(projectID)
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	var video *MediaAsset
	if videoAssetID := strField(obj, "videoAssetId"); videoAssetID != "" {
		if asset, err := s.getAsset(videoAssetID); err == nil {
			video = &asset
		}
	}
	if video == nil {
		for i := range assets {
			if assets[i].Kind == "video" {
				video = &assets[i]
				break
			}
		}
	}
	warnings := []string{}
	if video == nil {
		warnings = append(warnings, "项目未导入视频：publish.json 的 video 将为 null。")
	}
	scriptContent, _, _ := s.readScriptContent(project.FolderRelPath)
	if strings.TrimSpace(scriptContent) == "" {
		warnings = append(warnings, "主稿为空：发布文案将为空字符串，请先在创作台定稿。")
	}
	projectDir, err := s.projectDir(project.FolderRelPath)
	if err != nil {
		s.writeErr(w, "ERR_IO", err.Error())
		return
	}
	folderName := fmt.Sprintf("%s_%s", time.Now().Format("20060102_150405"), sanitizeSegment(project.Title, "publish"))
	relativeDir := "exports/" + folderName
	absoluteDir := filepath.Join(projectDir, "exports", folderName)
	coversDir := filepath.Join(absoluteDir, "封面")
	if err := os.MkdirAll(coversDir, 0o755); err != nil {
		s.writeErr(w, "ERR_IO", err.Error())
		return
	}
	files := []string{}
	ffmpegPath, _ := detectTools()

	var videoRel *string
	var copiedVideoPath string
	if video != nil {
		source, err := s.assetAbsolutePath(*video)
		if err != nil {
			s.writeErr(w, "ERR_IO", err.Error())
			return
		}
		sourceExt := strings.ToLower(filepath.Ext(video.Filename))
		switch {
		case sourceExt == ".mp4":
			copiedVideoPath = filepath.Join(absoluteDir, "成片.mp4")
			if err := copyFileBytes(source, copiedVideoPath); err != nil {
				s.writeErr(w, "ERR_IO", err.Error())
				return
			}
		case ffmpegPath != "":
			copiedVideoPath = filepath.Join(absoluteDir, "成片.mp4")
			if err := runFFmpegRemux(ctx, ffmpegPath, source, copiedVideoPath); err != nil {
				s.writeErr(w, "ERR_IO", err.Error())
				return
			}
		default:
			copiedVideoPath = filepath.Join(absoluteDir, "成片"+sourceExt)
			if err := copyFileBytes(source, copiedVideoPath); err != nil {
				s.writeErr(w, "ERR_IO", err.Error())
				return
			}
			warnings = append(warnings, fmt.Sprintf("源视频不是 mp4 且未检测到 ffmpeg：已保留 %s。", filepath.Base(copiedVideoPath)))
		}
		rel := "成片" + filepath.Ext(copiedVideoPath)
		videoRel = &rel
		files = append(files, rel)
	}

	covers := map[string]*string{"3x4": nil, "4x3": nil, "16x9": nil}
	if copiedVideoPath != "" && ffmpegPath != "" {
		targets := []struct {
			key    string
			name   string
			width  int
			height int
		}{
			{"3x4", "cover-3x4.png", 1080, 1440},
			{"4x3", "cover-4x3.png", 1440, 1080},
			{"16x9", "cover-16x9.jpg", 1280, 720},
		}
		for _, t := range targets {
			target := filepath.Join(coversDir, t.name)
			if err := runFFmpegFrame(ctx, ffmpegPath, copiedVideoPath, target, t.width, t.height); err != nil {
				warnings = append(warnings, fmt.Sprintf("生成 %s 失败：%s", t.name, err.Error()))
				continue
			}
			rel := "封面/" + t.name
			v := rel
			covers[t.key] = &v
			files = append(files, rel)
		}
	} else {
		coverAssets := []MediaAsset{}
		for _, asset := range assets {
			if asset.Kind == "cover" {
				coverAssets = append(coverAssets, asset)
			}
		}
		fallback := []struct {
			key string
			idx int
		}{{"3x4", 0}, {"4x3", 1}, {"16x9", 2}}
		for _, fb := range fallback {
			if len(coverAssets) == 0 {
				break
			}
			idx := fb.idx
			if idx > len(coverAssets)-1 {
				idx = len(coverAssets) - 1
			}
			asset := coverAssets[idx]
			source, err := s.assetAbsolutePath(asset)
			if err != nil {
				continue
			}
			sourceExt := strings.ToLower(filepath.Ext(asset.Filename))
			desired := ".png"
			if fb.key == "16x9" {
				desired = ".jpg"
			}
			name := fmt.Sprintf("cover-%s%s", fb.key, sourceExt)
			if sourceExt == desired {
				name = fmt.Sprintf("cover-%s%s", fb.key, desired)
			}
			target := filepath.Join(coversDir, name)
			if err := copyFileBytes(source, target); err != nil {
				continue
			}
			rel := "封面/" + name
			v := rel
			covers[fb.key] = &v
			files = append(files, rel)
		}
		if covers["3x4"] == nil && covers["4x3"] == nil && covers["16x9"] == nil {
			warnings = append(warnings, "未生成封面：未检测到 ffmpeg 且项目没有可用封面素材。")
		}
	}

	// subtitle SRT from video asset ASR, else any subtitle asset with cues
	var srtText *string
	candidates := []MediaAsset{}
	if video != nil {
		candidates = append(candidates, *video)
	}
	for _, asset := range assets {
		if asset.Kind == "subtitle" {
			candidates = append(candidates, asset)
		}
	}
	for _, candidate := range candidates {
		if len(candidate.ASR) > 0 {
			text := cuesToSRT(candidate.ASR)
			srtText = &text
			break
		}
	}
	if srtText != nil {
		if err := atomicWriteFileBytes(filepath.Join(absoluteDir, "字幕.srt"), []byte(*srtText)); err != nil {
			s.writeErr(w, "ERR_IO", err.Error())
			return
		}
		files = append(files, "字幕.srt")
	} else {
		warnings = append(warnings, "未找到逐字稿/字幕：字幕.srt 未导出。")
	}

	var durationSec *int
	if video != nil && video.DurationMs != nil {
		v := int(float64(*video.DurationMs)/1000 + 0.5)
		if v < 1 {
			v = 1
		}
		durationSec = &v
	}
	var schedule *string
	if rawSchedule, ok := obj["schedule"].(string); ok && strings.TrimSpace(rawSchedule) != "" {
		schedule = normalizeSchedule(&rawSchedule)
	}
	var subtitle *string
	if srtText != nil {
		v := "字幕.srt"
		subtitle = &v
	}
	input := PublishProjectBuildInput{
		ID: folderName, Name: project.Title, Script: scriptContent, Tags: project.Tags,
		Video: videoRel, DurationSec: durationSec, Subtitle: subtitle, Schedule: schedule, Covers: covers,
	}
	if err := atomicWriteFileBytes(filepath.Join(absoluteDir, "发布素材.md"), []byte(buildPublishMarkdown(input))); err != nil {
		s.writeErr(w, "ERR_IO", err.Error())
		return
	}
	files = append(files, "发布素材.md")
	publishJSON := buildPublishJSON(input)
	jsonBytes, _ := json.MarshalIndent(publishJSON, "", "  ")
	if err := atomicWriteFileBytes(filepath.Join(absoluteDir, "publish.json"), append(jsonBytes, '\n')); err != nil {
		s.writeErr(w, "ERR_IO", err.Error())
		return
	}
	files = append(files, "publish.json")

	var faststart *FaststartCheck
	var videoPathOut any
	if copiedVideoPath != "" {
		if check, err := checkFaststartFile(copiedVideoPath); err == nil {
			faststart = check
			if !check.IsFaststart {
				warnings = append(warnings, fmt.Sprintf("成片 faststart 检查失败：顶层 atom 顺序 %s；moov 位于 mdat 之后，建议一键无损修复。", strings.Join(check.AtomOrder, " → ")))
			}
		}
		rel, _ := filepath.Rel(projectDir, copiedVideoPath)
		videoPathOut = filepath.ToSlash(rel)
	}
	writeOK(w, map[string]any{
		"dirRelPath":  relativeDir,
		"absoluteDir": absoluteDir,
		"files":       files,
		"warnings":    warnings,
		"publishJson": publishJSON,
		"faststart":   faststart,
		"videoPath":   videoPathOut,
	})
}

func (s *Server) handlePublishFixFaststart(w http.ResponseWriter, args []json.RawMessage) {
	ctx, cancel := context.WithTimeout(context.Background(), 300*time.Second)
	defer cancel()
	obj := argObject(args, 0)
	projectID := strField(obj, "projectId")
	relPath := strField(obj, "relPath")
	project, err := s.getProject(projectID)
	if err != nil {
		s.writeErr(w, "ERR_NOT_FOUND", "项目不存在。")
		return
	}
	ffmpegPath, _ := detectTools()
	if ffmpegPath == "" {
		s.writeErr(w, "ERR_UNSUPPORTED", "未检测到 ffmpeg，无法修复 faststart。")
		return
	}
	projectDir, err := s.projectDir(project.FolderRelPath)
	if err != nil {
		s.writeErr(w, "ERR_IO", err.Error())
		return
	}
	clean := filepath.Clean(filepath.FromSlash(relPath))
	if strings.HasPrefix(clean, "..") || filepath.IsAbs(clean) {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "成片路径不合法。")
		return
	}
	input := filepath.Join(projectDir, clean)
	if _, err := os.Stat(input); err != nil {
		s.writeErr(w, "ERR_NOT_FOUND", "成片不存在："+relPath)
		return
	}
	output := filepath.Join(filepath.Dir(input), fmt.Sprintf("faststart-fixed-%d.mp4", time.Now().UnixMilli()))
	if err := runFFmpegRemux(ctx, ffmpegPath, input, output); err != nil {
		s.writeErr(w, "ERR_IO", err.Error())
		return
	}
	check, err := checkFaststartFile(output)
	if err != nil {
		s.writeErr(w, "ERR_IO", err.Error())
		return
	}
	if !check.IsFaststart {
		s.writeErr(w, "ERR_IO", "修复后仍未通过 faststart 检查："+strings.Join(check.AtomOrder, " → "))
		return
	}
	outRel, _ := filepath.Rel(projectDir, output)
	writeOK(w, map[string]any{
		"outputRelPath": filepath.ToSlash(outRel),
		"faststart":     check,
	})
}
