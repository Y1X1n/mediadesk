import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { MIGRATIONS, openDatabase, runMigrations, type Db } from '../src/storage/db.js';

function dateOffset(days: number): string {
  const date = new Date();
  date.setDate(date.getDate() - days);
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

test('v1 数据库无损升级到 v2（新增列与 9 张新表）', async () => {
  const root = await mkdtemp(join(tmpdir(), 'mediadesk-mig-'));
  let db: Db = openDatabase(join(root, 'mediadesk.db'));
  try {
    db.exec(
      'CREATE TABLE IF NOT EXISTS schema_version (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL);',
    );
    db.exec((MIGRATIONS[0] as { sql: string }).sql);
    db.prepare('INSERT INTO schema_version (version, applied_at) VALUES (1, ?)').run(
      new Date().toISOString(),
    );
    db.close();

    db = openDatabase(join(root, 'mediadesk.db'));
    const result = runMigrations(db);
    expect(result.from).toBe(1);
    expect(result.to).toBe(6);

    const refColumns = db
      .prepare('PRAGMA table_info(references_items)')
      .all<{ name: string }>()
      .map((row) => row.name);
    for (const column of [
      'platform',
      'category',
      'cover_url',
      'duration_sec',
      'collects',
      'status',
      'comment_analysis_json',
      'deep_breakdown_json',
    ]) {
      expect(refColumns).toContain(column);
    }
    const projectColumns = db
      .prepare('PRAGMA table_info(projects)')
      .all<{ name: string }>()
      .map((row) => row.name);
    for (const column of [
      'platform',
      'origin_mode',
      'copy_step',
      'compliance_json',
      'viral_score_json',
    ]) {
      expect(projectColumns).toContain(column);
    }
    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
      .all<{ name: string }>()
      .map((row) => row.name);
    expect(tables).toContain('channel_daily_snapshots');
    expect(tables).toContain('card_decks');
    const channelColumns = db
      .prepare('PRAGMA table_info(channel_accounts)')
      .all<{ name: string }>()
      .map((row) => row.name);
    expect(channelColumns).toContain('auth_mode');
    expect(channelColumns).toContain('avatar_url');
    expect(channelColumns).toContain('oauth_expires_at');

    const legacyProject = 'p-1';
    db.prepare(
      `INSERT INTO projects (id, account_id, title, stage, goal, folder_rel_path, tags_json, created_at, updated_at)
       VALUES (?, NULL, '旧项目', 'idea', '', 'legacy', '[]', ?, ?)`,
    ).run(legacyProject, dateOffset(1), dateOffset(1));
    const row = db
      .prepare('SELECT platform, copy_step FROM projects WHERE id = ?')
      .get<{ platform: string; copy_step: string }>(legacyProject);
    expect(row?.platform).toBe('douyin');
    expect(row?.copy_step).toBe('input');
  } finally {
    db.close();
    await rm(root, { recursive: true, force: true });
  }
});
