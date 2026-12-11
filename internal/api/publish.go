package api

import (
	"archive/zip"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"strings"

	"mediadesk-go/internal/store"
)

type platformDef struct {
	ID, Label, Style string
	TitleLimit       int
	SummaryLimit     int
}

var publishPlatforms = []platformDef{
	{"douyin", "抖音", "口语、强钩子、前三秒抓人，话题标签用 # 开头", 30, 500},
	{"channels", "微信视频号", "克制可信、强调价值与身份感，适合熟人社交传播", 30, 1000},
	{"xiaohongshu", "小红书", "真实体验感、分点清晰、适度情绪价值，少用硬广口气", 20, 1000},
	{"bilibili", "B 站", "信息密度高、有观点、可玩梗但不过度，尊重社区语感", 40, 2000},
	{"youtube", "YouTube", "清晰直接、SEO 友好，首句说明视频能解决什么问题", 80, 5000},
	{"custom", "自定义平台", "中性专业，保留原文核心信息", 60, 2000},
}

func (s *Server) handlePublishPlatforms(w http.ResponseWriter) {
	out := []map[string]any{}
	for _, p := range publishPlatforms {
		out = append(out, map[string]any{
			"id": p.ID, "label": p.Label, "titleLimit": p.TitleLimit,
			"summaryLimit": p.SummaryLimit, "style": p.Style,
		})
	}
	writeOK(w, out)
}

func truncateRunes(s string, max int) string {
	r := []rune(s)
	if len(r) > max {
		return string(r[:max])
	}
	return s
}

