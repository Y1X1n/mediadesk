package store

import (
	"database/sql"
	"fmt"
)

type PlaybookRefRow struct {
	ID             string
	ProductID      *string
	Tier           string
	Platform       string
	Title          string
	Author         string
	URL            string
	LocalMediaPath string
	CoverURL       string
	Transcript     string
	CommentsText   string
	MetricsJSON    string
	ShellStatus    string
	ShellReason    string
	MatchScore     int
	BreakdownJSON  string
	LinkedIdeaID   *string
	ExternalID     string
	DeletedAt      *string
	CreatedAt      string
	UpdatedAt      string
}

type PlaybookScriptRow struct {
	ID             string
	ProductID      string
	IdeaID         *string
	ReferenceID    *string
	ParentScriptID *string
	ProjectID      *string
	Code           string
	VariantType    string
	Title          string
	Language       string
	TargetPace     float64
	ScriptJSON     string
	Status         string
	SaveState      string
	CitationsJSON  string
	DeletedAt      *string
	FactRevAtWrite int
	CreatedAt      string
	UpdatedAt      string
}

const pbRefCols = `id, product_id, tier, platform, title, author, url, local_media_path, cover_url, transcript, comments_text, metrics_json, shell_status, shell_reason, match_score, breakdown_json, linked_idea_id, created_at, updated_at, external_id, deleted_at`

func scanPlaybookRef(row interface{ Scan(dest ...any) error }) (PlaybookRefRow, error) {
	var r PlaybookRefRow
	var prodID, ideaID, deletedAt sql.NullString
	err := row.Scan(
		&r.ID, &prodID, &r.Tier, &r.Platform, &r.Title, &r.Author, &r.URL,
		&r.LocalMediaPath, &r.CoverURL, &r.Transcript, &r.CommentsText, &r.MetricsJSON,
		&r.ShellStatus, &r.ShellReason, &r.MatchScore, &r.BreakdownJSON, &ideaID,
		&r.CreatedAt, &r.UpdatedAt, &r.ExternalID, &deletedAt,
	)
	if err != nil {
		return r, err
	}
	if prodID.Valid {
		s := prodID.String
		r.ProductID = &s
	}
	if ideaID.Valid {
		s := ideaID.String
		r.LinkedIdeaID = &s
	}
	if deletedAt.Valid {
		s := deletedAt.String
		r.DeletedAt = &s
	}
	return r, nil
}

