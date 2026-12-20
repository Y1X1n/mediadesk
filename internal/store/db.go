package store

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"time"

	_ "modernc.org/sqlite"
)

// NowISO returns a JS-toISOString-compatible timestamp (UTC, millisecond precision).
func NowISO() string {
	t := time.Now().UTC()
	return fmt.Sprintf("%04d-%02d-%02dT%02d:%02d:%02d.%03dZ",
		t.Year(), int(t.Month()), t.Day(), t.Hour(), t.Minute(), t.Second(), t.Nanosecond()/int(time.Millisecond))
}

type Store struct {
	DB            *sql.DB
	ReadDB        *sql.DB
	WorkspaceRoot string
	DBPath        string
	SchemaVersion int
}

// Open opens (creating if needed) the workspace SQLite database with a
// single-writer pool and a concurrent read-only pool in WAL mode.
func Open(workspaceRoot string) (*Store, error) {
	if err := os.MkdirAll(workspaceRoot, 0o755); err != nil {
		return nil, err
	}
	dbPath := filepath.Join(workspaceRoot, "mediadesk.db")
	writeDSN := "file:" + dbPath + "?_pragma=journal_mode(WAL)&_pragma=foreign_keys(1)&_pragma=synchronous(NORMAL)&_pragma=busy_timeout(5000)&_pragma=cache_size(-64000)&_pragma=temp_store(MEMORY)&_pragma=mmap_size(268435456)"
	db, err := sql.Open("sqlite", writeDSN)
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(1)
	if err := db.Ping(); err != nil {
		db.Close()
		return nil, err
	}
	s := &Store{DB: db, WorkspaceRoot: workspaceRoot, DBPath: dbPath}
	if err := s.ensureSchema(); err != nil {
		db.Close()
		return nil, err
	}
	readDSN := "file:" + dbPath + "?mode=ro&_pragma=query_only(1)&_pragma=busy_timeout(5000)&_pragma=cache_size(-32000)&_pragma=temp_store(MEMORY)&_pragma=mmap_size(268435456)"
	rdb, err := sql.Open("sqlite", readDSN)
	if err == nil {
		rdb.SetMaxOpenConns(8)
		rdb.SetMaxIdleConns(4)
		if rdb.Ping() == nil {
			s.ReadDB = rdb
		} else {
			_ = rdb.Close()
		}
	}
	if s.ReadDB == nil {
		s.ReadDB = db
	}
	return s, nil
}

func (s *Store) Reader() *sql.DB {
	if s.ReadDB != nil {
		return s.ReadDB
	}
	return s.DB
}

func (s *Store) Close() error {
	if s.ReadDB != nil && s.ReadDB != s.DB {
		_ = s.ReadDB.Close()
	}
	return s.DB.Close()
}

func (s *Store) currentVersion() (int, error) {
	if _, err := s.DB.Exec(`CREATE TABLE IF NOT EXISTS schema_version (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)`); err != nil {
		return 0, err
	}
	var v sql.NullInt64
	err := s.DB.QueryRow(`SELECT MAX(version) FROM schema_version`).Scan(&v)
	if err != nil {
		return 0, err
	}
	if !v.Valid {
		return 0, nil
	}
	return int(v.Int64), nil
}

func (s *Store) ensureSchema() error {
	current, err := s.currentVersion()
	if err != nil {
		return err
	}
	for _, m := range migrations {
		if m.version <= current {
			continue
		}
		tx, err := s.DB.Begin()
		if err != nil {
			return err
		}
		if _, err := tx.Exec(m.sql); err != nil {
			tx.Rollback()
			return fmt.Errorf("migration v%d: %w", m.version, err)
		}
		if _, err := tx.Exec(`INSERT INTO schema_version (version, applied_at) VALUES (?, ?)`, m.version, NowISO()); err != nil {
			tx.Rollback()
			return err
		}
		if err := tx.Commit(); err != nil {
			return err
		}
		current = m.version
	}
	s.SchemaVersion = current
	return nil
}

// GetSetting reads a JSON setting value; returns false when absent.
func (s *Store) GetSetting(key string, out any) (bool, error) {
	var raw string
	err := s.DB.QueryRow(`SELECT value_json FROM settings WHERE key = ?`, key).Scan(&raw)
	if err == sql.ErrNoRows {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	if err := json.Unmarshal([]byte(raw), out); err != nil {
		return false, nil
	}
	return true, nil
}

func (s *Store) SetSetting(key string, value any) error {
	data, err := json.Marshal(value)
	if err != nil {
		return err
	}
	_, err = s.DB.Exec(
		`INSERT INTO settings (key, value_json, updated_at) VALUES (?, ?, ?)
		 ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`,
		key, string(data), NowISO())
	return err
}

// LocalDateString formats a time as local YYYY-MM-DD (matches the Node version's
// localDateString, which uses local getters, not UTC).
func LocalDateString(t time.Time) string {
	return fmt.Sprintf("%04d-%02d-%02d", t.Year(), int(t.Month()), t.Day())
}
