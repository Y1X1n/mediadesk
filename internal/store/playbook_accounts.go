package store

import (
	"database/sql"
	"time"
)

type PlaybookAccountRow struct {
	ID              string
	ProductID       string
	Platform        string
	PoolGroup       string
	Handle          string
	DisplayName     string
	ProfileURL      string
	FollowerCount   int64
	Grade           string
	CTJSON          string
	RecentWorksJSON string
	Notes           string
	DeletedAt       *string
	CreatedAt       string
	UpdatedAt       string
}

const pbAccountCols = `id, product_id, platform, pool_group, handle, display_name, profile_url, follower_count, grade, ct_json, recent_works_json, notes, deleted_at, created_at, updated_at`

func scanPlaybookAccount(row interface{ Scan(dest ...any) error }) (PlaybookAccountRow, error) {
	var a PlaybookAccountRow
	var deletedAt sql.NullString
	err := row.Scan(
		&a.ID, &a.ProductID, &a.Platform, &a.PoolGroup, &a.Handle, &a.DisplayName,
		&a.ProfileURL, &a.FollowerCount, &a.Grade, &a.CTJSON, &a.RecentWorksJSON,
		&a.Notes, &deletedAt, &a.CreatedAt, &a.UpdatedAt,
	)
	if err != nil {
		return a, err
	}
	if deletedAt.Valid {
		v := deletedAt.String
		a.DeletedAt = &v
	}
	if a.Grade == "" {
		a.Grade = "pending"
	}
	if a.CTJSON == "" {
		a.CTJSON = "{}"
	}
	if a.RecentWorksJSON == "" {
		a.RecentWorksJSON = "[]"
	}
	return a, nil
}

func (s *Store) ListPlaybookAccounts(productID, poolGroup string) ([]PlaybookAccountRow, error) {
	rows, err := s.Reader().Query(`SELECT `+pbAccountCols+` FROM playbook_accounts
		WHERE deleted_at IS NULL AND (? = '' OR product_id = ?) AND (? = '' OR pool_group = ?)
		ORDER BY CASE pool_group WHEN 'core_peer' THEN 0 WHEN 'adjacent' THEN 1 WHEN 'dark_horse' THEN 2 ELSE 3 END,
		         grade ASC, updated_at DESC, rowid DESC`, productID, productID, poolGroup, poolGroup)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []PlaybookAccountRow{}
	for rows.Next() {
		a, err := scanPlaybookAccount(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, a)
	}
	return out, rows.Err()
}

func (s *Store) GetPlaybookAccount(id string) (PlaybookAccountRow, error) {
	return scanPlaybookAccount(s.Reader().QueryRow(`SELECT `+pbAccountCols+` FROM playbook_accounts WHERE id = ?`, id))
}

func (s *Store) InsertPlaybookAccount(a PlaybookAccountRow) error {
	if a.Grade == "" {
		a.Grade = "pending"
	}
	if a.PoolGroup == "" {
		a.PoolGroup = "core_peer"
	}
	if a.CTJSON == "" {
		a.CTJSON = "{}"
	}
	if a.RecentWorksJSON == "" {
		a.RecentWorksJSON = "[]"
	}
	_, err := s.DB.Exec(`INSERT INTO playbook_accounts (`+pbAccountCols+`) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`,
		a.ID, a.ProductID, a.Platform, a.PoolGroup, a.Handle, a.DisplayName, a.ProfileURL,
		a.FollowerCount, a.Grade, a.CTJSON, a.RecentWorksJSON, a.Notes, a.CreatedAt, a.UpdatedAt)
	return err
}

func (s *Store) UpdatePlaybookAccount(a PlaybookAccountRow) error {
	if a.Grade == "" {
		a.Grade = "pending"
	}
	if a.CTJSON == "" {
		a.CTJSON = "{}"
	}
	if a.RecentWorksJSON == "" {
		a.RecentWorksJSON = "[]"
	}
	res, err := s.DB.Exec(`UPDATE playbook_accounts
		SET platform = ?, pool_group = ?, handle = ?, display_name = ?, profile_url = ?, follower_count = ?,
		    grade = ?, ct_json = ?, recent_works_json = ?, notes = ?, updated_at = ?
		WHERE id = ?`,
		a.Platform, a.PoolGroup, a.Handle, a.DisplayName, a.ProfileURL, a.FollowerCount,
		a.Grade, a.CTJSON, a.RecentWorksJSON, a.Notes, a.UpdatedAt, a.ID)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

func (s *Store) SavePlaybookAccountCT(id, grade, ctJSON, recentWorksJSON string, followerCount int64, now string) error {
	if ctJSON == "" {
		ctJSON = "{}"
	}
	if recentWorksJSON == "" {
		recentWorksJSON = "[]"
	}
	res, err := s.DB.Exec(`UPDATE playbook_accounts
		SET grade = ?, ct_json = ?, recent_works_json = ?, follower_count = ?, updated_at = ?
		WHERE id = ? AND deleted_at IS NULL`, grade, ctJSON, recentWorksJSON, followerCount, now, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

func (s *Store) SoftDeletePlaybookAccount(id, now string) error {
	res, err := s.DB.Exec(`UPDATE playbook_accounts SET deleted_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL`, now, now, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

func TrashExpiry(deletedAt string) string {
	t, err := time.Parse(time.RFC3339Nano, deletedAt)
	if err != nil {
		if t2, e2 := time.Parse("2006-01-02T15:04:05.000Z", deletedAt); e2 == nil {
			t = t2
		} else {
			return ""
		}
	}
	return t.AddDate(0, 0, 30).UTC().Format("2006-01-02T15:04:05.000Z")
}
