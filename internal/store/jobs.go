package store

import (
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"fmt"
	"time"
)

// Job states form a one-way lifecycle with explicit recovery edges.
const (
	JobQueued      = "queued"
	JobRunning     = "running"
	JobDone        = "done"
	JobPartial     = "partial"
	JobFailed      = "failed"
	JobCancelled   = "cancelled"
	JobInterrupted = "interrupted"
)

// Error codes classify failures so callers never bypass auth/rate limits.
const (
	ErrCodeAuth        = "auth"
	ErrCodeRateLimit   = "ratelimit"
	ErrCodeNetwork     = "network"
	ErrCodeNotFound    = "notfound"
	ErrCodeParse       = "parse"
	ErrCodeUnsupported = "unsupported"
)

type Job struct {
	ID             string  `json:"id"`
	SourceID       string  `json:"sourceId"`
	Type           string  `json:"type"`
	State          string  `json:"state"`
	Cursor         string  `json:"cursor"`
	Attempts       int     `json:"attempts"`
	NextRunAt      *string `json:"nextRunAt"`
	ErrorCode      string  `json:"errorCode"`
	ErrorText      string  `json:"errorText"`
	IdempotencyKey string  `json:"idempotencyKey"`
	PayloadJSON    string  `json:"payloadJson"`
	Total          int     `json:"total"`
	Done           int     `json:"done"`
	Summary        string  `json:"summary"`
	CreatedAt      string  `json:"createdAt"`
	StartedAt      *string `json:"startedAt"`
	FinishedAt     *string `json:"finishedAt"`
	UpdatedAt      string  `json:"updatedAt"`
}

type JobItem struct {
	JobID     string `json:"jobId"`
	WorkID    string `json:"workId"`
	Title     string `json:"title"`
	Status    string `json:"status"`
	Stage     string `json:"stage"`
	Error     string `json:"error"`
	UpdatedAt string `json:"updatedAt"`
}

func jobID() string {
	b := make([]byte, 16)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}

// CreateJob inserts a queued job, returning the existing job when the
// idempotency key already exists so resubmits never duplicate work.
func (s *Store) CreateJob(sourceID, typ, idemKey, payloadJSON string, total int) (Job, bool, error) {
	if idemKey != "" {
		var existing Job
		err := s.DB.QueryRow(`SELECT id, source_id, type, state, cursor, attempts, next_run_at,
			error_code, error_text, idempotency_key, payload_json, total, done, summary,
			created_at, started_at, finished_at, updated_at FROM jobs WHERE idempotency_key=?`, idemKey).
			Scan(&existing.ID, &existing.SourceID, &existing.Type, &existing.State, &existing.Cursor,
				&existing.Attempts, &existing.NextRunAt, &existing.ErrorCode, &existing.ErrorText,
				&existing.IdempotencyKey, &existing.PayloadJSON, &existing.Total, &existing.Done,
				&existing.Summary, &existing.CreatedAt, &existing.StartedAt, &existing.FinishedAt, &existing.UpdatedAt)
		if err == nil {
			return existing, true, nil
		}
		if err != sql.ErrNoRows {
			return Job{}, false, err
		}
	}
	now := NowISO()
	j := Job{ID: jobID(), SourceID: sourceID, Type: typ, State: JobQueued,
		IdempotencyKey: idemKey, PayloadJSON: payloadJSON, Total: total, CreatedAt: now, UpdatedAt: now}
	if payloadJSON == "" {
		j.PayloadJSON = "{}"
	}
	return insertJob(s.DB, j)
}
func insertJob(db interface {
	Exec(string, ...any) (sql.Result, error)
}, j Job) (Job, bool, error) {
	_, err := db.Exec(`INSERT INTO jobs(id, source_id, type, state, cursor, attempts, next_run_at,
		error_code, error_text, idempotency_key, payload_json, total, done, summary, created_at, updated_at)
		VALUES(?, ?, ?, ?, ?, 0, NULL, '', '', ?, ?, ?, 0, '', ?, ?)`,
		j.ID, j.SourceID, j.Type, j.State, j.Cursor, j.IdempotencyKey, j.PayloadJSON, j.Total, j.CreatedAt, j.UpdatedAt)
	if err != nil {
		return Job{}, false, err
	}
	return j, false, nil
}

func scanJob(row interface{ Scan(...any) error }) (Job, error) {
	var j Job
	err := row.Scan(&j.ID, &j.SourceID, &j.Type, &j.State, &j.Cursor, &j.Attempts, &j.NextRunAt,
		&j.ErrorCode, &j.ErrorText, &j.IdempotencyKey, &j.PayloadJSON, &j.Total, &j.Done,
		&j.Summary, &j.CreatedAt, &j.StartedAt, &j.FinishedAt, &j.UpdatedAt)
	return j, err
}

const jobCols = `id, source_id, type, state, cursor, attempts, next_run_at, error_code, error_text,
	idempotency_key, payload_json, total, done, summary, created_at, started_at, finished_at, updated_at`

func (s *Store) GetJob(id string) (Job, error) {
	return scanJob(s.DB.QueryRow(`SELECT `+jobCols+` FROM jobs WHERE id=?`, id))
}

