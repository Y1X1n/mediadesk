package store

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
)

type PlaybookProductRow struct {
	ID             string
	AccountID      *string
	Name           string
	Code           string
	Market         string
	Platform       string
	AudienceNote   string
	AllowedFormats []string
	BlockedFormats []string
	RulesJSON      string
	FactRevision   int
	CreatedAt      string
	UpdatedAt      string
}

type PlaybookFactRow struct {
	ProductID  string
	FieldKey   string
	ValueText  string
	Status     string
	SourceNote string
	UpdatedAt  string
}

type PlaybookFactChangeRow struct {
	ID          string
	ProductID   string
	Revision    int
	FieldKey    string
	OldValue    string
	NewValue    string
	OldStatus   string
	NewStatus   string
	SourceNote  string
	ImpactLevel int
	CreatedAt   string
}

type PlaybookIdeaRow struct {
	ID              string
	ProductID       string
	Code            string
	IdeaJSON        string
	ScoresJSON      string
	FactConflict    bool
	State           string
	ReviewedFactRev int
	ProjectID       *string
	DeletedAt       *string
	CreatedAt       string
	UpdatedAt       string
}

func decodeStringList(raw string) []string {
	var out []string
	if json.Unmarshal([]byte(raw), &out) != nil || out == nil {
		return []string{}
	}
	return out
}

func encodeStringList(items []string) string {
	if items == nil {
		items = []string{}
	}
	b, _ := json.Marshal(items)
	return string(b)
}

func scanProductRow(row interface{ Scan(dest ...any) error }) (PlaybookProductRow, error) {
	var p PlaybookProductRow
	var accountID sql.NullString
	var allowedRaw, blockedRaw string
	err := row.Scan(
		&p.ID, &accountID, &p.Name, &p.Code, &p.Market, &p.Platform,
		&p.AudienceNote, &allowedRaw, &blockedRaw, &p.FactRevision, &p.CreatedAt, &p.UpdatedAt, &p.RulesJSON,
	)
	if err != nil {
		return p, err
	}
	if accountID.Valid {
		s := accountID.String
		p.AccountID = &s
	}
	p.AllowedFormats = decodeStringList(allowedRaw)
	p.BlockedFormats = decodeStringList(blockedRaw)
	if p.RulesJSON == "" {
		p.RulesJSON = "{}"
	}
	return p, nil
}

const productCols = `id, account_id, name, code, market, platform, audience_note, allowed_formats_json, blocked_formats_json, fact_revision, created_at, updated_at, rules_json`

