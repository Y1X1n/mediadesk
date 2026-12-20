package api

import (
	"database/sql"
	"fmt"
	"mediadesk-go/internal/store"
	"os"
	"path/filepath"
	"strings"
	"time"
)

func (s *Server) createProjectInternal(input map[string]any) (Project, error) {
	p, discard, err := s.prepareProject(input)
	if err != nil {
		return Project{}, err
	}
	if err = insertProject(s.Store.DB, p); err != nil {
		discard()
		return Project{}, err
	}
	return s.withCharCount(p), nil
}

func projectFields(input map[string]any) (projectRow, error) {
	title := strings.TrimSpace(strField(input, "title"))
	if title == "" {
		return projectRow{}, fmt.Errorf("项目标题不能为空")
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
	return p, nil
}

func (s *Server) prepareProject(input map[string]any) (projectRow, func(), error) {
	p, err := projectFields(input)
	if err != nil {
		return p, nil, err
	}
	dir, err := s.projectDir(p.FolderRelPath)
	if err != nil {
		return p, nil, err
	}
	if err = os.MkdirAll(filepath.Dir(dir), 0755); err != nil {
		return p, nil, err
	}
	if err = os.Mkdir(dir, 0755); err != nil {
		return p, nil, err
	}
	discard := func() { _ = os.RemoveAll(dir) }
	if err = s.writeProjectMeta(p); err == nil {
		err = os.WriteFile(filepath.Join(dir, "script.md"), nil, 0644)
	}
	if err != nil {
		discard()
		return p, nil, err
	}
	return p, discard, nil
}

func insertProject(db interface {
	Exec(string, ...any) (sql.Result, error)
}, p projectRow) error {
	_, err := db.Exec(
		`INSERT INTO projects (id, account_id, title, stage, goal, folder_rel_path, source_ref_id, source_angle_id, tags_json, script_updated_at, platform, origin_mode, copy_step, created_at, updated_at)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?)`,
		p.ID, p.AccountID, p.Title, p.Stage, p.Goal, p.FolderRelPath, p.SourceRefID, p.SourceAngleID,
		marshalStringArray(p.Tags), p.platform, p.originMode, p.copyStep, p.CreatedAt, p.UpdatedAt)
	return err
}
