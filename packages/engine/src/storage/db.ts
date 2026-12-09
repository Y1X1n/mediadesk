import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { MediaDeskError, nowIso } from '../infra/errors.js';

export type SqlValue = string | number | null;

export interface RunResult {
  changes: number;
  lastInsertRowid: number;
}

export interface DbStatement {
  run(...params: SqlValue[]): RunResult;
  get<T>(...params: SqlValue[]): T | undefined;
  all<T>(...params: SqlValue[]): T[];
}

export interface Db {
  exec(sql: string): void;
  prepare(sql: string): DbStatement;
  close(): void;
}

export function openDatabase(filePath: string): Db {
  try {
    mkdirSync(dirname(filePath), { recursive: true });
    const raw = new DatabaseSync(filePath);
    raw.exec('PRAGMA journal_mode = WAL;');
    raw.exec('PRAGMA foreign_keys = ON;');
    return {
      exec: (sql) => {
        raw.exec(sql);
      },
      prepare: (sql) => {
        const statement = raw.prepare(sql);
        return {
          run: (...params) => {
            const result = statement.run(...params);
            return {
              changes: Number(result.changes),
              lastInsertRowid: Number(result.lastInsertRowid),
            };
          },
          get: <T>(...params: SqlValue[]): T | undefined => {
            const row = statement.get(...params);
            return row === undefined ? undefined : (row as T);
          },
          all: <T>(...params: SqlValue[]): T[] => {
            const rows = statement.all(...params);
            return rows as T[];
          },
        };
      },
      close: () => {
        raw.close();
      },
    };
  } catch (error) {
    throw new MediaDeskError(
      'ERR_DB',
      '无法打开本地数据库（node:sqlite）。',
      error instanceof Error ? error.message : String(error),
    );
  }
}

const MIGRATIONS: ReadonlyArray<{ version: number; sql: string }> = [
  {
    version: 1,
    sql: `
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS accounts (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  mode TEXT NOT NULL DEFAULT 'general',
  role_desc TEXT NOT NULL DEFAULT '',
  audience TEXT NOT NULL DEFAULT '',
  tone_style TEXT NOT NULL DEFAULT '',
  catchphrases_json TEXT NOT NULL DEFAULT '[]',
  taboo_words_json TEXT NOT NULL DEFAULT '[]',
  learned_notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY,
  account_id TEXT REFERENCES accounts(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  stage TEXT NOT NULL DEFAULT 'idea',
  goal TEXT NOT NULL DEFAULT '',
  folder_rel_path TEXT NOT NULL UNIQUE,
  source_ref_id TEXT,
  source_angle_id TEXT,
  tags_json TEXT NOT NULL DEFAULT '[]',
  script_updated_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS script_versions (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  origin TEXT NOT NULL,
  label TEXT NOT NULL,
  rel_path TEXT NOT NULL,
  char_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS references_items (
  id TEXT PRIMARY KEY,
  account_id TEXT REFERENCES accounts(id) ON DELETE SET NULL,
  source TEXT NOT NULL,
  source_item_id TEXT,
  url TEXT,
  title TEXT NOT NULL,
  author TEXT NOT NULL DEFAULT '',
  published_at TEXT,
  observed_at TEXT NOT NULL,
  views INTEGER,
  likes INTEGER,
  comments INTEGER,
  shares INTEGER,
  fans INTEGER,
  content_text TEXT NOT NULL DEFAULT '',
  is_starred INTEGER NOT NULL DEFAULT 0,
  deconstruct_json TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_ref_dedup
  ON references_items(source, source_item_id) WHERE source_item_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS angles (
  id TEXT PRIMARY KEY,
  reference_id TEXT REFERENCES references_items(id) ON DELETE SET NULL,
  account_id TEXT REFERENCES accounts(id) ON DELETE SET NULL,
  statement TEXT NOT NULL,
  audience TEXT NOT NULL DEFAULT '',
  locator_text TEXT NOT NULL DEFAULT '',
  limitations TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS media_assets (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  filename TEXT NOT NULL,
  rel_path TEXT NOT NULL,
  duration_ms INTEGER,
  width INTEGER,
  height INTEGER,
  asr_json TEXT,
  meta_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS copilot_sessions (
  id TEXT PRIMARY KEY,
  project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS copilot_messages (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES copilot_sessions(id) ON DELETE CASCADE,
  role TEXT NOT NULL,
  content_text TEXT NOT NULL,
  tool_calls_json TEXT,
  usage_json TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS publish_records (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  platform TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'exported',
  export_rel_path TEXT,
  external_id TEXT,
  published_url TEXT,
  published_at TEXT,
  metrics_json TEXT NOT NULL DEFAULT '{}',
  review_notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
`,
  },
];

export function currentSchemaVersion(db: Db): number {
  db.exec(
    'CREATE TABLE IF NOT EXISTS schema_version (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL);',
  );
  const row = db.prepare('SELECT MAX(version) AS version FROM schema_version').get<{
    version: number | null;
  }>();
  return row?.version ?? 0;
}

export function runMigrations(db: Db): { from: number; to: number } {
  const from = currentSchemaVersion(db);
  let current = from;
  for (const migration of MIGRATIONS) {
    if (migration.version <= current) {
      continue;
    }
    db.exec('BEGIN;');
    try {
      db.exec(migration.sql);
      db.prepare('INSERT INTO schema_version (version, applied_at) VALUES (?, ?)').run(
        migration.version,
        nowIso(),
      );
      db.exec('COMMIT;');
      current = migration.version;
    } catch (error) {
      db.exec('ROLLBACK;');
      throw new MediaDeskError(
        'ERR_DB',
        `数据库迁移 v${migration.version} 失败。`,
        error instanceof Error ? error.message : undefined,
      );
    }
  }
  return { from, to: current };
}