func (s *Store) ListPlaybookProducts(accountID string) ([]PlaybookProductRow, error) {
	rows, err := s.DB.Query(`SELECT `+productCols+` FROM playbook_products
		WHERE (? = '' OR account_id = ?)
		ORDER BY updated_at DESC, rowid DESC`, accountID, accountID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []PlaybookProductRow{}
	for rows.Next() {
		p, err := scanProductRow(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, p)
	}
	return out, rows.Err()
}

func (s *Store) GetPlaybookProduct(id string) (PlaybookProductRow, error) {
	return scanProductRow(s.DB.QueryRow(`SELECT `+productCols+` FROM playbook_products WHERE id = ?`, id))
}

func (s *Store) InsertPlaybookProduct(p PlaybookProductRow) error {
	if p.RulesJSON == "" {
		p.RulesJSON = "{}"
	}
	_, err := s.DB.Exec(
		`INSERT INTO playbook_products (`+productCols+`) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		p.ID, p.AccountID, p.Name, p.Code, p.Market, p.Platform,
		p.AudienceNote, encodeStringList(p.AllowedFormats), encodeStringList(p.BlockedFormats),
		p.FactRevision, p.CreatedAt, p.UpdatedAt, p.RulesJSON,
	)
	return err
}

func (s *Store) UpdatePlaybookProduct(p PlaybookProductRow) error {
	if p.RulesJSON == "" {
		p.RulesJSON = "{}"
	}
	res, err := s.DB.Exec(
		`UPDATE playbook_products
		 SET account_id = ?, name = ?, code = ?, market = ?, platform = ?,
		     audience_note = ?, allowed_formats_json = ?, blocked_formats_json = ?, rules_json = ?, updated_at = ?
		 WHERE id = ?`,
		p.AccountID, p.Name, p.Code, p.Market, p.Platform,
		p.AudienceNote, encodeStringList(p.AllowedFormats), encodeStringList(p.BlockedFormats),
		p.RulesJSON, p.UpdatedAt, p.ID,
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

func (s *Store) ListPlaybookFacts(productID string) ([]PlaybookFactRow, error) {
	rows, err := s.DB.Query(
		`SELECT product_id, field_key, value_text, status, source_note, updated_at
		 FROM playbook_facts WHERE product_id = ? ORDER BY field_key ASC`, productID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []PlaybookFactRow{}
	for rows.Next() {
		var f PlaybookFactRow
		if err := rows.Scan(&f.ProductID, &f.FieldKey, &f.ValueText, &f.Status, &f.SourceNote, &f.UpdatedAt); err != nil {
			return nil, err
		}
		out = append(out, f)
	}
	return out, rows.Err()
}

func (s *Store) ListPlaybookFactChanges(productID string, limit int) ([]PlaybookFactChangeRow, error) {
	if limit <= 0 {
		limit = 50
	}
	rows, err := s.DB.Query(
		`SELECT id, product_id, revision, field_key, old_value, new_value, old_status, new_status, source_note, impact_level, created_at
		 FROM playbook_fact_changes WHERE product_id = ? ORDER BY revision DESC, rowid DESC LIMIT ?`, productID, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []PlaybookFactChangeRow{}
	for rows.Next() {
		var c PlaybookFactChangeRow
		if err := rows.Scan(&c.ID, &c.ProductID, &c.Revision, &c.FieldKey, &c.OldValue, &c.NewValue, &c.OldStatus, &c.NewStatus, &c.SourceNote, &c.ImpactLevel, &c.CreatedAt); err != nil {
			return nil, err
		}
		out = append(out, c)
	}
	return out, rows.Err()
}

// UpsertPlaybookFact atomically persists one fact update, bumps fact_revision
// when impact > 0, and appends a change-log row without silently overwriting.
func (s *Store) UpsertPlaybookFact(productID string, expectedRev int, fact PlaybookFactRow, changeID string, impact int) (int, *PlaybookFactChangeRow, error) {
	tx, err := s.DB.Begin()
	if err != nil {
		return 0, nil, err
	}
	defer tx.Rollback()

	var currentRev int
	if err := tx.QueryRow(`SELECT fact_revision FROM playbook_products WHERE id = ?`, productID).Scan(&currentRev); err != nil {
		return 0, nil, err
	}
	if expectedRev > 0 && currentRev != expectedRev {
		return currentRev, nil, ErrConflict
	}

	var oldVal, oldStatus string
	err = tx.QueryRow(`SELECT value_text, status FROM playbook_facts WHERE product_id = ? AND field_key = ?`,
		productID, fact.FieldKey).Scan(&oldVal, &oldStatus)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return 0, nil, err
	}
	if errors.Is(err, sql.ErrNoRows) {
		oldStatus = "unknown"
	}

	now := fact.UpdatedAt
	if now == "" {
		now = NowISO()
	}
	if _, err := tx.Exec(
		`INSERT INTO playbook_facts (product_id, field_key, value_text, status, source_note, updated_at)
		 VALUES (?, ?, ?, ?, ?, ?)
		 ON CONFLICT(product_id, field_key) DO UPDATE SET
		   value_text = excluded.value_text,
		   status = excluded.status,
		   source_note = excluded.source_note,
		   updated_at = excluded.updated_at`,
		productID, fact.FieldKey, fact.ValueText, fact.Status, fact.SourceNote, now,
	); err != nil {
		return 0, nil, err
	}

	nextRev := currentRev
	var recorded *PlaybookFactChangeRow
	if impact > 0 {
		nextRev = currentRev + 1
		if _, err := tx.Exec(`UPDATE playbook_products SET fact_revision = ?, updated_at = ? WHERE id = ?`, nextRev, now, productID); err != nil {
			return 0, nil, err
		}
		chg := PlaybookFactChangeRow{
			ID: changeID, ProductID: productID, Revision: nextRev, FieldKey: fact.FieldKey,
			OldValue: oldVal, NewValue: fact.ValueText, OldStatus: oldStatus, NewStatus: fact.Status,
			SourceNote: fact.SourceNote, ImpactLevel: impact, CreatedAt: now,
		}
		if _, err := tx.Exec(
			`INSERT INTO playbook_fact_changes (id, product_id, revision, field_key, old_value, new_value, old_status, new_status, source_note, impact_level, created_at)
			 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			chg.ID, chg.ProductID, chg.Revision, chg.FieldKey, chg.OldValue, chg.NewValue,
			chg.OldStatus, chg.NewStatus, chg.SourceNote, chg.ImpactLevel, chg.CreatedAt,
		); err != nil {
			return 0, nil, err
		}
		recorded = &chg
	} else {
		if _, err := tx.Exec(`UPDATE playbook_products SET updated_at = ? WHERE id = ?`, now, productID); err != nil {
			return 0, nil, err
		}
	}

	if err := tx.Commit(); err != nil {
		return 0, nil, err
	}
	return nextRev, recorded, nil
}

