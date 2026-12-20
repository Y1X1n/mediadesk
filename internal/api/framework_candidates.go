package api

// Human confirmation is separate from the model call. Only server-issued,
// project-scoped previews can reach the checked script/SQLite commit below.
import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"reflect"
	"time"

	"mediadesk-go/internal/store"
)

type frameworkCandidate struct {
	Label     string `json:"label"`
	FullText  string `json:"fullText"`
	CharCount int    `json:"charCount"`
}

type frameworkPreview struct {
	ID          string               `json:"previewId"`
	ProjectID   string               `json:"projectId"`
	FrameworkID string               `json:"frameworkId"`
	HadScript   bool                 `json:"hadScript"`
	Versions    []frameworkCandidate `json:"versions"`
	Expires     time.Time            `json:"expiresAt"`
	base        string
	stamp       *string
	revision    string
	facts       map[string]string
	project     Project
	framework   CopyFramework
	account     *Account
}

// Protected by Server.scriptMu. A model run holds only a per-project reservation.
type frameworkSessions struct {
	running  map[string]bool
	previews map[string]*frameworkPreview
}

func (s *Server) startFrameworkRun(id string) bool {
	s.scriptMu.Lock()
	defer s.scriptMu.Unlock()
	state := &s.frameworkRuns
	if state.running == nil {
		state.running = make(map[string]bool)
		state.previews = make(map[string]*frameworkPreview)
	}
	if state.running[id] {
		return false
	}
	state.running[id] = true
	return true
}

func (s *Server) endFrameworkRun(id string) {
	s.scriptMu.Lock()
	delete(s.frameworkRuns.running, id)
	s.scriptMu.Unlock()
}

func (s *Server) stageFrameworkPreview(p *frameworkPreview) error {
	s.scriptMu.Lock()
	defer s.scriptMu.Unlock()
	if err := s.checkFrameworkSource(p); err != nil {
		return err
	}
	cache := s.frameworkRuns.previews
	var oldest *frameworkPreview
	for id, current := range cache {
		if time.Now().After(current.Expires) {
			delete(cache, id)
			continue
		}
		if oldest == nil || current.Expires.Before(oldest.Expires) {
			oldest = current
		}
	}
	if len(cache) >= 24 && cache[p.ProjectID] == nil {
		delete(cache, oldest.ProjectID)
	}
	cache[p.ProjectID] = p
	return nil
}

var errFrameworkConflict = errors.New("原稿、项目、人设或框架已变化。未覆盖主稿，请核对最新内容后重新生成。")

func (s *Server) checkFrameworkSource(p *frameworkPreview) error {
	row, err := s.getProject(p.ProjectID)
	if err != nil || !reflect.DeepEqual(row.Project, p.project) {
		return errFrameworkConflict
	}
	f, err := s.getFramework(p.FrameworkID)
	// Applying the same framework in another project only changes its usage counter.
	f.UsageCount = p.framework.UsageCount
	f.UpdatedAt = p.framework.UpdatedAt
	if err != nil || !reflect.DeepEqual(f, p.framework) {
		return errFrameworkConflict
	}
	if p.account != nil {
		account, err := s.getAccount(p.account.ID)
		if err != nil || !reflect.DeepEqual(account, *p.account) {
			return errFrameworkConflict
		}
	}
	return s.checkFrameworkDisk(p)
}

func (s *Server) checkFrameworkDisk(p *frameworkPreview) error {
	master, err := s.masterScriptLocked(p.ProjectID, p.project.FolderRelPath)
	if err != nil {
		return err
	}
	if master.Text != p.base || !reflect.DeepEqual(master.UpdatedAt, p.stamp) || (p.revision != "" && master.Revision != p.revision) {
		return errFrameworkConflict
	}
	return nil
}

func (s *Server) handleFrameworkApply(w http.ResponseWriter, args []json.RawMessage) {
	input := argObject(args, 0)
	chosen, ok := input["choice"].(float64)
	if !ok || chosen != float64(int(chosen)) || chosen < 0 || chosen > 2 || input["confirmed"] != true {
		s.writeErr(w, "ERR_INVALID_ARGUMENT", "请选中一个候选版本并确认写入。")
		return
	}
	id := strField(input, "projectId")
	s.scriptMu.Lock()
	defer s.scriptMu.Unlock()
	preview := s.frameworkRuns.previews[id]
	if preview == nil || preview.ID != strField(input, "previewId") || preview.FrameworkID != strField(input, "frameworkId") || time.Now().After(preview.Expires) || s.frameworkRuns.running[id] {
		s.writeErr(w, "ERR_CONFLICT", "候选已过期、已使用或有新的生成任务。请核对项目后重新生成。")
		return
	}
	if err := s.checkFrameworkSource(preview); err != nil {
		s.writeErr(w, "ERR_CONFLICT", err.Error())
		return
	}
	if err := s.commitFramework(preview, int(chosen)); err != nil {
		s.writeErr(w, "ERR_IO", err.Error())
		return
	}
	s.advanceScriptLocked(id)
	delete(s.frameworkRuns.previews, id)
	writeOK(w, map[string]any{"saved": true, "projectId": id, "choice": int(chosen), "backup": preview.HadScript})
}

