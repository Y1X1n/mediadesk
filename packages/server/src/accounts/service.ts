import { randomUUID } from 'node:crypto';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { Db } from '../storage/db.js';
import type { Workspace } from '../storage/workspace.js';
import { MediaDeskError, nowIso, optionalString, requireString } from '../infra/errors.js';
import { atomicWriteFile } from '../infra/atomic-write.js';
import { sanitizeFileSegment } from '../storage/workspace.js';

export type AccountMode = 'store_ip' | 'creator' | 'matrix' | 'general';

export interface Account {
  id: string;
  slug: string;
  name: string;
  mode: AccountMode;
  roleDesc: string;
  audience: string;
  toneStyle: string;
  catchphrases: string[];
  tabooWords: string[];
  learnedNotes: string;
  createdAt: string;
  updatedAt: string;
}

interface AccountRow {
  id: string;
  slug: string;
  name: string;
  mode: string;
  role_desc: string;
  audience: string;
  tone_style: string;
  catchphrases_json: string;
  taboo_words_json: string;
  learned_notes: string;
  created_at: string;
  updated_at: string;
}

export interface AccountCreateInput {
  name: string;
  mode?: AccountMode;
  roleDesc?: string;
  audience?: string;
  toneStyle?: string;
  catchphrases?: string[];
  tabooWords?: string[];
  learnedNotes?: string;
}

export interface AccountUpdateInput {
  name?: string;
  mode?: AccountMode;
  roleDesc?: string;
  audience?: string;
  toneStyle?: string;
  catchphrases?: string[];
  tabooWords?: string[];
  learnedNotes?: string;
}

const MODE_LABELS: Record<AccountMode, string> = {
  store_ip: '门店/老板 IP',
  creator: '个人博主',
  matrix: '多号矩阵',
  general: '通用',
};

function parseArray(json: string): string[] {
  try {
    const parsed: unknown = JSON.parse(json);
    if (Array.isArray(parsed)) {
      return parsed.filter((item): item is string => typeof item === 'string');
    }
    return [];
  } catch {
    return [];
  }
}

