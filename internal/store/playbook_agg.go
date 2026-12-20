package store

import (
	"database/sql"
)

type PlaybookProductStatsRow struct {
	PlaybookProductRow
	FactCount  int
	IdeaCount  int
	StaleCount int
}

// ListPlaybookProductsWithStats loads products with fact, idea and stale
// counts in a single SQL query on the concurrent read pool (zero N+1 queries).
func (s *Store) ListPlaybookProductsWithStats(accountID string) ([]PlaybookProductStatsRow, error) {
	rows, err := s.Reader().Query(`
SELECT
  p.id, p.account_id, p.name, p.code, p.market, p.platform,
  p.audience_note, p.allowed_formats_json, p.blocked_formats_json,
  p.fact_revision, p.created_at, p.updated_at, p.rules_json,
  (SELECT COUNT(*) FROM playbook_facts f WHERE f.product_id = p.id) AS fact_count,
  (SELECT COUNT(*) FROM playbook_ideas i WHERE i.product_id = p.id AND i.deleted_at IS NULL) AS idea_count,
  (SELECT COUNT(*) FROM playbook_ideas i
     WHERE i.product_id = p.id AND i.deleted_at IS NULL
       AND i.state IN ('active', 'promoted')
       AND i.reviewed_fact_rev < p.fact_revision) AS stale_count
FROM playbook_products p
WHERE (? = '' OR p.account_id = ?)
ORDER BY p.updated_at DESC, p.rowid DESC`, accountID, accountID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []PlaybookProductStatsRow{}
	for rows.Next() {
		var r PlaybookProductStatsRow
		var accountIDVal sql.NullString
		var allowedRaw, blockedRaw string
		if err := rows.Scan(
			&r.ID, &accountIDVal, &r.Name, &r.Code, &r.Market, &r.Platform,
			&r.AudienceNote, &allowedRaw, &blockedRaw, &r.FactRevision, &r.CreatedAt, &r.UpdatedAt, &r.RulesJSON,
			&r.FactCount, &r.IdeaCount, &r.StaleCount,
		); err != nil {
			return nil, err
		}
		if r.RulesJSON == "" {
			r.RulesJSON = "{}"
		}
		if accountIDVal.Valid {
			v := accountIDVal.String
			r.AccountID = &v
		}
		r.AllowedFormats = decodeStringList(allowedRaw)
		r.BlockedFormats = decodeStringList(blockedRaw)
		out = append(out, r)
	}
	return out, rows.Err()
}

// CountPlaybookRefTiers aggregates reference counts by tier in one query.
func (s *Store) CountPlaybookRefTiers(productID string) map[string]int {
	counts := map[string]int{"all": 0, "own_mother": 0, "competitor": 0, "cross_category": 0}
	rows, err := s.Reader().Query(`
SELECT tier, COUNT(*) FROM playbook_references
WHERE deleted_at IS NULL AND (? = '' OR product_id = ?)
GROUP BY tier`, productID, productID)
	if err != nil {
		return counts
	}
	defer rows.Close()
	for rows.Next() {
		var tier string
		var n int
		if rows.Scan(&tier, &n) == nil {
			counts[tier] = n
			counts["all"] += n
		}
	}
	return counts
}

// FindPlaybookRefByURL returns an existing reference row ID if the normalized
// URL is already stored (used to deduplicate browser network captures).
func (s *Store) FindPlaybookRefByURL(url string) (string, bool) {
	if url == "" {
		return "", false
	}
	var id string
	if err := s.Reader().QueryRow(`SELECT id FROM playbook_references WHERE url = ? AND deleted_at IS NULL LIMIT 1`, url).Scan(&id); err == nil && id != "" {
		return id, true
	}
	return "", false
}

// ---------- Agent Run Log ----------

type AgentRunRow struct {
	ID         string
	Kind       string
	ProductID  *string
	Status     string
	Summary    string
	StepsJSON  string
	ResultJSON string
	ErrorText  string
	DurationMs int64
	CreatedAt  string
	UpdatedAt  string
}

const agentRunCols = `id, kind, product_id, status, summary, steps_json, result_json, error_text, duration_ms, created_at, updated_at`

func scanAgentRun(row interface{ Scan(dest ...any) error }) (AgentRunRow, error) {
	var r AgentRunRow
	var pid sql.NullString
	err := row.Scan(
		&r.ID, &r.Kind, &pid, &r.Status, &r.Summary,
		&r.StepsJSON, &r.ResultJSON, &r.ErrorText, &r.DurationMs, &r.CreatedAt, &r.UpdatedAt,
	)
	if err != nil {
		return r, err
	}
	if pid.Valid {
		v := pid.String
		r.ProductID = &v
	}
	return r, nil
}

func (s *Store) InsertAgentRun(r AgentRunRow) error {
	if r.StepsJSON == "" {
		r.StepsJSON = "[]"
	}
	if r.ResultJSON == "" {
		r.ResultJSON = "{}"
	}
	_, err := s.DB.Exec(
		`INSERT INTO agent_runs (`+agentRunCols+`) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		r.ID, r.Kind, r.ProductID, r.Status, r.Summary, r.StepsJSON, r.ResultJSON,
		r.ErrorText, r.DurationMs, r.CreatedAt, r.UpdatedAt,
	)
	return err
}

func (s *Store) UpdateAgentRun(r AgentRunRow) error {
	if r.StepsJSON == "" {
		r.StepsJSON = "[]"
	}
	if r.ResultJSON == "" {
		r.ResultJSON = "{}"
	}
	_, err := s.DB.Exec(
		`UPDATE agent_runs SET status = ?, summary = ?, steps_json = ?, result_json = ?, error_text = ?, duration_ms = ?, updated_at = ? WHERE id = ?`,
		r.Status, r.Summary, r.StepsJSON, r.ResultJSON, r.ErrorText, r.DurationMs, r.UpdatedAt, r.ID,
	)
	return err
}

func (s *Store) ListAgentRuns(limit int) ([]AgentRunRow, error) {
	if limit <= 0 || limit > 100 {
		limit = 20
	}
	rows, err := s.Reader().Query(`SELECT `+agentRunCols+` FROM agent_runs ORDER BY created_at DESC, rowid DESC LIMIT ?`, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []AgentRunRow{}
	for rows.Next() {
		r, err := scanAgentRun(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

func (s *Store) GetAgentRun(id string) (AgentRunRow, error) {
	return scanAgentRun(s.Reader().QueryRow(`SELECT `+agentRunCols+` FROM agent_runs WHERE id = ?`, id))
}