func checkedUpdate(tx *sql.Tx, query string, values ...any) error {
	result, err := tx.Exec(query, values...)
	if err != nil {
		return err
	}
	n, err := result.RowsAffected()
	if err != nil {
		return err
	}
	if n != 1 {
		return errFrameworkConflict
	}
	return nil
}

// Stage all recoverable history before touching script.md. SQLite errors and
// failed disk staging leave the old file in place and the preview retryable.
// This is rollback for reported I/O failures, not cross-filesystem crash recovery.
func (s *Server) commitFramework(p *frameworkPreview, choice int) error {
	dir, err := s.projectDir(p.project.FolderRelPath)
	if err != nil {
		return err
	}
	versionsDir := filepath.Join(dir, "versions")
	if err = os.MkdirAll(versionsDir, 0755); err != nil {
		return err
	}
	path := filepath.Join(dir, "script.md")
	selected := p.Versions[choice]
	files := []string{}
	defer func() {
		for _, name := range files {
			_ = os.Remove(name)
		}
	}()
	writeFile := func(directory, pattern, content string) (string, error) {
		file, err := os.CreateTemp(directory, pattern)
		if err != nil {
			return "", err
		}
		files = append(files, file.Name())
		_, err = file.WriteString(content)
		if closeErr := file.Close(); err == nil {
			err = closeErr
		}
		return file.Name(), err
	}
	next, err := writeFile(dir, ".framework-*.tmp", selected.FullText)
	if err != nil {
		return err
	}
	stamp := fileUpdatedISO(next)
	if stamp == nil {
		return fmt.Errorf("无法核对候选文件，未写入主稿。")
	}
	tx, err := s.Store.DB.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	saveVersion := func(origin, label, content string) (string, error) {
		name, err := writeFile(versionsDir, sanitizeSegment(label, "框架稿")+"-*.md", content)
		if err != nil {
			return "", err
		}
		_, err = tx.Exec(`INSERT INTO script_versions(id,project_id,origin,label,rel_path,char_count,created_at) VALUES(?,?,?,?,?,?,?)`,
			newUUID(), p.ProjectID, origin, label, "versions/"+filepath.Base(name), jsCharCount(content), store.NowISO())
		return name, err
	}
	var backup string
	if p.HadScript {
		backup, err = saveVersion("human", "框架写入前的主稿", p.base)
		if err != nil {
			return err
		}
	}
	for i, v := range p.Versions {
		label := fmt.Sprintf("框架版%d·%s", i+1, v.Label)
		if _, err = saveVersion("ai", label, v.FullText); err != nil {
			return err
		}
	}
	facts, _ := json.Marshal(p.facts)
	if err = checkedUpdate(tx, `UPDATE projects SET framework_id=?, fact_inputs_json=?, updated_at=?, script_updated_at=?,copy_step='input' WHERE id=? AND updated_at=?`,
		p.FrameworkID, string(facts), store.NowISO(), *stamp, p.ProjectID, p.project.UpdatedAt); err != nil {
		return err
	}
	if err = checkedUpdate(tx, `UPDATE copy_frameworks SET usage_count=usage_count+1 WHERE id=? AND updated_at=?`,
		p.FrameworkID, p.framework.UpdatedAt); err != nil {
		return err
	}
	if _, err = tx.Exec("DELETE FROM settings WHERE key=?", s.copyStateKey(p.ProjectID)); err != nil {
		return err
	}
	if err = s.checkFrameworkDisk(p); err != nil {
		return err
	}
	if err = os.Rename(next, path); err != nil {
		return err
	}
	if err = tx.Commit(); err != nil {
		// Restore only our own write. Keep the original history file for manual
		// recovery if an external process has already replaced the main file.
		current, updated, readErr := s.readScriptContent(p.project.FolderRelPath)
		if readErr == nil && current == selected.FullText && reflect.DeepEqual(stamp, updated) {
			var restoreErr error
			if backup != "" {
				restoreErr = os.Rename(backup, path)
			} else if p.stamp == nil {
				restoreErr = os.Remove(path)
			} else {
				restoreErr = os.WriteFile(path, nil, 0644)
			}
			if restoreErr == nil {
				return fmt.Errorf("数据库提交失败，原稿已恢复。请重新核对后再试：%w", err)
			}
		}
		files = nil
		return fmt.Errorf("数据库提交失败，无法自动回退。请从项目 versions 目录核对写入前备份：%w", err)
	}
	files = nil
	return nil
}