function rowToAccount(row: AccountRow): Account {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    mode: isAccountMode(row.mode) ? row.mode : 'general',
    roleDesc: row.role_desc,
    audience: row.audience,
    toneStyle: row.tone_style,
    catchphrases: parseArray(row.catchphrases_json),
    tabooWords: parseArray(row.taboo_words_json),
    learnedNotes: row.learned_notes,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function isAccountMode(value: string): value is AccountMode {
  return value === 'store_ip' || value === 'creator' || value === 'matrix' || value === 'general';
}

function normalizeStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value
    .filter((item): item is string => typeof item === 'string')
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

export class AccountsService {
  constructor(
    private readonly db: Db,
    private readonly workspace: Workspace,
  ) {}

  list(): Account[] {
    const rows = this.db
      .prepare('SELECT * FROM accounts ORDER BY updated_at DESC')
      .all<AccountRow>();
    return rows.map(rowToAccount);
  }

  get(id: string): Account {
    const row = this.db.prepare('SELECT * FROM accounts WHERE id = ?').get<AccountRow>(id);
    if (row === undefined) {
      throw new MediaDeskError('ERR_NOT_FOUND', `账号不存在：${id}`);
    }
    return rowToAccount(row);
  }

  async create(input: AccountCreateInput): Promise<Account> {
    const name = requireString(input.name, 'name').trim();
    const now = nowIso();
    const id = randomUUID();
    const slug = `${sanitizeFileSegment(name, 'account')}-${id.replace(/-/g, '').slice(0, 6)}`;
    const mode = input.mode ?? 'general';
    this.db
      .prepare(
        `INSERT INTO accounts (id, slug, name, mode, role_desc, audience, tone_style,
          catchphrases_json, taboo_words_json, learned_notes, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        slug,
        name,
        mode,
        input.roleDesc ?? '',
        input.audience ?? '',
        input.toneStyle ?? '',
        JSON.stringify(normalizeStringArray(input.catchphrases)),
        JSON.stringify(normalizeStringArray(input.tabooWords)),
        input.learnedNotes ?? '',
        now,
        now,
      );
    const account = this.get(id);
    await this.workspace.ensureAccountCorpusDir(account.slug);
    await this.syncProfile(account);
    return account;
  }

  async update(id: string, patch: AccountUpdateInput): Promise<Account> {
    const current = this.get(id);
    const next: Account = {
      ...current,
      name: patch.name === undefined ? current.name : requireString(patch.name, 'name').trim(),
      mode: patch.mode ?? current.mode,
      roleDesc: patch.roleDesc ?? current.roleDesc,
      audience: patch.audience ?? current.audience,
      toneStyle: patch.toneStyle ?? current.toneStyle,
      catchphrases:
        patch.catchphrases === undefined
          ? current.catchphrases
          : normalizeStringArray(patch.catchphrases),
      tabooWords:
        patch.tabooWords === undefined
          ? current.tabooWords
          : normalizeStringArray(patch.tabooWords),
      learnedNotes: patch.learnedNotes ?? current.learnedNotes,
      updatedAt: nowIso(),
    };
    this.db
      .prepare(
        `UPDATE accounts SET name = ?, mode = ?, role_desc = ?, audience = ?, tone_style = ?,
          catchphrases_json = ?, taboo_words_json = ?, learned_notes = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        next.name,
        next.mode,
        next.roleDesc,
        next.audience,
        next.toneStyle,
        JSON.stringify(next.catchphrases),
        JSON.stringify(next.tabooWords),
        next.learnedNotes,
        next.updatedAt,
        id,
      );
    await this.syncProfile(next);
    return next;
  }

  async delete(id: string): Promise<void> {
    const account = this.get(id);
    this.db.prepare('DELETE FROM accounts WHERE id = ?').run(id);
    const dir = this.workspace.resolveAccountDir(account.slug);
    await rm(dir, { recursive: true, force: true });
  }

  async appendLearnedNotes(id: string, notes: string[]): Promise<Account> {
    const account = this.get(id);
    const addition = notes
      .map((note) => note.trim())
      .filter((note) => note.length > 0)
      .map((note) => `- ${note}`)
      .join('\n');
    if (addition.length === 0) {
      return account;
    }
    const merged =
      account.learnedNotes.trim().length === 0
        ? addition
        : `${account.learnedNotes.trim()}\n${addition}`;
    return this.update(id, { learnedNotes: merged });
  }

  async syncProfile(account: Account): Promise<void> {
    const dir = this.workspace.resolveAccountDir(account.slug);
    const content = this.renderProfile(account);
    await atomicWriteFile(join(dir, 'profile.md'), content);
  }

  private renderProfile(account: Account): string {
    const lines: string[] = [];
    lines.push(`# 账号：${account.name}`);
    lines.push('');
    lines.push(`- 标识：${account.slug}`);
    lines.push(`- 模式：${MODE_LABELS[account.mode]}`);
    lines.push(`- 最近更新：${account.updatedAt}`);
    lines.push('');
    lines.push('## 角色与定位');
    lines.push(account.roleDesc.trim().length > 0 ? account.roleDesc : '（未填写）');
    lines.push('');
    lines.push('## 目标受众');
    lines.push(account.audience.trim().length > 0 ? account.audience : '（未填写）');
    lines.push('');
    lines.push('## 语气与风格');
    lines.push(account.toneStyle.trim().length > 0 ? account.toneStyle : '（未填写）');
    lines.push('');
    lines.push('## 口癖');
    if (account.catchphrases.length === 0) {
      lines.push('（未填写）');
    } else {
      for (const phrase of account.catchphrases) {
        lines.push(`- ${phrase}`);
      }
    }
    lines.push('');
    lines.push('## 违禁词');
    if (account.tabooWords.length === 0) {
      lines.push('（未填写）');
    } else {
      for (const word of account.tabooWords) {
        lines.push(`- ${word}`);
      }
    }
    lines.push('');
    lines.push('## 已学到的规律');
    lines.push(account.learnedNotes.trim().length > 0 ? account.learnedNotes : '（暂无）');
    lines.push('');
    return lines.join('\n');
  }
}

export { MODE_LABELS };
export function readOptionalAccountId(value: unknown): string | undefined {
  return optionalString(value, 'accountId');
}
