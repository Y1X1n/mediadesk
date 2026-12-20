package store

import (
	"database/sql"
)

type DirectorSpan struct {
	EvidenceID, SourceID, SourceRevision, Role, ExcerptHash string
	StartMS, EndMS                                          *int64
	Paragraph                                               int
}

type directorReader interface {
	QueryRow(string, ...any) *sql.Row
}

// DirectorWorkspace reads the canonical row; legacy settings are imported once by the migration.
func DirectorWorkspace(q directorReader, projectID string) ([]byte, error) {
	var state []byte
	err := q.QueryRow(`SELECT state_json FROM director_workspaces WHERE project_id=?`, projectID).Scan(&state)
	return state, err
}

func SaveDirectorWorkspace(tx *sql.Tx, projectID string, state []byte) error {
	_, err := tx.Exec(`INSERT INTO director_workspaces(project_id,state_json,updated_at) VALUES(?,?,?)
        ON CONFLICT(project_id) DO UPDATE SET state_json=excluded.state_json,updated_at=excluded.updated_at`, projectID, string(state), NowISO())
	return err
}

// SaveDirectorSpans stores immutable locators, not copies of source text.
func SaveDirectorSpans(tx *sql.Tx, projectID, proposalRevision string, spans []DirectorSpan) error {
	for _, span := range spans {
		if _, err := tx.Exec(`INSERT INTO director_evidence(project_id,proposal_revision,evidence_id,source_id,source_revision,role,excerpt_hash,start_ms,end_ms,paragraph)
            VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(project_id,proposal_revision,evidence_id) DO NOTHING`, projectID, proposalRevision,
			span.EvidenceID, span.SourceID, span.SourceRevision, span.Role, span.ExcerptHash, span.StartMS, span.EndMS, span.Paragraph); err != nil {
			return err
		}
	}
	return nil
}
