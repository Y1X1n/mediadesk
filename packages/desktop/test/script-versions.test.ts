import { describe, expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { recordScriptVersion } from '@mediadesk/core';
import { ScriptVersionData } from '../src/main/script-versions.js';

const NOW = () => new Date('2026-05-02T00:00:00.000Z');
const ACCOUNT = 'acc_f06_ui';
const SHEET = '20260502_000000_abcd';

describe('桌面脚本版本数据层（F06）', () => {
  it('三态列表、人工稿记录、事实改动提示、选定定稿与提词稿', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-f06-ui-'));
    try {
      // 预置模型初稿（含已确认事实“卖了 30 份”）。
      await recordScriptVersion({
        root,
        accountId: ACCOUNT,
        sheetId: SHEET,
        origin: 'model',
        author: 'model',
        content: '# 标题\n\n今天卖了 30 份。',
        factRefs: ['今天卖了 30 份'],
        now: NOW,
      });
      const data = new ScriptVersionData(root, NOW);

      const list = await data.list({ accountId: ACCOUNT, sheetId: SHEET });
      expect(list.versions).toHaveLength(1);
      expect(list.versions[0]?.origin).toBe('model');
      expect(list.finalized).toBe(false);

      // 人工修改改动了事实数字 → 记录返回 factChanges，提示复核。
      const human = await data.recordHuman({
        accountId: ACCOUNT,
        sheetId: SHEET,
        content: '# 标题\n\n今天卖了 20 份。',
        author: 'editor',
        factRefs: ['今天卖了 30 份'],
      });
      expect(human.version.origin).toBe('human');
      expect(human.factChanges).toEqual([{ fact: '今天卖了 30 份', missing_numbers: ['30'] }]);

      // 选定改动事实的人工稿：未确认 → 拒绝；确认后放行。
      await expect(
        data.select({ accountId: ACCOUNT, sheetId: SHEET, versionId: human.version.versionId }),
      ).rejects.toMatchObject({ code: 'MD_SCRIPT_FACT_REVIEW_REQUIRED' });

      const confirmed = await data.select({
        accountId: ACCOUNT,
        sheetId: SHEET,
        versionId: human.version.versionId,
        confirmFacts: true,
      });
      expect(confirmed.version.finalized).toBe(true);
      expect(confirmed.factChanges).toHaveLength(1);
      const after = await data.list({ accountId: ACCOUNT, sheetId: SHEET });
      expect(after.selectedVersionId).toBe(human.version.versionId);
      expect(after.finalized).toBe(true);
      expect(after.versions.filter((version) => version.finalized)).toHaveLength(1);

      // 提词稿导出：去 markdown 标题。
      const prompt = await data.teleprompter({
        accountId: ACCOUNT,
        sheetId: SHEET,
        versionId: human.version.versionId,
      });
      expect(prompt.text).toBe('标题\n今天卖了 20 份。');

      // 跨账号隔离：其他账号看不到版本。
      expect((await data.list({ accountId: 'acc_other', sheetId: SHEET })).versions).toEqual([]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('选定不存在版本 → 稳定错误码；无改动人工稿不提示', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-f06-ui-'));
    try {
      const data = new ScriptVersionData(root, NOW);
      await expect(
        data.select({ accountId: ACCOUNT, sheetId: SHEET, versionId: 'sv_00000000' }),
      ).rejects.toMatchObject({ code: 'MD_SCRIPT_VERSION_INVALID' });

      const human = await data.recordHuman({
        accountId: ACCOUNT,
        sheetId: SHEET,
        content: '没有数字的人工稿。',
        author: 'editor',
      });
      expect(human.factChanges).toEqual([]);
      const selected = await data.select({
        accountId: ACCOUNT,
        sheetId: SHEET,
        versionId: human.version.versionId,
      });
      expect(selected.factChanges).toEqual([]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