func (s *Store) ListJobs(limit int) ([]Job, error) {
	if limit <= 0 || limit > 500 {
		limit = 100
	}
	rows, err := s.DB.Query(`SELECT `+jobCols+` FROM jobs ORDER BY created_at DESC LIMIT ?`, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Job{}
	for rows.Next() {
		j, err := scanJob(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, j)
	}
	return out, rows.Err()
}

// DueJobs returns queued/running jobs whose next_run_at has passed, oldest first.
func (s *Store) DueJobs(now string, limit int) ([]Job, error) {
	rows, err := s.DB.Query(`SELECT `+jobCols+` FROM jobs
		WHERE state IN (?,?) AND (next_run_at IS NULL OR next_run_at <= ?)
		ORDER BY created_at ASC LIMIT ?`, JobQueued, JobRunning, now, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Job{}
	for rows.Next() {
		j, err := scanJob(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, j)
	}
	return out, rows.Err()
}

func (s *Store) SetJobState(id, state, errorCode, errorText, summary string) error {
	now := NowISO()
	var finished any
	if state == JobDone || state == JobPartial || state == JobFailed || state == JobCancelled {
		finished = now
	}
	_, err := s.DB.Exec(`UPDATE jobs SET state=?, error_code=?, error_text=?, summary=?,
		finished_at=COALESCE(?, finished_at), updated_at=? WHERE id=?`,
		state, errorCode, errorText, summary, finished, now, id)
	return err
}

func (s *Store) MarkJobRunning(id string) error {
	now := NowISO()
	_, err := s.DB.Exec(`UPDATE jobs SET state=?, started_at=COALESCE(started_at,?), updated_at=? WHERE id=?`,
		JobRunning, now, now, id)
	return err
}

// SaveCheckpoint persists cursor/progress so a restart resumes without re-writing.
func (s *Store) SaveCheckpoint(id, cursor string, done int) error {
	_, err := s.DB.Exec(`UPDATE jobs SET cursor=?, done=?, updated_at=? WHERE id=?`, cursor, done, NowISO(), id)
	return err
}

// ScheduleRetry applies exponential backoff for recoverable (network) errors only.
func (s *Store) ScheduleRetry(id string, attempts int, backoff time.Duration) error {
	next := NowISOAdd(backoff)
	_, err := s.DB.Exec(`UPDATE jobs SET state=?, attempts=?, next_run_at=?, updated_at=? WHERE id=?`,
		JobQueued, attempts, next, NowISO(), id)
	return err
}

func (s *Store) CancelJob(id string) error {
	return s.SetJobState(id, JobCancelled, "", "", "用户取消")
}

// ResumeJob re-queues an interrupted/cancelled/failed job from its saved cursor.
func (s *Store) ResumeJob(id string) error {
	_, err := s.DB.Exec(`UPDATE jobs SET state=?, next_run_at=NULL, error_code='', error_text='', updated_at=?
		WHERE id=? AND state IN (?,?,?)`, JobQueued, NowISO(), id, JobInterrupted, JobCancelled, JobFailed)
	return err
}

func (s *Store) AddJobItems(jobID string, items []JobItem) error {
	tx, err := s.DB.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if err = addItems(tx, jobID, items); err != nil {
		return err
	}
	return tx.Commit()
}
func QueueItems(tx *sql.Tx, j Job, items []JobItem) error {
	j.PayloadJSON = "{}"
	j.Total = len(items)
	j.CreatedAt = NowISO()
	j.UpdatedAt = j.CreatedAt
	j.State = JobQueued
	if _, _, err := insertJob(tx, j); err != nil {
		return err
	}
	return addItems(tx, j.ID, items)
}
func addItems(tx *sql.Tx, jobID string, items []JobItem) error {
	now := NowISO()
	for _, it := range items {
		if _, err := tx.Exec(`INSERT OR IGNORE INTO job_items(job_id, work_id, title, status, stage, error, updated_at)
			VALUES(?,?,?,?,?,?,?)`, jobID, it.WorkID, it.Title, JobQueued, "", "", now); err != nil {
			return err
		}
	}
	return nil
}

func (s *Store) SetJobItem(jobID, workID, status, stage, errText string) error {
	_, err := s.DB.Exec(`UPDATE job_items SET status=?, stage=?, error=?, updated_at=? WHERE job_id=? AND work_id=?`,
		status, stage, errText, NowISO(), jobID, workID)
	return err
}

// ResetFailedItems re-queues failed items so a retry re-runs only those.
func (s *Store) ResetFailedItems(jobID string) (int, error) {
	res, err := s.DB.Exec(`UPDATE job_items SET status=?, stage='', error='', updated_at=?
		WHERE job_id=? AND status=?`, JobQueued, NowISO(), jobID, JobFailed)
	if err != nil {
		return 0, err
	}
	n, _ := res.RowsAffected()
	return int(n), nil
}

func (s *Store) ListJobItems(jobID string) ([]JobItem, error) {
	rows, err := s.DB.Query(`SELECT job_id, work_id, title, status, stage, error, updated_at
		FROM job_items WHERE job_id=? ORDER BY rowid ASC`, jobID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []JobItem{}
	for rows.Next() {
		var it JobItem
		if err := rows.Scan(&it.JobID, &it.WorkID, &it.Title, &it.Status, &it.Stage, &it.Error, &it.UpdatedAt); err != nil {
			return nil, err
		}
		out = append(out, it)
	}
	return out, rows.Err()
}

// RecoverInterrupted marks running jobs as interrupted at startup so they can resume.
func (s *Store) RecoverInterrupted() (int, error) {
	res, err := s.DB.Exec(`UPDATE jobs SET state=?, updated_at=? WHERE state=?`, JobInterrupted, NowISO(), JobRunning)
	if err != nil {
		return 0, err
	}
	n, _ := res.RowsAffected()
	return int(n), nil
}

func NowISOAdd(d time.Duration) string {
	t := time.Now().UTC().Add(d)
	return fmt.Sprintf("%04d-%02d-%02dT%02d:%02d:%02d.%03dZ",
		t.Year(), int(t.Month()), t.Day(), t.Hour(), t.Minute(), t.Second(), t.Nanosecond()/int(time.Millisecond))
}
