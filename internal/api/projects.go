package api

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"
	"time"

	"mediadesk-go/internal/store"
)

var projectStages = map[string]bool{
	"idea": true, "drafting": true, "shooting": true, "editing": true, "published": true,
}

type projectRow struct {
	Project
	platform   string
	originMode string
	copyStep   string
}

func (s *Server) scanProjectRow(row interface{ Scan(dest ...any) error }) (projectRow, error) {
	var p projectRow
	var accountID, sourceRef, sourceAngle, scriptUpdated, frameworkID sql.NullString
	var tagsRaw, factInputsRaw string
	err := row.Scan(&p.ID, &accountID, &p.Title, &p.Stage, &p.Goal, &p.FolderRelPath,
		&sourceRef, &sourceAngle, &tagsRaw, &scriptUpdated, &p.CreatedAt, &p.UpdatedAt,
		&p.platform, &p.originMode, &p.copyStep, &frameworkID, &factInputsRaw)
	if err != nil {
		return p, err
	}
	p.AccountID = scanNullableString(accountID)
	p.SourceRefID = scanNullableString(sourceRef)
	p.SourceAngleID = scanNullableString(sourceAngle)
	p.ScriptUpdatedAt = scanNullableString(scriptUpdated)
	p.FrameworkID = scanNullableString(frameworkID)
	p.FactInputs = map[string]any{}
	_ = json.Unmarshal([]byte(factInputsRaw), &p.FactInputs)
	p.Tags = parseJSONStringArray(tagsRaw)
	return p, nil
}

const projectColumns = `id, account_id, title, stage, goal, folder_rel_path, source_ref_id, source_angle_id, tags_json, script_updated_at, created_at, updated_at, platform, origin_mode, copy_step, framework_id, fact_inputs_json`

func (s *Server) getProject(id string) (projectRow, error) {
	return s.scanProjectRow(s.Store.DB.QueryRow(
		`SELECT `+projectColumns+` FROM projects WHERE id = ?`, id))
}

func (s *Server) projectDir(folderRel string) (string, error) {
	base := filepath.Join(s.Store.WorkspaceRoot, "projects")
	clean := filepath.Clean(filepath.Join(base, folderRel))
	rel, err := filepath.Rel(base, clean)
	if err != nil || strings.HasPrefix(rel, "..") {
		return "", fmt.Errorf("项目路径不合法")
	}
	return clean, nil
}

func (s *Server) scriptCharCount(folderRel string) int {
	dir, err := s.projectDir(folderRel)
	if err != nil {
		return 0
	}
	data, err := os.ReadFile(filepath.Join(dir, "script.md"))
	if err != nil {
		return 0
	}
	return jsCharCount(string(data))
}

func (s *Server) withCharCount(p projectRow) Project {
	p.CharCount = s.scriptCharCount(p.FolderRelPath)
	if p.Tags == nil {
		p.Tags = []string{}
	}
	return p.Project
}

func buildProjectFolderName(id, title string, createdAt time.Time) string {
	shortID := strings.ReplaceAll(id, "-", "")
	if len(shortID) > 8 {
		shortID = shortID[:8]
	}
	return fmt.Sprintf("%04d%02d%02d_%s_%s",
		createdAt.Year(), int(createdAt.Month()), createdAt.Day(),
		shortID, sanitizeSegment(title, "project"))
}

func (s *Server) writeProjectMeta(p projectRow) error {
	dir, err := s.projectDir(p.FolderRelPath)
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Join(dir, "versions"), 0o755); err != nil {
		return err
	}
	_ = os.MkdirAll(filepath.Join(dir, "media"), 0o755)
	_ = os.MkdirAll(filepath.Join(dir, "exports"), 0o755)
	meta := map[string]any{
		"id": p.ID, "title": p.Title, "stage": p.Stage, "goal": p.Goal,
		"accountId": p.AccountID, "folderRelPath": p.FolderRelPath,
		"sourceRefId": p.SourceRefID, "sourceAngleId": p.SourceAngleID,
		"createdAt": p.CreatedAt, "updatedAt": p.UpdatedAt,
	}
	data, _ := json.MarshalIndent(meta, "", "  ")
	tmp := filepath.Join(dir, "project.json.tmp")
	if err := os.WriteFile(tmp, append(data, '\n'), 0o644); err != nil {
		return err
	}
	return os.Rename(tmp, filepath.Join(dir, "project.json"))
}