func (s *Server) handlePublishExportPlatform(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	projectID := strField(obj, "projectId")
	if projectID == "" {
		projectID = argString(args, 0)
	}
	platformID := strField(obj, "platform")
	if platformID == "" {
		platformID = argString(args, 1)
	}
	var platform *platformDef
	for i := range publishPlatforms {
		if publishPlatforms[i].ID == platformID {
			platform = &publishPlatforms[i]
		}
	}
	if platform == nil {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "未知目标平台："+platformID)
		return
	}
	project, err := s.getProject(projectID)
	if err != nil {
		s.writeErr(w, "ERR_NOT_FOUND", "项目不存在。")
		return
	}
	content, _, _ := s.readScriptContent(project.FolderRelPath)
	plain := stripMarkdownText(content)
	summary := truncateRunes(plain, platform.SummaryLimit)
	adaptation := map[string]any{
		"title":   truncateRunes(project.Title, platform.TitleLimit),
		"summary": summary, "tags": project.Tags,
		"coverSuggestion": "", "notes": platform.Style,
	}
	dir, err := s.projectDir(project.FolderRelPath)
	if err != nil {
		s.writeErr(w, "ERR_IO", err.Error())
		return
	}
	exportRel := fmt.Sprintf("exports/%s_%s", platform.ID, timestampName())
	exportDir := filepath.Join(dir, filepath.FromSlash(exportRel))
	if err := os.MkdirAll(exportDir, 0o755); err != nil {
		s.writeErr(w, "ERR_IO", err.Error())
		return
	}
	files := map[string][]byte{
		"title.txt":   []byte(fmt.Sprintf("%v\n", adaptation["title"])),
		"summary.txt": []byte(summary + "\n"),
	}
	adaptJSON, _ := json.MarshalIndent(adaptation, "", "  ")
	files["adaptation.json"] = append(adaptJSON, '\n')
	// cover: first image asset copied when present
	var coverRel string
	_ = s.Store.DB.QueryRow(
		`SELECT rel_path FROM media_assets WHERE project_id = ? AND kind IN ('image','cover') ORDER BY created_at LIMIT 1`,
		projectID).Scan(&coverRel)
	if coverRel != "" {
		if data, err := os.ReadFile(filepath.Join(dir, filepath.FromSlash(coverRel))); err == nil {
			files["cover"+filepath.Ext(coverRel)] = data
		}
	}
	manifestFiles := []map[string]any{}
	for name, data := range files {
		if err := os.WriteFile(filepath.Join(exportDir, name), data, 0o644); err != nil {
			s.writeErr(w, "ERR_IO", err.Error())
			return
		}
		sum := sha256.Sum256(data)
		manifestFiles = append(manifestFiles, map[string]any{
			"name": name, "bytes": len(data), "sha256": hex.EncodeToString(sum[:]),
		})
	}
	// deterministic order for checksum
	for i := 0; i < len(manifestFiles); i++ {
		for j := i + 1; j < len(manifestFiles); j++ {
			if manifestFiles[j]["name"].(string) < manifestFiles[i]["name"].(string) {
				manifestFiles[i], manifestFiles[j] = manifestFiles[j], manifestFiles[i]
			}
		}
	}
	checksumData := ""
	for _, f := range manifestFiles {
		checksumData += fmt.Sprintf("%s:%s\n", f["name"], f["sha256"])
	}
	checksumSum := sha256.Sum256([]byte(checksumData))
	manifest := map[string]any{
		"platform": platform.ID, "label": platform.Label,
		"generatedAt": store.NowISO(), "files": manifestFiles,
		"checksum": hex.EncodeToString(checksumSum[:]),
	}
	manifestJSON, _ := json.MarshalIndent(manifest, "", "  ")
	_ = os.WriteFile(filepath.Join(exportDir, "manifest.json"), append(manifestJSON, '\n'), 0o644)
	zipRelPath := exportRel + ".zip"
	zipFile, err := os.Create(filepath.Join(dir, filepath.FromSlash(zipRelPath)))
	if err != nil {
		s.writeErr(w, "ERR_IO", err.Error())
		return
	}
	zw := zip.NewWriter(zipFile)
	for name, data := range files {
		fw, _ := zw.Create(name)
		_, _ = fw.Write(data)
	}
	mfw, _ := zw.Create("manifest.json")
	_, _ = mfw.Write(append(manifestJSON, '\n'))
	_ = zw.Close()
	_ = zipFile.Close()

	recordID := newUUID()
	now := store.NowISO()
	if _, err := s.Store.DB.Exec(
		`INSERT INTO publish_records (id, project_id, platform, status, export_rel_path, external_id, published_url, published_at, metrics_json, review_notes, created_at, updated_at)
		 VALUES (?, ?, ?, 'exported', ?, NULL, NULL, NULL, '{}', '', ?, ?)`,
		recordID, projectID, platform.ID, exportRel, now, now); err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	writeOK(w, map[string]any{
		"recordId": recordID, "exportRelPath": exportRel, "zipRelPath": zipRelPath,
		"adaptation": adaptation, "manifest": manifest,
	})
}

func (s *Server) handlePublishPrepareVideo(w http.ResponseWriter, args []json.RawMessage) {
	projectID := ""
	if obj := argObject(args, 0); obj != nil {
		projectID = strField(obj, "projectId")
	}
	if projectID == "" {
		projectID = argString(args, 0)
	}
	if _, err := s.getProject(projectID); err != nil {
		s.writeErr(w, "ERR_NOT_FOUND", "项目不存在。")
		return
	}
	rows, err := s.Store.DB.Query(
		`SELECT id, filename, duration_ms FROM media_assets WHERE project_id = ? AND kind = 'video' ORDER BY created_at`, projectID)
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	defer rows.Close()
	videos := []map[string]any{}
	for rows.Next() {
		var id, filename string
		var duration sql.NullInt64
		if rows.Scan(&id, &filename, &duration) == nil {
			videos = append(videos, map[string]any{
				"assetId": id, "filename": filename, "durationMs": duration,
			})
		}
	}
	writeOK(w, map[string]any{
		"projectId": projectID, "ready": len(videos) > 0,
		"videos": videos, "videoAssets": videos, "assets": videos,
	})
}

// ---------- publish records ----------

