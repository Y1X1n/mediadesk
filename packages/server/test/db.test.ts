import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { openDatabase, runMigrations, type Db } from '../src/storage/db.js';

let root: string;
let dbPath: string;
let db: Db;

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'mediadesk-db-'));
  dbPath = join(root, 'mediadesk.db');
  db = openDatabase(dbPath);
});

afterAll(async () => {
  db.close();
  await rm(root, { recursive: true, force: true });
});

describe('SQLite 建表与迁移', () => {
  test('幂等迁移创建业务表并升级到 v4', () => {
    const first = runMigrations(db);
    expect(first.from).toBe(0);
    expect(first.to).toBe(6);

    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
      .all<{ name: string }>()
      .map((row) => row.name);
    for (const expected of [
      'settings',
      'accounts',
      'projects',
      'script_versions',
      'references_items',
      'angles',
      'media_assets',
      'copilot_sessions',
      'copilot_messages',
      'publish_records',
      'news_feeds',
      'news_items',
      'tracked_creators',
      'creator_works',
      'topic_collections',
      'topic_collection_items',
      'card_decks',
      'channel_accounts',
      'copy_frameworks',
      'benchmark_comparisons',
      'hotspot_sources',
      'hotspot_items',
      'maitian_platform_states',
      'maitian_account_works',
      'episode_reviews',
      'maitian_follower_history',
      'maitian_work_snapshots',
      'channel_daily_snapshots',
      'schema_version',
    ]) {
      expect(tables).toContain(expected);
    }

    const second = runMigrations(db);
    expect(second.from).toBe(6);
    expect(second.to).toBe(6);
  });

  test('settings 表可读写 JSON', () => {
    db.prepare(
      'INSERT INTO settings (key, value_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json',
    ).run('test.key', JSON.stringify({ ok: true }), new Date().toISOString());
    const row = db.prepare('SELECT value_json FROM settings WHERE key = ?').get<{
      value_json: string;
    }>('test.key');
    expect(row === undefined ? null : JSON.parse(row.value_json)).toEqual({ ok: true });
  });

  test('外键级联删除脚本版本', () => {
    const accountId = 'acc-1';
    db.prepare(
      `INSERT INTO accounts (id, slug, name, mode, role_desc, audience, tone_style, catchphrases_json, taboo_words_json, learned_notes, created_at, updated_at)
       VALUES (?, ?, ?, ?, '', '', '', '[]', '[]', '', ?, ?)`,
    ).run(accountId, 'acc-1', '测试账号', 'general', '2026-01-01', '2026-01-01');
    db.prepare(
      `INSERT INTO projects (id, account_id, title, stage, goal, folder_rel_path, tags_json, created_at, updated_at)
       VALUES (?, ?, ?, 'idea', '', 'p1', '[]', ?, ?)`,
    ).run('proj-1', accountId, '测试项目', '2026-01-01', '2026-01-01');
    db.prepare(
      `INSERT INTO script_versions (id, project_id, origin, label, rel_path, char_count, created_at)
       VALUES (?, ?, 'ai', '初稿', 'versions/001_ai.md', 3, ?)`,
    ).run('ver-1', 'proj-1', '2026-01-01');
    db.prepare('DELETE FROM projects WHERE id = ?').run('proj-1');
    const rows = db
      .prepare('SELECT id FROM script_versions WHERE project_id = ?')
      .all<{ id: string }>('proj-1');
    expect(rows).toHaveLength(0);
  });
});