func (s *Server) createProjectInternal(input map[string]any) (Project, error) {
	title := strings.TrimSpace(strField(input, "title"))
	if title == "" {
		return Project{}, fmt.Errorf("项目标题不能为空")
	}
	now := store.NowISO()
	id := newUUID()
	folderRel := buildProjectFolderName(id, title, time.Now())
	p := projectRow{platform: strFieldDef(input, "platform", "douyin"),
		originMode: strFieldDef(input, "originMode", "manual"),
		copyStep:   strFieldDef(input, "copyStep", "input")}
	p.ID, p.Title, p.Stage, p.Goal = id, title, "idea", strField(input, "goal")
	p.FolderRelPath = folderRel
	p.AccountID = optStringPtr(input, "accountId")
	p.SourceRefID = optStringPtr(input, "sourceRefId")
	p.SourceAngleID = optStringPtr(input, "sourceAngleId")
	p.Tags = strSliceField(input, "tags")
	p.CreatedAt, p.UpdatedAt = now, now
	if err := s.writeProjectMeta(p); err != nil {
		return Project{}, err
	}
	dir, _ := s.projectDir(folderRel)
	scriptPath := filepath.Join(dir, "script.md")
	if _, err := os.Stat(scriptPath); os.IsNotExist(err) {
		_ = os.WriteFile(scriptPath, nil, 0o644)
	}
	_, err := s.Store.DB.Exec(
		`INSERT INTO projects (id, account_id, title, stage, goal, folder_rel_path, source_ref_id, source_angle_id, tags_json, script_updated_at, platform, origin_mode, copy_step, created_at, updated_at)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?)`,
		p.ID, p.AccountID, p.Title, p.Stage, p.Goal, p.FolderRelPath, p.SourceRefID, p.SourceAngleID,
		marshalStringArray(p.Tags), p.platform, p.originMode, p.copyStep, now, now)
	if err != nil {
		return Project{}, err
	}
	return s.withCharCount(p), nil
}

func strFieldDef(obj map[string]any, key, def string) string {
	if v := strField(obj, key); v != "" {
		return v
	}
	return def
}

func optStringPtr(obj map[string]any, key string) *string {
	v, ok := obj[key]
	if !ok || v == nil {
		return nil
	}
	if s, ok := v.(string); ok {
		return &s
	}
	return nil
}

func (s *Server) handleProjectsList(w http.ResponseWriter) {
	rows, err := s.Store.DB.Query(`SELECT ` + projectColumns + ` FROM projects ORDER BY updated_at DESC`)
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	defer rows.Close()
	out := []Project{}
	for rows.Next() {
		p, err := s.scanProjectRow(rows)
		if err != nil {
			s.writeErr(w, "ERR_DB", err.Error())
			return
		}
		out = append(out, s.withCharCount(p))
	}
	writeOK(w, out)
}

func (s *Server) handleProjectCreate(w http.ResponseWriter, args []json.RawMessage) {
	project, err := s.createProjectInternal(argObject(args, 0))
	if err != nil {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", err.Error())
		return
	}
	writeOK(w, project)
}

