package store

import (
	"database/sql"
	"fmt"
)

type PlaybookReviewRow struct {
	ID          string
	ScriptID    string
	ProductID   string
	CutVersion  string
	VideoPath   string
	CutNotes    string
	Verdict     string
	ReportJSON  string
	ManualNotes string
	CreatedAt   string
	UpdatedAt   string
}

type PlaybookPublicationRow struct {
	ID               string
	ScriptID         string
	ProductID        string
	Platform         string
	ChannelAccountID *string
	PlatformItemID   string
	PublishedURL     string
	PublishedAt      string
	MetricsJSON      string
	RetroJSON        string
	Status           string
	CreatedAt        string
	UpdatedAt        string
}

const pbReviewCols = `id, script_id, product_id, cut_version, video_path, cut_notes, verdict, report_json, manual_notes, created_at, updated_at`

func scanPlaybookReview(row interface{ Scan(dest ...any) error }) (PlaybookReviewRow, error) {
	var r PlaybookReviewRow
	err := row.Scan(
		&r.ID, &r.ScriptID, &r.ProductID, &r.CutVersion, &r.VideoPath,
		&r.CutNotes, &r.Verdict, &r.ReportJSON, &r.ManualNotes, &r.CreatedAt, &r.UpdatedAt,
	)
	return r, err
}

func (s *Store) ListPlaybookReviews(productID, scriptID string) ([]PlaybookReviewRow, error) {
	rows, err := s.DB.Query(`SELECT `+pbReviewCols+` FROM playbook_reviews
		WHERE (? = '' OR product_id = ?) AND (? = '' OR script_id = ?)
		ORDER BY created_at DESC, rowid DESC`, productID, productID, scriptID, scriptID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []PlaybookReviewRow{}
	for rows.Next() {
		r, err := scanPlaybookReview(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

func (s *Store) GetPlaybookReview(id string) (PlaybookReviewRow, error) {
	return scanPlaybookReview(s.DB.QueryRow(`SELECT `+pbReviewCols+` FROM playbook_reviews WHERE id = ?`, id))
}

func (s *Store) NextCutVersion(scriptID string) string {
	var n int
	_ = s.DB.QueryRow(`SELECT COUNT(*) FROM playbook_reviews WHERE script_id = ?`, scriptID).Scan(&n)
	return fmt.Sprintf("V%d", n+1)
}

func (s *Store) InsertPlaybookReview(r PlaybookReviewRow) error {
	_, err := s.DB.Exec(
		`INSERT INTO playbook_reviews (`+pbReviewCols+`) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		r.ID, r.ScriptID, r.ProductID, r.CutVersion, r.VideoPath, r.CutNotes,
		r.Verdict, r.ReportJSON, r.ManualNotes, r.CreatedAt, r.UpdatedAt,
	)
	return err
}

func (s *Store) UpdatePlaybookReview(r PlaybookReviewRow) error {
	res, err := s.DB.Exec(
		`UPDATE playbook_reviews
		 SET video_path = ?, cut_notes = ?, verdict = ?, report_json = ?, manual_notes = ?, updated_at = ?
		 WHERE id = ?`,
		r.VideoPath, r.CutNotes, r.Verdict, r.ReportJSON, r.ManualNotes, r.UpdatedAt, r.ID,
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

const pbPubCols = `id, script_id, product_id, platform, channel_account_id, platform_item_id, published_url, published_at, metrics_json, retro_json, status, created_at, updated_at`

func scanPlaybookPub(row interface{ Scan(dest ...any) error }) (PlaybookPublicationRow, error) {
	var r PlaybookPublicationRow
	var chID sql.NullString
	err := row.Scan(
		&r.ID, &r.ScriptID, &r.ProductID, &r.Platform, &chID, &r.PlatformItemID,
		&r.PublishedURL, &r.PublishedAt, &r.MetricsJSON, &r.RetroJSON, &r.Status,
		&r.CreatedAt, &r.UpdatedAt,
	)
	if err != nil {
		return r, err
	}
	if chID.Valid {
		s := chID.String
		r.ChannelAccountID = &s
	}
	return r, nil
}

func (s *Store) ListPlaybookPublications(productID string) ([]PlaybookPublicationRow, error) {
	rows, err := s.DB.Query(`SELECT `+pbPubCols+` FROM playbook_publications
		WHERE (? = '' OR product_id = ?)
		ORDER BY updated_at DESC, rowid DESC`, productID, productID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []PlaybookPublicationRow{}
	for rows.Next() {
		r, err := scanPlaybookPub(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

func (s *Store) GetPlaybookPublication(id string) (PlaybookPublicationRow, error) {
	return scanPlaybookPub(s.DB.QueryRow(`SELECT `+pbPubCols+` FROM playbook_publications WHERE id = ?`, id))
}

func (s *Store) InsertPlaybookPublication(r PlaybookPublicationRow) error {
	if r.MetricsJSON == "" {
		r.MetricsJSON = "{}"
	}
	_, err := s.DB.Exec(
		`INSERT INTO playbook_publications (`+pbPubCols+`) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		r.ID, r.ScriptID, r.ProductID, r.Platform, r.ChannelAccountID, r.PlatformItemID,
		r.PublishedURL, r.PublishedAt, r.MetricsJSON, r.RetroJSON, r.Status, r.CreatedAt, r.UpdatedAt,
	)
	return err
}

func (s *Store) UpdatePlaybookPublication(r PlaybookPublicationRow) error {
	if r.MetricsJSON == "" {
		r.MetricsJSON = "{}"
	}
	res, err := s.DB.Exec(
		`UPDATE playbook_publications
		 SET platform = ?, channel_account_id = ?, platform_item_id = ?, published_url = ?,
		     published_at = ?, metrics_json = ?, retro_json = ?, status = ?, updated_at = ?
		 WHERE id = ?`,
		r.Platform, r.ChannelAccountID, r.PlatformItemID, r.PublishedURL,
		r.PublishedAt, r.MetricsJSON, r.RetroJSON, r.Status, r.UpdatedAt, r.ID,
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

func (s *Store) CountReviewAndPubs() (pendingReviews int, publications int) {
	_ = s.DB.QueryRow(`SELECT COUNT(*) FROM playbook_reviews WHERE verdict != 'approved'`).Scan(&pendingReviews)
	_ = s.DB.QueryRow(`SELECT COUNT(*) FROM playbook_publications`).Scan(&publications)
	return pendingReviews, publications
}