func (s *Store) ListPlaybookReferences(productID, tier, shellStatus string) ([]PlaybookRefRow, error) {
	rows, err := s.DB.Query(`SELECT `+pbRefCols+` FROM playbook_references
		WHERE deleted_at IS NULL
		  AND (? = '' OR product_id = ?)
		  AND (? = '' OR tier = ?)
		  AND (? = '' OR shell_status = ?)
		ORDER BY match_score DESC, updated_at DESC, rowid DESC`,
		productID, productID, tier, tier, shellStatus, shellStatus)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []PlaybookRefRow{}
	for rows.Next() {
		r, err := scanPlaybookRef(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

func (s *Store) GetPlaybookReference(id string) (PlaybookRefRow, error) {
	return scanPlaybookRef(s.DB.QueryRow(`SELECT `+pbRefCols+` FROM playbook_references WHERE id = ?`, id))
}

func (s *Store) InsertPlaybookReference(r PlaybookRefRow) error {
	if r.MetricsJSON == "" {
		r.MetricsJSON = "{}"
	}
	_, err := s.DB.Exec(
		`INSERT INTO playbook_references (id, product_id, tier, platform, title, author, url, local_media_path, cover_url, transcript, comments_text, metrics_json, shell_status, shell_reason, match_score, breakdown_json, linked_idea_id, created_at, updated_at, external_id)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		r.ID, r.ProductID, r.Tier, r.Platform, r.Title, r.Author, r.URL,
		r.LocalMediaPath, r.CoverURL, r.Transcript, r.CommentsText, r.MetricsJSON,
		r.ShellStatus, r.ShellReason, r.MatchScore, r.BreakdownJSON, r.LinkedIdeaID,
		r.CreatedAt, r.UpdatedAt, r.ExternalID,
	)
	return err
}

func (s *Store) UpdatePlaybookReference(r PlaybookRefRow) error {
	if r.MetricsJSON == "" {
		r.MetricsJSON = "{}"
	}
	res, err := s.DB.Exec(
		`UPDATE playbook_references
		 SET product_id = ?, tier = ?, platform = ?, title = ?, author = ?, url = ?,
		     local_media_path = ?, cover_url = ?, transcript = ?, comments_text = ?,
		     metrics_json = ?, shell_status = ?, shell_reason = ?, match_score = ?,
		     breakdown_json = ?, linked_idea_id = ?, external_id = ?, updated_at = ?
		 WHERE id = ?`,
		r.ProductID, r.Tier, r.Platform, r.Title, r.Author, r.URL,
		r.LocalMediaPath, r.CoverURL, r.Transcript, r.CommentsText,
		r.MetricsJSON, r.ShellStatus, r.ShellReason, r.MatchScore,
		r.BreakdownJSON, r.LinkedIdeaID, r.ExternalID, r.UpdatedAt, r.ID,
	)
	if err != nil {
		return err
	}
	n, _ := res.RowsAffected()
	if n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

func (s *Store) DeletePlaybookReference(id string) error {
	res, err := s.DB.Exec(`DELETE FROM playbook_references WHERE id = ?`, id)
	if err != nil {
		return err
	}
	n, _ := res.RowsAffected()
	if n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

func (s *Store) SoftDeletePlaybookReference(id, now string) error {
	res, err := s.DB.Exec(`UPDATE playbook_references SET deleted_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL`, now, now, id)
	if err != nil {
		return err
	}
	n, _ := res.RowsAffected()
	if n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

func (s *Store) FindPlaybookRefByExternalID(productID, platform, externalID string) (string, bool) {
	if externalID == "" {
		return "", false
	}
	var id string
	if err := s.Reader().QueryRow(`SELECT id FROM playbook_references
		WHERE product_id = ? AND platform = ? AND external_id = ? AND external_id != '' AND deleted_at IS NULL LIMIT 1`,
		productID, platform, externalID).Scan(&id); err == nil && id != "" {
		return id, true
	}
	return "", false
}

const pbScriptCols = `id, product_id, idea_id, reference_id, parent_script_id, project_id, code, variant_type, title, language, target_pace, script_json, status, fact_rev_at_write, created_at, updated_at, save_state, citations_json, deleted_at`

func scanPlaybookScript(row interface{ Scan(dest ...any) error }) (PlaybookScriptRow, error) {
	var r PlaybookScriptRow
	var ideaID, refID, parentID, projectID, deletedAt sql.NullString
	err := row.Scan(
		&r.ID, &r.ProductID, &ideaID, &refID, &parentID, &projectID,
		&r.Code, &r.VariantType, &r.Title, &r.Language, &r.TargetPace,
		&r.ScriptJSON, &r.Status, &r.FactRevAtWrite, &r.CreatedAt, &r.UpdatedAt,
		&r.SaveState, &r.CitationsJSON, &deletedAt,
	)
	if err != nil {
		return r, err
	}
	if ideaID.Valid {
		s := ideaID.String
		r.IdeaID = &s
	}
	if refID.Valid {
		s := refID.String
		r.ReferenceID = &s
	}
	if parentID.Valid {
		s := parentID.String
		r.ParentScriptID = &s
	}
	if projectID.Valid {
		s := projectID.String
		r.ProjectID = &s
	}
	if deletedAt.Valid {
		s := deletedAt.String
		r.DeletedAt = &s
	}
	if r.SaveState == "" {
		r.SaveState = "draft"
	}
	if r.CitationsJSON == "" {
		r.CitationsJSON = "[]"
	}
	return r, nil
}

func (s *Store) ListPlaybookScripts(productID string) ([]PlaybookScriptRow, error) {
	rows, err := s.DB.Query(`SELECT `+pbScriptCols+` FROM playbook_scripts
		WHERE deleted_at IS NULL AND (? = '' OR product_id = ?)
		ORDER BY COALESCE(parent_script_id, id) ASC, CASE WHEN parent_script_id IS NULL THEN 0 ELSE 1 END ASC, code ASC, created_at DESC`,
		productID, productID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []PlaybookScriptRow{}
	for rows.Next() {
		r, err := scanPlaybookScript(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

func (s *Store) GetPlaybookScript(id string) (PlaybookScriptRow, error) {
	return scanPlaybookScript(s.DB.QueryRow(`SELECT `+pbScriptCols+` FROM playbook_scripts WHERE id = ?`, id))
}

func (s *Store) NextPlaybookScriptCode(productID string, parentCode string) (string, error) {
	if parentCode != "" {
		var n int
		_ = s.DB.QueryRow(`SELECT COUNT(*) FROM playbook_scripts WHERE product_id = ? AND code LIKE ?`,
			productID, parentCode+"-V%").Scan(&n)
		return fmt.Sprintf("%s-V%d", parentCode, n+1), nil
	}
	var n int
	_ = s.DB.QueryRow(`SELECT COUNT(*) FROM playbook_scripts WHERE product_id = ? AND parent_script_id IS NULL`,
		productID).Scan(&n)
	return fmt.Sprintf("S%02d", n+1), nil
}

func (s *Store) InsertPlaybookScript(r PlaybookScriptRow) error {
	if r.SaveState == "" {
		r.SaveState = "draft"
	}
	if r.CitationsJSON == "" {
		r.CitationsJSON = "[]"
	}
	_, err := s.DB.Exec(
		`INSERT INTO playbook_scripts (`+pbScriptCols+`) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		r.ID, r.ProductID, r.IdeaID, r.ReferenceID, r.ParentScriptID, r.ProjectID,
		r.Code, r.VariantType, r.Title, r.Language, r.TargetPace,
		r.ScriptJSON, r.Status, r.FactRevAtWrite, r.CreatedAt, r.UpdatedAt,
		r.SaveState, r.CitationsJSON, r.DeletedAt,
	)
	return err
}

func (s *Store) UpdatePlaybookScript(r PlaybookScriptRow) error {
	if r.SaveState == "" {
		r.SaveState = "draft"
	}
	if r.CitationsJSON == "" {
		r.CitationsJSON = "[]"
	}
	res, err := s.DB.Exec(
		`UPDATE playbook_scripts
		 SET idea_id = ?, reference_id = ?, project_id = ?, variant_type = ?, title = ?,
		     language = ?, target_pace = ?, script_json = ?, status = ?, fact_rev_at_write = ?,
		     save_state = ?, citations_json = ?, updated_at = ?
		 WHERE id = ?`,
		r.IdeaID, r.ReferenceID, r.ProjectID, r.VariantType, r.Title,
		r.Language, r.TargetPace, r.ScriptJSON, r.Status, r.FactRevAtWrite,
		r.SaveState, r.CitationsJSON, r.UpdatedAt, r.ID,
	)
	if err != nil {
		return err
	}
	n, _ := res.RowsAffected()
	if n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

func (s *Store) DeletePlaybookScript(id string) error {
	res, err := s.DB.Exec(`DELETE FROM playbook_scripts WHERE id = ?`, id)
	if err != nil {
		return err
	}
	n, _ := res.RowsAffected()
	if n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

func (s *Store) SoftDeletePlaybookScript(id, now string) error {
	res, err := s.DB.Exec(`UPDATE playbook_scripts SET deleted_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL`, now, now, id)
	if err != nil {
		return err
	}
	n, _ := res.RowsAffected()
	if n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

func (s *Store) CountDailyWorkbench() (refs int, scripts int) {
	_ = s.DB.QueryRow(`SELECT COUNT(*) FROM playbook_references WHERE deleted_at IS NULL AND shell_status != 'blocked'`).Scan(&refs)
	_ = s.DB.QueryRow(`SELECT COUNT(*) FROM playbook_scripts WHERE deleted_at IS NULL`).Scan(&scripts)
	return refs, scripts
}