func (s *Server) handleProjectUpdateStage(w http.ResponseWriter, args []json.RawMessage) {
	id, stage := "", ""
	if len(args) > 0 {
		_ = json.Unmarshal(args[0], &id)
	}
	if len(args) > 1 {
		_ = json.Unmarshal(args[1], &stage)
	}
	if !projectStages[stage] {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "未知项目阶段："+stage)
		return
	}
	// The store has a single DB connection. Keep the read and update on the
	// same transaction so concurrent moves cannot reorder the metadata writes.
	tx, err := s.Store.DB.Begin()
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	defer tx.Rollback()
	p, err := s.scanProjectRow(tx.QueryRow(`SELECT `+projectColumns+` FROM projects WHERE id = ?`, id))
	if err == sql.ErrNoRows {
		s.writeErr(w, "ERR_NOT_FOUND", "项目不存在。")
		return
	}
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	dir, err := s.projectDir(p.FolderRelPath)
	if err != nil || strings.TrimSpace(p.FolderRelPath) == "" {
		s.writeErr(w, "ERR_IO", "项目目录无效，未更改阶段。")
		return
	}
	path := filepath.Join(dir, "project.json")
	before, readErr := os.ReadFile(path)
	if readErr != nil && !os.IsNotExist(readErr) {
		s.writeErr(w, "ERR_IO", "无法读取 project.json，未更改阶段。请检查项目目录权限。")
		return
	}
	p.Stage, p.UpdatedAt = stage, store.NowISO()
	if _, err = tx.Exec(`UPDATE projects SET stage = ?, updated_at = ? WHERE id = ?`, stage, p.UpdatedAt, id); err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	if os.IsNotExist(readErr) {
		// Older workspaces can lack a sidecar. Recreate it from the existing row.
		err = s.writeProjectMeta(p)
	} else {
		// A stage move must not replace legacy or extension metadata. Keep the
		// original bytes untouched on invalid JSON, mismatched IDs or write errors.
		var meta map[string]json.RawMessage
		var existingID string
		if json.Unmarshal(before, &meta) != nil || meta == nil ||
			(meta["id"] != nil && (json.Unmarshal(meta["id"], &existingID) != nil || existingID != id)) {
			s.writeErr(w, "ERR_IO", "project.json 已损坏或与项目不符，未更改阶段。请核对项目文件。")
			return
		}
		meta["stage"], _ = json.Marshal(stage)
		meta["updatedAt"], _ = json.Marshal(p.UpdatedAt)
		var data []byte
		if data, err = json.MarshalIndent(meta, "", "  "); err == nil {
			err = atomicWriteFileBytes(path, append(data, '\n'))
		}
	}
	if err != nil {
		s.writeErr(w, "ERR_IO", "阶段未保存，原阶段已保留。请检查项目目录权限或文件占用后重试。")
		return
	}
	if err = tx.Commit(); err != nil {
		// Filesystem renames and SQLite commits do not share a transaction.
		// Restore the previous file if the DB could not commit the move.
		var restoreErr error
		if readErr == nil {
			restoreErr = atomicWriteFileBytes(path, before)
		} else {
			restoreErr = os.Remove(path)
		}
		if restoreErr != nil {
			s.writeErr(w, "ERR_DB", "阶段写入失败且项目文件未能恢复，请核对项目目录后再操作。")
		} else {
			s.writeErr(w, "ERR_DB", "阶段未保存，原阶段已保留。请稍后重试。")
		}
		return
	}
	writeOK(w, s.withCharCount(p))
}

func (s *Server) handleProjectDelete(w http.ResponseWriter, args []json.RawMessage) {
	id := ""
	if len(args) > 0 {
		_ = json.Unmarshal(args[0], &id)
	}
	if _, err := s.getProject(id); err != nil {
		s.writeErr(w, "ERR_NOT_FOUND", "项目不存在。")
		return
	}
	if _, err := s.Store.DB.Exec(`DELETE FROM projects WHERE id = ?`, id); err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	writeOK(w, map[string]any{"deleted": true})
}

func (s *Server) handleProjectOpenFolder(w http.ResponseWriter, args []json.RawMessage) {
	id := ""
	if len(args) > 0 {
		_ = json.Unmarshal(args[0], &id)
	}
	p, err := s.getProject(id)
	if err != nil {
		s.writeErr(w, "ERR_NOT_FOUND", "项目不存在。")
		return
	}
	dir, err := s.projectDir(p.FolderRelPath)
	if err != nil {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", err.Error())
		return
	}
	var cmdName string
	var cmdArgs []string
	switch runtime.GOOS {
	case "darwin":
		cmdName, cmdArgs = "open", []string{dir}
	case "windows":
		cmdName, cmdArgs = "explorer.exe", []string{dir}
	default:
		cmdName, cmdArgs = "xdg-open", []string{dir}
	}
	if err := exec.Command(cmdName, cmdArgs...).Start(); err != nil {
		s.writeErr(w, "ERR_IO", err.Error())
		return
	}
	writeOK(w, map[string]any{"opened": true})
}

// ---------- scripts ----------

func fileUpdatedISO(path string) *string {
	info, err := os.Stat(path)
	if err != nil {
		return nil
	}
	t := info.ModTime().UTC()
	s := fmt.Sprintf("%04d-%02d-%02dT%02d:%02d:%02d.%03dZ",
		t.Year(), int(t.Month()), t.Day(), t.Hour(), t.Minute(), t.Second(), t.Nanosecond()/int(time.Millisecond))
	return &s
}

func (s *Server) readScriptContent(folderRel string) (string, *string, error) {
	dir, err := s.projectDir(folderRel)
	if err != nil {
		return "", nil, err
	}
	path := filepath.Join(dir, "script.md")
	data, err := os.ReadFile(path)
	if err != nil {
		if os.IsNotExist(err) {
			return "", nil, nil
		}
		return "", nil, err
	}
	return string(data), fileUpdatedISO(path), nil
}

