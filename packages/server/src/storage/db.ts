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

export const MIGRATIONS: ReadonlyArray<{ version: number; sql: string }> = [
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
  {
    version: 2,
    sql: `
ALTER TABLE references_items ADD COLUMN platform TEXT NOT NULL DEFAULT 'web';
ALTER TABLE references_items ADD COLUMN category TEXT NOT NULL DEFAULT '待分类';
ALTER TABLE references_items ADD COLUMN cover_url TEXT;
ALTER TABLE references_items ADD COLUMN duration_sec INTEGER;
ALTER TABLE references_items ADD COLUMN collects INTEGER;
ALTER TABLE references_items ADD COLUMN status TEXT NOT NULL DEFAULT 'active';
ALTER TABLE references_items ADD COLUMN comment_analysis_json TEXT;
ALTER TABLE references_items ADD COLUMN deep_breakdown_json TEXT;

ALTER TABLE projects ADD COLUMN platform TEXT NOT NULL DEFAULT 'douyin';
ALTER TABLE projects ADD COLUMN origin_mode TEXT NOT NULL DEFAULT 'manual';
ALTER TABLE projects ADD COLUMN copy_step TEXT NOT NULL DEFAULT 'input';
ALTER TABLE projects ADD COLUMN compliance_json TEXT;
ALTER TABLE projects ADD COLUMN viral_score_json TEXT;

CREATE TABLE IF NOT EXISTS news_feeds (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  url TEXT NOT NULL UNIQUE,
  category TEXT NOT NULL DEFAULT 'AI资讯',
  enabled INTEGER NOT NULL DEFAULT 1,
  last_fetched_at TEXT,
  last_error TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS news_items (
  id TEXT PRIMARY KEY,
  feed_id TEXT REFERENCES news_feeds(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  url TEXT NOT NULL UNIQUE,
  source_name TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT '精选资讯',
  published_at TEXT NOT NULL,
  fetched_at TEXT NOT NULL,
  is_bookmarked INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS tracked_creators (
  id TEXT PRIMARY KEY,
  platform TEXT NOT NULL,
  uid TEXT,
  name TEXT NOT NULL,
  profile_url TEXT,
  avatar_url TEXT,
  ip_location TEXT,
  bio TEXT NOT NULL DEFAULT '',
  tags_json TEXT NOT NULL DEFAULT '[]',
  followers INTEGER,
  total_likes INTEGER,
  total_works INTEGER,
  deep_report_json TEXT,
  last_synced_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS creator_works (
  id TEXT PRIMARY KEY,
  creator_id TEXT NOT NULL REFERENCES tracked_creators(id) ON DELETE CASCADE,
  platform_item_id TEXT,
  title TEXT NOT NULL,
  url TEXT,
  cover_url TEXT,
  published_at TEXT,
  duration_sec INTEGER,
  views INTEGER,
  likes INTEGER,
  collects INTEGER,
  shares INTEGER,
  comments INTEGER,
  transcript TEXT,
  breakdown_json TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_creator_work_dedup
  ON creator_works(creator_id, platform_item_id) WHERE platform_item_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS topic_collections (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS topic_collection_items (
  collection_id TEXT NOT NULL REFERENCES topic_collections(id) ON DELETE CASCADE,
  reference_id TEXT NOT NULL REFERENCES references_items(id) ON DELETE CASCADE,
  added_at TEXT NOT NULL,
  PRIMARY KEY (collection_id, reference_id)
);

CREATE TABLE IF NOT EXISTS card_decks (
  id TEXT PRIMARY KEY,
  project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
  account_id TEXT REFERENCES accounts(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  deck_type TEXT NOT NULL DEFAULT 'cards',
  theme_id TEXT NOT NULL DEFAULT 'editorial_paper',
  publish_status TEXT NOT NULL DEFAULT 'unpublished',
  cards_json TEXT NOT NULL DEFAULT '[]',
  export_dir_rel_path TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS channel_accounts (
  id TEXT PRIMARY KEY,
  account_id TEXT REFERENCES accounts(id) ON DELETE SET NULL,
  platform TEXT NOT NULL,
  handle_name TEXT NOT NULL,
  platform_uid TEXT,
  profile_url TEXT,
  followers INTEGER,
  total_reads INTEGER,
  total_plays INTEGER,
  diagnosis_json TEXT,
  last_synced_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS channel_daily_snapshots (
  id TEXT PRIMARY KEY,
  channel_account_id TEXT NOT NULL REFERENCES channel_accounts(id) ON DELETE CASCADE,
  stat_date TEXT NOT NULL,
  followers INTEGER,
  new_followers INTEGER,
  reads INTEGER,
  plays INTEGER,
  created_at TEXT NOT NULL,
  UNIQUE(channel_account_id, stat_date)
);
`,
  },
  {
    version: 3,
    sql: `
-- Migration v3: 渠道鉴权模式、头像、OAuth 过期时间与公开获赞数
ALTER TABLE channel_accounts ADD COLUMN auth_mode TEXT NOT NULL DEFAULT 'manual';
ALTER TABLE channel_accounts ADD COLUMN avatar_url TEXT;
ALTER TABLE channel_accounts ADD COLUMN oauth_expires_at TEXT;
ALTER TABLE channel_accounts ADD COLUMN total_likes INTEGER;
`,
  },
  {
    version: 4,
    sql: `
-- Migration v4: 编导文案框架库、对标横向对比、自动热点、麦田平台体检与复盘
CREATE TABLE IF NOT EXISTS copy_frameworks (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  platform_fit_json TEXT NOT NULL DEFAULT '[]',
  target_duration_sec INTEGER NOT NULL DEFAULT 60,
  slots_json TEXT NOT NULL,
  required_facts_json TEXT NOT NULL DEFAULT '[]',
  constraints_json TEXT NOT NULL DEFAULT '[]',
  is_builtin INTEGER NOT NULL DEFAULT 0,
  source_ref_id TEXT REFERENCES references_items(id) ON DELETE SET NULL,
  usage_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS benchmark_comparisons (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  creator_ids_json TEXT NOT NULL,
  account_id TEXT REFERENCES accounts(id) ON DELETE SET NULL,
  metrics_matrix_json TEXT NOT NULL,
  ai_report_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS hotspot_sources (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL,
  adapter_key TEXT NOT NULL,
  url TEXT,
  enabled INTEGER NOT NULL DEFAULT 1,
  last_fetched_at TEXT,
  last_error TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS hotspot_items (
  id TEXT PRIMARY KEY,
  source_id TEXT NOT NULL REFERENCES hotspot_sources(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  title_hash TEXT NOT NULL,
  url TEXT,
  hot_score_text TEXT,
  hot_score_num INTEGER,
  rank_now INTEGER,
  rank_delta INTEGER,
  summary TEXT NOT NULL DEFAULT '',
  relevance_score INTEGER NOT NULL DEFAULT 0,
  matched_keywords_json TEXT NOT NULL DEFAULT '[]',
  first_seen_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  is_bookmarked INTEGER NOT NULL DEFAULT 0,
  UNIQUE(source_id, title_hash)
);

CREATE TABLE IF NOT EXISTS maitian_platform_states (
  platform TEXT PRIMARY KEY,
  enabled INTEGER NOT NULL DEFAULT 1,
  login_status TEXT NOT NULL DEFAULT 'unknown',
  account_nickname TEXT,
  last_checked_at TEXT,
  last_error TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS maitian_account_works (
  id TEXT PRIMARY KEY,
  platform TEXT NOT NULL,
  platform_item_id TEXT NOT NULL,
  title TEXT NOT NULL,
  url TEXT,
  published_at TEXT,
  views INTEGER,
  likes INTEGER,
  collects INTEGER,
  comments INTEGER,
  shares INTEGER,
  collected_at TEXT NOT NULL,
  UNIQUE(platform, platform_item_id)
);

CREATE TABLE IF NOT EXISTS episode_reviews (
  id TEXT PRIMARY KEY,
  project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
  milestone_day INTEGER NOT NULL,
  summary_json TEXT NOT NULL,
  ai_insight_json TEXT,
  notified_feishu INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

ALTER TABLE projects ADD COLUMN framework_id TEXT REFERENCES copy_frameworks(id) ON DELETE SET NULL;
ALTER TABLE projects ADD COLUMN fact_inputs_json TEXT NOT NULL DEFAULT '{}';
`,
  },
  {
    version: 5,
    sql: `
-- Migration v5: 麦田本人粉丝历史与作品第 1/3/7 天同龄快照
CREATE TABLE IF NOT EXISTS maitian_follower_history (
  id TEXT PRIMARY KEY,
  platform TEXT NOT NULL,
  stat_date TEXT NOT NULL,
  followers INTEGER,
  collected_at TEXT NOT NULL,
  UNIQUE(platform, stat_date)
);

CREATE TABLE IF NOT EXISTS maitian_work_snapshots (
  id TEXT PRIMARY KEY,
  platform TEXT NOT NULL,
  platform_item_id TEXT NOT NULL,
  captured_on TEXT NOT NULL,
  days_since_publish INTEGER NOT NULL,
  views INTEGER,
  likes INTEGER,
  collects INTEGER,
  comments INTEGER,
  shares INTEGER,
  created_at TEXT NOT NULL,
  UNIQUE(platform, platform_item_id, days_since_publish)
);
`,
  },
  {
    version: 6,
    sql: `
-- Migration v6: 麦田平台状态补充 platform_uid / avatar_url（X handle 等自动识别）
ALTER TABLE maitian_platform_states ADD COLUMN platform_uid TEXT;
ALTER TABLE maitian_platform_states ADD COLUMN avatar_url TEXT;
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
