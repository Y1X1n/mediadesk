package store

import (
	"database/sql"
	"strings"
)

type PlaybookCorpusRow struct {
	ID         string
	ProductID  *string
	Category   string
	Title      string
	Content    string
	MetaJSON   string
	TagsJSON   string
	SourceType string
	SourceID   string
	UsageCount int
	WinCount   int
	DeletedAt  *string
	CreatedAt  string
	UpdatedAt  string
}

const pbCorpusCols = `id, product_id, category, title, content, meta_json, tags_json, source_type, source_id, usage_count, win_count, deleted_at, created_at, updated_at`

func scanPlaybookCorpus(row interface{ Scan(dest ...any) error }) (PlaybookCorpusRow, error) {
	var c PlaybookCorpusRow
	var productID, deletedAt sql.NullString
	err := row.Scan(
		&c.ID, &productID, &c.Category, &c.Title, &c.Content, &c.MetaJSON, &c.TagsJSON,
		&c.SourceType, &c.SourceID, &c.UsageCount, &c.WinCount, &deletedAt, &c.CreatedAt, &c.UpdatedAt,
	)
	if err != nil {
		return c, err
	}
	if productID.Valid {
		v := productID.String
		c.ProductID = &v
	}
	if deletedAt.Valid {
		v := deletedAt.String
		c.DeletedAt = &v
	}
	if c.MetaJSON == "" {
		c.MetaJSON = "{}"
	}
	if c.TagsJSON == "" {
		c.TagsJSON = "[]"
	}
	if c.SourceType == "" {
		c.SourceType = "manual"
	}
	return c, nil
}

// ListPlaybookCorpus filters by product/category/keyword and orders by proven
// winning usage first, then total citations.
func (s *Store) ListPlaybookCorpus(productID, category, query string) ([]PlaybookCorpusRow, error) {
	q := strings.TrimSpace(query)
	like := "%" + q + "%"
	rows, err := s.Reader().Query(`SELECT `+pbCorpusCols+` FROM playbook_corpus
		WHERE deleted_at IS NULL
		  AND (? = '' OR product_id = ?)
		  AND (? = '' OR category = ?)
		  AND (? = '' OR title LIKE ? OR content LIKE ? OR tags_json LIKE ?)
		ORDER BY win_count DESC, usage_count DESC, updated_at DESC, rowid DESC`,
		productID, productID, category, category, q, like, like, like)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []PlaybookCorpusRow{}
	for rows.Next() {
		c, err := scanPlaybookCorpus(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, c)
	}
	return out, rows.Err()
}

func (s *Store) GetPlaybookCorpus(id string) (PlaybookCorpusRow, error) {
	return scanPlaybookCorpus(s.Reader().QueryRow(`SELECT `+pbCorpusCols+` FROM playbook_corpus WHERE id = ?`, id))
}

func (s *Store) InsertPlaybookCorpus(c PlaybookCorpusRow) error {
	if c.MetaJSON == "" {
		c.MetaJSON = "{}"
	}
	if c.TagsJSON == "" {
		c.TagsJSON = "[]"
	}
	if c.SourceType == "" {
		c.SourceType = "manual"
	}
	_, err := s.DB.Exec(`INSERT INTO playbook_corpus (`+pbCorpusCols+`) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`,
		c.ID, c.ProductID, c.Category, c.Title, c.Content, c.MetaJSON, c.TagsJSON,
		c.SourceType, c.SourceID, c.UsageCount, c.WinCount, c.CreatedAt, c.UpdatedAt)
	return err
}

func (s *Store) UpdatePlaybookCorpus(c PlaybookCorpusRow) error {
	if c.MetaJSON == "" {
		c.MetaJSON = "{}"
	}
	if c.TagsJSON == "" {
		c.TagsJSON = "[]"
	}
	res, err := s.DB.Exec(`UPDATE playbook_corpus
		SET product_id = ?, category = ?, title = ?, content = ?, meta_json = ?, tags_json = ?,
		    source_type = ?, source_id = ?, updated_at = ?
		WHERE id = ?`,
		c.ProductID, c.Category, c.Title, c.Content, c.MetaJSON, c.TagsJSON,
		c.SourceType, c.SourceID, c.UpdatedAt, c.ID)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

func (s *Store) IncrementCorpusUsage(id string, delta int) error {
	if delta == 0 {
		return nil
	}
	_, err := s.DB.Exec(`UPDATE playbook_corpus SET usage_count = MAX(0, usage_count + ?), updated_at = ? WHERE id = ?`, delta, NowISO(), id)
	return err
}

func (s *Store) IncrementCorpusWin(id string, delta int) error {
	if delta == 0 {
		return nil
	}
	_, err := s.DB.Exec(`UPDATE playbook_corpus SET win_count = MAX(0, win_count + ?), updated_at = ? WHERE id = ?`, delta, NowISO(), id)
	return err
}

func (s *Store) SoftDeletePlaybookCorpus(id, now string) error {
	res, err := s.DB.Exec(`UPDATE playbook_corpus SET deleted_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL`, now, now, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return nil
}