func (s *Server) writeVersionFile(folderRel, origin, label, content string) (map[string]any, error) {
	dir, err := s.projectDir(folderRel)
	if err != nil {
		return nil, err
	}
	versionsDir := filepath.Join(dir, "versions")
	if err := os.MkdirAll(versionsDir, 0o755); err != nil {
		return nil, err
	}
	entries, _ := os.ReadDir(versionsDir)
	maxIndex := 0
	re := regexp.MustCompile(`^(\d{3})_`)
	for _, e := range entries {
		if m := re.FindStringSubmatch(e.Name()); m != nil {
			var n int
			_, _ = fmt.Sscan(m[1], &n)
			if n > maxIndex {
				maxIndex = n
			}
		}
	}
	fileName := fmt.Sprintf("%03d_%s_%s.md", maxIndex+1, origin, sanitizeSegment(label, "version"))
	absPath := filepath.Join(versionsDir, fileName)
	tmp := absPath + ".tmp"
	if err := os.WriteFile(tmp, []byte(content), 0o644); err != nil {
		return nil, err
	}
	if err := os.Rename(tmp, absPath); err != nil {
		return nil, err
	}
	return map[string]any{
		"relPath":   "versions/" + fileName,
		"label":     label,
		"origin":    origin,
		"charCount": jsCharCount(content),
		"createdAt": strPtrValue(fileUpdatedISO(absPath)),
	}, nil
}