var ErrConflict = errors.New("conflict")

const ideaCols = `id, product_id, code, idea_json, scores_json, fact_conflict, state, reviewed_fact_rev, project_id, created_at, updated_at, deleted_at`

func scanIdeaRow(row interface{ Scan(dest ...any) error }) (PlaybookIdeaRow, error) {
	var r PlaybookIdeaRow
	var conflictInt int
	var projectID, deletedAt sql.NullString
	err := row.Scan(
		&r.ID, &r.ProductID, &r.Code, &r.IdeaJSON, &r.ScoresJSON,
		&conflictInt, &r.State, &r.ReviewedFactRev, &projectID, &r.CreatedAt, &r.UpdatedAt, &deletedAt,
	)
	if err != nil {
		return r, err
	}
	r.FactConflict = conflictInt != 0
	if projectID.Valid {
		s := projectID.String
		r.ProjectID = &s
	}
	if deletedAt.Valid {
		s := deletedAt.String
		r.DeletedAt = &s
	}
	return r, nil
}

func (s *Store) ListPlaybookIdeas(productID string) ([]PlaybookIdeaRow, error) {
	rows, err := s.DB.Query(`SELECT `+ideaCols+` FROM playbook_ideas WHERE product_id = ? AND deleted_at IS NULL ORDER BY code ASC, created_at DESC`, productID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []PlaybookIdeaRow{}
	for rows.Next() {
		r, err := scanIdeaRow(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

func (s *Store) GetPlaybookIdea(id string) (PlaybookIdeaRow, error) {
	return scanIdeaRow(s.DB.QueryRow(`SELECT `+ideaCols+` FROM playbook_ideas WHERE id = ?`, id))
}

func (s *Store) NextPlaybookIdeaCode(productID string) (string, error) {
	var count int
	if err := s.DB.QueryRow(`SELECT COUNT(*) FROM playbook_ideas WHERE product_id = ?`, productID).Scan(&count); err != nil {
		return "", err
	}
	return fmt.Sprintf("C%02d", count+1), nil
}

func (s *Store) InsertPlaybookIdea(r PlaybookIdeaRow) error {
	conflict := 0
	if r.FactConflict {
		conflict = 1
	}
	_, err := s.DB.Exec(
		`INSERT INTO playbook_ideas (id, product_id, code, idea_json, scores_json, fact_conflict, state, reviewed_fact_rev, project_id, created_at, updated_at)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		r.ID, r.ProductID, r.Code, r.IdeaJSON, r.ScoresJSON, conflict, r.State,
		r.ReviewedFactRev, r.ProjectID, r.CreatedAt, r.UpdatedAt,
	)
	return err
}

func (s *Store) UpdatePlaybookIdea(r PlaybookIdeaRow) error {
	conflict := 0
	if r.FactConflict {
		conflict = 1
	}
	res, err := s.DB.Exec(
		`UPDATE playbook_ideas
		 SET idea_json = ?, scores_json = ?, fact_conflict = ?, state = ?, reviewed_fact_rev = ?, project_id = ?, updated_at = ?
		 WHERE id = ?`,
		r.IdeaJSON, r.ScoresJSON, conflict, r.State, r.ReviewedFactRev, r.ProjectID, r.UpdatedAt, r.ID,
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

func (s *Store) DeletePlaybookIdea(id string) error {
	res, err := s.DB.Exec(`DELETE FROM playbook_ideas WHERE id = ?`, id)
	if err != nil {
		return err
	}
	n, _ := res.RowsAffected()
	if n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

func (s *Store) SoftDeletePlaybookIdea(id, now string) error {
	res, err := s.DB.Exec(`UPDATE playbook_ideas SET deleted_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL`, now, now, id)
	if err != nil {
		return err
	}
	n, _ := res.RowsAffected()
	if n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

func (s *Store) CountPlaybookSummary() (products int, ideas int, staleIdeas int) {
	_ = s.DB.QueryRow(`SELECT COUNT(*) FROM playbook_products`).Scan(&products)
	_ = s.DB.QueryRow(`SELECT COUNT(*) FROM playbook_ideas WHERE deleted_at IS NULL AND state IN ('active', 'promoted')`).Scan(&ideas)
	_ = s.DB.QueryRow(`
		SELECT COUNT(*)
		FROM playbook_ideas i
		JOIN playbook_products p ON p.id = i.product_id
		WHERE i.deleted_at IS NULL AND i.state IN ('active', 'promoted') AND i.reviewed_fact_rev < p.fact_revision`).Scan(&staleIdeas)
	return products, ideas, staleIdeas
}
