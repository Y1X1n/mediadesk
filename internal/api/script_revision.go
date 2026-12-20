package api

import (
	"fmt"
	"io"
	"mediadesk-go/internal/store"
	"os"
	"path/filepath"
	"time"
)

type masterScript struct {
	Text      string
	UpdatedAt *string
	Revision  string
}

// All app-owned writes replace the file under scriptMu and advance its
// generation, even when restoring identical bytes. The file stamp and digest
// also detect normal edits made outside the application.
func (s *Server) masterScriptLocked(projectID, folderRel string) (masterScript, error) {
	dir, err := s.projectDir(folderRel)
	if err != nil {
		return masterScript{}, err
	}
	file, err := os.Open(filepath.Join(dir, "script.md"))
	if err != nil && !os.IsNotExist(err) {
		return masterScript{}, err
	}
	generation := s.scriptGenerations[projectID]
	if generation == "" {
		generation = s.advanceScriptLocked(projectID)
	}
	if os.IsNotExist(err) {
		return masterScript{Revision: generation + ":missing"}, nil
	}
	defer file.Close()
	data, err := io.ReadAll(file)
	if err != nil {
		return masterScript{}, err
	}
	info, err := file.Stat()
	if err != nil {
		return masterScript{}, err
	}
	stamp := info.ModTime().UTC()
	display := stamp.Format("2006-01-02T15:04:05.000Z")
	text := string(data)
	return masterScript{Text: text, UpdatedAt: &display,
		Revision: fmt.Sprintf("%s:%s:%s", generation, stamp.Format(time.RFC3339Nano), copyDigest(text))}, nil
}

func (s *Server) readMasterScript(projectID, folderRel string) (masterScript, error) {
	s.scriptMu.Lock()
	defer s.scriptMu.Unlock()
	return s.masterScriptLocked(projectID, folderRel)
}

func (s *Server) advanceScriptLocked(projectID string) string {
	if s.scriptGenerations == nil {
		s.scriptGenerations = make(map[string]string)
	}
	v := newUUID()
	s.scriptGenerations[projectID] = v
	return v
}

func (s *Server) commitScriptIndex(projectID, updated string, version map[string]any, changed bool, guard []copyWriteGuard) error {
	tx, err := s.Store.DB.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if changed {
		if _, err = tx.Exec("DELETE FROM settings WHERE key=?", s.copyStateKey(projectID)); err != nil {
			return err
		}
	}
	if version != nil {
		if err = insertVersionRow(tx, projectID, version); err != nil {
			return err
		}
	}
	if _, err = tx.Exec("UPDATE projects SET script_updated_at=?,updated_at=? WHERE id=?", updated, store.NowISO(), projectID); err != nil {
		return err
	}
	if len(guard) > 0 && guard[0].commit != nil {
		if err = guard[0].commit(tx); err != nil {
			return err
		}
	}
	return tx.Commit()
}