func (s *Server) insertVersionRow(projectID string, version map[string]any) error {
	_, err := s.Store.DB.Exec(
		`INSERT INTO script_versions (id, project_id, origin, label, rel_path, char_count, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
		newUUID(), projectID, version["origin"], version["label"], version["relPath"],
		version["charCount"], version["createdAt"])
	return err
}

func (s *Server) lastVersionAgeMs(folderRel string) int64 {
	dir, err := s.projectDir(folderRel)
	if err != nil {
		return 1 << 62
	}
	entries, _ := os.ReadDir(filepath.Join(dir, "versions"))
	var latest time.Time
	for _, e := range entries {
		if e.IsDir() {
			continue
		}
		if info, err := e.Info(); err == nil && info.ModTime().After(latest) {
			latest = info.ModTime()
		}
	}
	if latest.IsZero() {
		return 1 << 62
	}
	return time.Since(latest).Milliseconds()
}

// A copy action may have spent minutes waiting for a model. Compare exact
// content, not the timestamp tolerance used for ordinary editor saves.
type copyWriteGuard struct {
	source      string
	backup      bool
	strictTime  bool
	restorePath string
}

func (s *Server) saveScriptInternal(projectID, content, origin, label string, forceSnapshot bool, expectedUpdatedAt *string, guard ...copyWriteGuard) (map[string]any, error) {
	s.scriptMu.Lock()
	defer s.scriptMu.Unlock()
	p, err := s.getProject(projectID)
	if err != nil {
		return nil, fmt.Errorf("项目不存在")
	}
	dir, err := s.projectDir(p.FolderRelPath)
	if err != nil {
		return nil, err
	}
	scriptPath := filepath.Join(dir, "script.md")
	currentUpdated := fileUpdatedISO(scriptPath)
	if len(guard) > 0 && guard[0].strictTime && strPtrValue(currentUpdated) != strPtrValue(expectedUpdatedAt) {
		return nil, errCopyChanged
	}
	if expectedUpdatedAt != nil && *expectedUpdatedAt != "" && currentUpdated != nil {
		expectedTime, err1 := time.Parse(time.RFC3339Nano, *expectedUpdatedAt)
		actualTime, err2 := time.Parse(time.RFC3339Nano, *currentUpdated)
		if err1 == nil && err2 == nil {
			diff := actualTime.Sub(expectedTime)
			if diff < 0 {
				diff = -diff
			}
			if diff.Milliseconds() > 1500 {
				prev, _, _ := s.readScriptContent(p.FolderRelPath)
				return map[string]any{
					"saved":     false,
					"conflict":  map[string]any{"currentUpdatedAt": currentUpdated},
					"updatedAt": currentUpdated,
					"charCount": jsCharCount(prev),
				}, nil
			}
		}
	}
	if origin == "" {
		origin = "human"
	}
	if label == "" {
		if origin == "human" {
			label = "人工保存"
		} else {
			label = "AI 生成"
		}
	}
	previous, _, readErr := s.readScriptContent(p.FolderRelPath)
	var backup map[string]any
	if len(guard) > 0 {
		if readErr != nil {
			return nil, readErr
		}
		if previous != guard[0].source {
			return nil, errCopyChanged
		}
		// History restore binds the exact preview and the exact main script
		// under the same short lock. A failed backup must stop the restore.
		if guard[0].restorePath != "" {
			target, err := os.ReadFile(guard[0].restorePath)
			if err != nil || string(target) != content {
				return nil, fmt.Errorf("历史版本已更改或不可读，请关闭并重新预览")
			}
		}
		if guard[0].backup || (guard[0].restorePath != "" && previous != content) {
			backupLabel := "合规修复前备份"
			if guard[0].restorePath != "" {
				backupLabel = "恢复历史前备份"
			}
			backup, err = s.writeVersionFile(p.FolderRelPath, "human", backupLabel, previous)
			if err != nil {
				return nil, err
			}
			path, err := s.versionFilePath(p.FolderRelPath, backup["relPath"].(string))
			if err != nil {
				return nil, err
			}
			data, err := os.ReadFile(path)
			if err != nil || string(data) != previous {
				return nil, fmt.Errorf("无法验证备份，主稿未修改")
			}
			if err := s.insertVersionRow(projectID, backup); err != nil {
				return nil, fmt.Errorf("无法登记历史备份，主稿未修改：%w", err)
			}
		}
	}
	changed := previous != content
	var version map[string]any
	if changed || forceSnapshot {
		shouldSnapshot := forceSnapshot || origin != "human" || s.lastVersionAgeMs(p.FolderRelPath) > 60000
		if shouldSnapshot {
			version, err = s.writeVersionFile(p.FolderRelPath, origin, label, content)
			if err != nil {
				return nil, err
			}
		}
	}
	tmp := scriptPath + ".tmp"
	if err := os.WriteFile(tmp, []byte(content), 0o644); err != nil {
		return nil, err
	}
	if err := os.Rename(tmp, scriptPath); err != nil {
		return nil, err
	}
	updatedAt := fileUpdatedISO(scriptPath)
	if updatedAt == nil {
		nowStr := store.NowISO()
		updatedAt = &nowStr
	}
	if version != nil {
		s.insertVersionRow(projectID, version)
	}
	_, _ = s.Store.DB.Exec(`UPDATE projects SET script_updated_at = ?, updated_at = ? WHERE id = ?`,
		*updatedAt, store.NowISO(), projectID)
	result := map[string]any{
		"saved":     true,
		"updatedAt": updatedAt,
		"charCount": jsCharCount(content),
	}
	if backup != nil {
		result["backupRelPath"] = backup["relPath"]
	}
	if version != nil {
		result["version"] = version
	}
	return result, nil
}

func argString(args []json.RawMessage, i int) string {
	if i >= len(args) {
		return ""
	}
	var s string
	_ = json.Unmarshal(args[i], &s)
	return s
}

func (s *Server) handleScriptRead(w http.ResponseWriter, args []json.RawMessage) {
	p, err := s.getProject(argString(args, 0))
	if err != nil {
		s.writeErr(w, "ERR_NOT_FOUND", "项目不存在。")
		return
	}
	content, updatedAt, err := s.readScriptContent(p.FolderRelPath)
	if err != nil {
		s.writeErr(w, "ERR_IO", err.Error())
		return
	}
	writeOK(w, map[string]any{
		"content": content, "updatedAt": updatedAt, "charCount": jsCharCount(content),
	})
}

func (s *Server) handleScriptSave(w http.ResponseWriter, args []json.RawMessage) {
	// Accept both the frontend single-object form
	// ({projectId, content, expectedUpdatedAt, origin, label, forceSnapshot})
	// and the legacy two-arg form (projectId, {...}).
	id := argString(args, 0)
	req := argObject(args, 1)
	if obj := argObject(args, 0); obj != nil {
		if pid := strField(obj, "projectId"); pid != "" {
			id = pid
			req = obj
		}
	}
	var expected *string
	if v, ok := req["expectedUpdatedAt"].(string); ok && v != "" {
		expected = &v
	}
	var guard []copyWriteGuard
	if source, ok := req["expectedContent"].(string); ok {
		guard = append(guard, copyWriteGuard{source: source, strictTime: true})
	}
	result, err := s.saveScriptInternal(id, strField(req, "content"), strField(req, "origin"),
		strField(req, "label"), req["forceSnapshot"] == true, expected, guard...)
	if err == errCopyChanged {
		s.writeErr(w, "ERR_CONFLICT", err.Error())
		return
	}
	if err != nil {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", err.Error())
		return
	}
	writeOK(w, result)
}

func (s *Server) handleScriptVersions(w http.ResponseWriter, args []json.RawMessage) {
	id := argString(args, 0)
	if _, err := s.getProject(id); err != nil {
		s.writeErr(w, "ERR_NOT_FOUND", "项目不存在。")
		return
	}
	rows, err := s.Store.DB.Query(
		`SELECT rel_path, label, origin, char_count, created_at FROM script_versions WHERE project_id = ? ORDER BY created_at DESC`, id)
	if err != nil {
		s.writeErr(w, "ERR_DB", err.Error())
		return
	}
	defer rows.Close()
	out := []map[string]any{}
	for rows.Next() {
		var relPath, label, origin, createdAt string
		var charCount int
		if err := rows.Scan(&relPath, &label, &origin, &charCount, &createdAt); err != nil {
			s.writeErr(w, "ERR_DB", err.Error())
			return
		}
		if origin != "ai" && origin != "deai" && origin != "import" {
			origin = "human"
		}
		out = append(out, map[string]any{
			"relPath": relPath, "label": label, "origin": origin,
			"charCount": charCount, "createdAt": createdAt,
		})
	}
	writeOK(w, out)
}

func (s *Server) versionFilePath(folderRel, relPath string) (string, error) {
	if !strings.HasPrefix(relPath, "versions/") || strings.Contains(relPath, "..") {
		return "", fmt.Errorf("版本路径不合法")
	}
	dir, err := s.projectDir(folderRel)
	if err != nil {
		return "", err
	}
	return filepath.Join(dir, filepath.FromSlash(relPath)), nil
}

func (s *Server) handleScriptReadVersion(w http.ResponseWriter, args []json.RawMessage) {
	p, err := s.getProject(argString(args, 0))
	if err != nil {
		s.writeErr(w, "ERR_NOT_FOUND", "项目不存在。")
		return
	}
	path, err := s.versionFilePath(p.FolderRelPath, argString(args, 1))
	if err != nil {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", err.Error())
		return
	}
	data, err := os.ReadFile(path)
	if err != nil {
		s.writeErr(w, "ERR_NOT_FOUND", "版本文件不存在。")
		return
	}
	writeOK(w, string(data))
}

func (s *Server) handleScriptApplyVersion(w http.ResponseWriter, args []json.RawMessage) {
	id := argString(args, 0)
	p, err := s.getProject(id)
	if err != nil {
		s.writeErr(w, "ERR_NOT_FOUND", "项目不存在。")
		return
	}
	path, err := s.versionFilePath(p.FolderRelPath, argString(args, 1))
	if err != nil {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", err.Error())
		return
	}
	data, err := os.ReadFile(path)
	if err != nil {
		s.writeErr(w, "ERR_NOT_FOUND", "版本文件不存在。")
		return
	}
	_, currentUpdated, _ := s.readScriptContent(p.FolderRelPath)
	var guard []copyWriteGuard
	if len(args) > 2 {
		guard = append(guard, copyWriteGuard{source: argString(args, 2)})
	}
	if len(args) > 3 {
		// New Studio callers supply the inspected version alongside the
		// source timestamp. Legacy callers keep their positional contract.
		preview := argObject(args, 3)
		target, valid := preview["content"].(string)
		stamp, supplied := preview["updatedAt"]
		if !valid || !supplied || string(data) != target {
			s.writeErr(w, "ERR_CONFLICT", "历史版本已更改，请关闭并重新预览。")
			return
		}
		if stamp != strPtrValue(currentUpdated) {
			s.writeErr(w, "ERR_CONFLICT", errCopyChanged.Error())
			return
		}
		guard[0].restorePath = path
		guard[0].strictTime = true
	}
	result, err := s.saveScriptInternal(id, string(data), "human", "应用历史版本", true, currentUpdated, guard...)
	if err == errCopyChanged {
		s.writeErr(w, "ERR_CONFLICT", err.Error())
		return
	}
	if err != nil {
		s.writeErr(w, "ERR_IO", err.Error())
		return
	}
	writeOK(w, result)
}