type PublishRecord struct {
	ID            string          `json:"id"`
	ProjectID     string          `json:"projectId"`
	ProjectTitle  string          `json:"projectTitle"`
	Platform      string          `json:"platform"`
	Status        string          `json:"status"`
	ExportRelPath *string         `json:"exportRelPath"`
	ExternalID    *string         `json:"externalId"`
	PublishedURL  *string         `json:"publishedUrl"`
	PublishedAt   *string         `json:"publishedAt"`
	Metrics       json.RawMessage `json:"metrics"`
	ReviewNotes   string          `json:"reviewNotes"`
	CreatedAt     string          `json:"createdAt"`
	UpdatedAt     string          `json:"updatedAt"`
}

func scanPublishRecord(row interface{ Scan(dest ...any) error }) (PublishRecord, error) {
	var r PublishRecord
	var exportRel, externalID, publishedURL, publishedAt sql.NullString
	var metricsRaw string
	err := row.Scan(&r.ID, &r.ProjectID, &r.ProjectTitle, &r.Platform, &r.Status, &exportRel,
		&externalID, &publishedURL, &publishedAt, &metricsRaw, &r.ReviewNotes, &r.CreatedAt, &r.UpdatedAt)
	if err != nil {
		return r, err
	}
	r.ExportRelPath = scanNullableString(exportRel)
	r.ExternalID = scanNullableString(externalID)
	r.PublishedURL = scanNullableString(publishedURL)
	r.PublishedAt = scanNullableString(publishedAt)
	if strings.TrimSpace(metricsRaw) == "" {
		metricsRaw = "{}"
	}
	r.Metrics = json.RawMessage(metricsRaw)
	return r, nil
}

const publishRecordSelect = `pr.id, pr.project_id, p.title, pr.platform, pr.status, pr.export_rel_path,
	pr.external_id, pr.published_url, pr.published_at, pr.metrics_json, pr.review_notes, pr.created_at, pr.updated_at`

func (s *Server) getPublishRecord(id string) (PublishRecord, error) {
	return scanPublishRecord(s.Store.DB.QueryRow(
		`SELECT `+publishRecordSelect+` FROM publish_records pr LEFT JOIN projects p ON p.id = pr.project_id WHERE pr.id = ?`, id))
}

func (s *Server) handlePublishRecords(w http.ResponseWriter, args []json.RawMessage) {
	projectID := strField(argObject(args, 0), "projectId")
	var rows *sql.Rows
	var err error
	if projectID != "" {
		rows, err = s.Store.DB.Query(
			`SELECT `+publishRecordSelect+` FROM publish_records pr LEFT JOIN projects p ON p.id = pr.project_id WHERE pr.project_id = ? ORDER BY pr.updated_at DESC`, projectID)
	} else {
		rows, err = s.Store.DB.Query(
			`SELECT ` + publishRecordSelect + ` FROM publish_records pr LEFT JOIN projects p ON p.id = pr.project_id ORDER BY pr.updated_at DESC`)
	}
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	defer rows.Close()
	out := []PublishRecord{}
	for rows.Next() {
		r, err := scanPublishRecord(rows)
		if err != nil {
			s.writeErr(w, "ERR_DB", err.Error())
			return
		}
		out = append(out, r)
	}
	writeOK(w, out)
}

func (s *Server) handlePublishCreateRecord(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	projectID := strField(obj, "projectId")
	if _, err := s.getProject(projectID); err != nil {
		s.writeErr(w, "ERR_NOT_FOUND", "项目不存在。")
		return
	}
	status := strFieldDef(obj, "status", "exported")
	metrics := "{}"
	if raw, ok := obj["metrics"]; ok {
		data, _ := json.Marshal(raw)
		metrics = string(data)
	}
	now := store.NowISO()
	id := newUUID()
	if _, err := s.Store.DB.Exec(
		`INSERT INTO publish_records (id, project_id, platform, status, export_rel_path, external_id, published_url, published_at, metrics_json, review_notes, created_at, updated_at)
		 VALUES (?, ?, ?, ?, NULL, NULL, ?, ?, ?, ?, ?, ?)`,
		id, projectID, strField(obj, "platform"), status,
		optStringPtr(obj, "publishedUrl"), optStringPtr(obj, "publishedAt"), metrics,
		strField(obj, "reviewNotes"), now, now); err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	record, _ := s.getPublishRecord(id)
	writeOK(w, record)
}

