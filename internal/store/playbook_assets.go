package store

import (
	"database/sql"
	"strings"
)

type PlaybookAssetRow struct {
	ID          string
	ProductID   *string
	Kind        string
	Title       string
	RelPath     string
	SHA256      string
	MimeType    string
	SizeBytes   int64
	DurationSec float64
	TagsJSON    string
	SourceRefID string
	Notes       string
	UsageCount  int
	DeletedAt   *string
	CreatedAt   string
	UpdatedAt   string
}

const pbAssetCols = `id, product_id, kind, title, rel_path, sha256, mime_type, size_bytes, duration_sec, tags_json, source_ref_id, notes, usage_count, deleted_at, created_at, updated_at`

func scanPlaybookAsset(row interface{ Scan(dest ...any) error }) (PlaybookAssetRow, error) {
	var a PlaybookAssetRow
	var productID, deletedAt sql.NullString
	err := row.Scan(
		&a.ID, &productID, &a.Kind, &a.Title, &a.RelPath, &a.SHA256, &a.MimeType,
		&a.SizeBytes, &a.DurationSec, &a.TagsJSON, &a.SourceRefID, &a.Notes,
		&a.UsageCount, &deletedAt, &a.CreatedAt, &a.UpdatedAt,
	)
	if err != nil {
		return a, err
	}
	if productID.Valid {
		v := productID.String
		a.ProductID = &v
	}
	if deletedAt.Valid {
		v := deletedAt.String
		a.DeletedAt = &v
	}
	if a.TagsJSON == "" {
		a.TagsJSON = "[]"
	}
	return a, nil
}

// ListPlaybookAssets filters by optional product, kind and keyword. Active
// records are ordered by usage so reusable proof assets surface first.
func (s *Store) ListPlaybookAssets(productID, kind, query string) ([]PlaybookAssetRow, error) {
	q := strings.TrimSpace(query)
	like := "%" + q + "%"
	rows, err := s.Reader().Query(`SELECT `+pbAssetCols+` FROM playbook_assets
		WHERE deleted_at IS NULL
		  AND (? = '' OR product_id = ?)
		  AND (? = '' OR kind = ?)
		  AND (? = '' OR title LIKE ? OR tags_json LIKE ? OR notes LIKE ? OR rel_path LIKE ?)
		ORDER BY usage_count DESC, updated_at DESC, rowid DESC`,
		productID, productID, kind, kind, q, like, like, like, like)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []PlaybookAssetRow{}
	for rows.Next() {
		a, err := scanPlaybookAsset(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, a)
	}
	return out, rows.Err()
}

func (s *Store) GetPlaybookAsset(id string) (PlaybookAssetRow, error) {
	return scanPlaybookAsset(s.Reader().QueryRow(`SELECT `+pbAssetCols+` FROM playbook_assets WHERE id = ?`, id))
}

// FindPlaybookAssetBySHA returns an active asset with the same content hash.
func (s *Store) FindPlaybookAssetBySHA(sha string) (PlaybookAssetRow, bool, error) {
	if strings.TrimSpace(sha) == "" {
		return PlaybookAssetRow{}, false, nil
	}
	a, err := scanPlaybookAsset(s.Reader().QueryRow(`SELECT `+pbAssetCols+` FROM playbook_assets
		WHERE sha256 = ? AND deleted_at IS NULL ORDER BY created_at ASC LIMIT 1`, sha))
	if err == sql.ErrNoRows {
		return PlaybookAssetRow{}, false, nil
	}
	if err != nil {
		return PlaybookAssetRow{}, false, err
	}
	return a, true, nil
}

func (s *Store) InsertPlaybookAsset(a PlaybookAssetRow) error {
	if a.TagsJSON == "" {
		a.TagsJSON = "[]"
	}
	_, err := s.DB.Exec(`INSERT INTO playbook_assets (`+pbAssetCols+`) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`,
		a.ID, a.ProductID, a.Kind, a.Title, a.RelPath, a.SHA256, a.MimeType,
		a.SizeBytes, a.DurationSec, a.TagsJSON, a.SourceRefID, a.Notes,
		a.UsageCount, a.CreatedAt, a.UpdatedAt)
	return err
}

func (s *Store) UpdatePlaybookAsset(a PlaybookAssetRow) error {
	if a.TagsJSON == "" {
		a.TagsJSON = "[]"
	}
	res, err := s.DB.Exec(`UPDATE playbook_assets
		SET product_id = ?, kind = ?, title = ?, rel_path = ?, sha256 = ?, mime_type = ?,
		    size_bytes = ?, duration_sec = ?, tags_json = ?, source_ref_id = ?, notes = ?, updated_at = ?
		WHERE id = ?`,
		a.ProductID, a.Kind, a.Title, a.RelPath, a.SHA256, a.MimeType,
		a.SizeBytes, a.DurationSec, a.TagsJSON, a.SourceRefID, a.Notes, a.UpdatedAt, a.ID)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

func (s *Store) IncrementAssetUsage(id string, delta int) error {
	if delta == 0 {
		return nil
	}
	_, err := s.DB.Exec(`UPDATE playbook_assets SET usage_count = MAX(0, usage_count + ?), updated_at = ? WHERE id = ?`, delta, NowISO(), id)
	return err
}

func (s *Store) SoftDeletePlaybookAsset(id, now string) error {
	res, err := s.DB.Exec(`UPDATE playbook_assets SET deleted_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL`, now, now, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return nil
}