func (s *Server) handlePublishUpdateRecord(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	id := strField(obj, "id")
	src := obj
	if s := argString(args, 0); s != "" {
		id = s
		if p := argObject(args, 1); p != nil {
			src = p
		}
	}
	current, err := s.getPublishRecord(id)
	if err != nil {
		s.writeErr(w, "ERR_NOT_FOUND", "发布记录不存在。")
		return
	}
	status := current.Status
	if v, ok := src["status"].(string); ok {
		status = v
	}
	publishedURL := current.PublishedURL
	if v, ok := src["publishedUrl"]; ok {
		if s2, ok := v.(string); ok {
			publishedURL = &s2
		} else if v == nil {
			publishedURL = nil
		}
	}
	publishedAt := current.PublishedAt
	if v, ok := src["publishedAt"]; ok {
		if s2, ok := v.(string); ok {
			publishedAt = &s2
		} else if v == nil {
			publishedAt = nil
		}
	}
	metrics := string(current.Metrics)
	if raw, ok := src["metrics"]; ok {
		data, _ := json.Marshal(raw)
		metrics = string(data)
	}
	notes := current.ReviewNotes
	if v, ok := src["reviewNotes"].(string); ok {
		notes = v
	}
	if _, err := s.Store.DB.Exec(
		`UPDATE publish_records SET status = ?, published_url = ?, published_at = ?, metrics_json = ?, review_notes = ?, updated_at = ? WHERE id = ?`,
		status, publishedURL, publishedAt, metrics, notes, store.NowISO(), id); err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	record, _ := s.getPublishRecord(id)
	writeOK(w, record)
}

func (s *Server) handlePublishConfirm(w http.ResponseWriter, args []json.RawMessage) {
	obj := argObject(args, 0)
	id := strField(obj, "id")
	src := obj
	if s := argString(args, 0); s != "" {
		id = s
		if p := argObject(args, 1); p != nil {
			src = p
		}
	}
	current, err := s.getPublishRecord(id)
	if err != nil {
		s.writeErr(w, "ERR_NOT_FOUND", "发布记录不存在。")
		return
	}
	// confirm = mark published with the supplied url/metrics/notes when present
	patch := map[string]any{"status": "published"}
	for _, key := range []string{"publishedUrl", "publishedAt", "metrics", "reviewNotes", "externalId"} {
		if v, ok := src[key]; ok {
			patch[key] = v
		}
	}
	merged := map[string]any{"id": id}
	for k, v := range patch {
		merged[k] = v
	}
	_ = current
	// reuse update logic via direct exec
	status := "published"
	metrics := string(current.Metrics)
	if raw, ok := patch["metrics"]; ok {
		data, _ := json.Marshal(raw)
		metrics = string(data)
	}
	notes := current.ReviewNotes
	if v, ok := patch["reviewNotes"].(string); ok {
		notes = v
	}
	publishedURL := current.PublishedURL
	if v, ok := patch["publishedUrl"].(string); ok {
		publishedURL = &v
	}
	publishedAt := current.PublishedAt
	if v, ok := patch["publishedAt"].(string); ok {
		publishedAt = &v
	}
	if _, err := s.Store.DB.Exec(
		`UPDATE publish_records SET status = ?, published_url = ?, published_at = ?, metrics_json = ?, review_notes = ?, updated_at = ? WHERE id = ?`,
		status, publishedURL, publishedAt, metrics, notes, store.NowISO(), id); err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	record, _ := s.getPublishRecord(id)
	writeOK(w, record)
}
