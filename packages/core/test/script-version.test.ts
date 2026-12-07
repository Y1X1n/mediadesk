import { describe, expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  MdeskError,
  checkFactsChanged,
  readScriptVersionContent,
  readScriptVersionIndex,
  recordScriptVersion,
  selectScriptVersion,
  toTeleprompterText,
  deriveFactRefs,
} from '../src/index.js';

const NOW = () => new Date('2026-05-01T00:00:00.000Z');
const ACCOUNT = 'acc_f06';
const SHEET = '20260501_000000_abcd';

async function catchMdesk(promise: Promise<unknown>): Promise<MdeskError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(MdeskError);
    return error as MdeskError;
  }
  throw new Error('预期抛出 MdeskError');
}

const modelScript = '# 标题\n\n今天卖了 30 份，收摊。';
const humanEdit = '# 标题\n\n今天卖了 30 份，还送了老客一瓶水。';

describe('F06 脚本版本三态', () => {
  it('模型初稿 → 人工修改 → 选定定稿：revision 单调、origin 正确、finalized 唯一', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-f06-'));
    try {
      const model = await recordScriptVersion({
        root,
        accountId: ACCOUNT,
        sheetId: SHEET,
        origin: 'model',
        author: 'model',
        content: modelScript,
        factRefs: ['今天卖了 30 份'],
        now: NOW,
      });
      expect(model.dropped).toBe(false);
      expect(model.version?.origin).toBe('model');
      expect(model.version?.revision).toBe(1);

      const human = await recordScriptVersion({
        root,
        accountId: ACCOUNT,
        sheetId: SHEET,
        origin: 'human',
        author: 'editor',
        content: humanEdit,
        factRefs: ['今天卖了 30 份'],
        now: NOW,
      });
      expect(human.version?.origin).toBe('human');
      expect(human.version?.revision).toBe(2);
      // 人工稿默认继承父版本（上一选中，此处为 model 初稿）。
      expect(human.version?.parent_version_id).toBe(model.version?.version_id);

      const selected = await selectScriptVersion({
        root,
        accountId: ACCOUNT,
        sheetId: SHEET,
        versionId: human.version?.version_id as string,
        now: NOW,
      });
      expect(selected.index.finalized).toBe(true);
      expect(selected.version.finalized).toBe(true);
      expect(selected.index.versions.filter((version) => version.finalized)).toHaveLength(1);

      const index = await readScriptVersionIndex(root, ACCOUNT, SHEET, NOW);
      expect(index.versions).toHaveLength(2);
      expect(index.selected_version_id).toBe(human.version?.version_id);
      const content = await readScriptVersionContent(root, ACCOUNT, SHEET, human.version?.version_id as string);
      expect(content).toContain('还送了老客一瓶水');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('迟到结果不覆盖人工修改：人工版本 revision 高于模型任务起点 → 模型结果丢弃', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-f06-'));
    try {
      // 模型任务启动时 revision=0。
      const human = await recordScriptVersion({
        root,
        accountId: ACCOUNT,
        sheetId: SHEET,
        origin: 'human',
        author: 'editor',
        content: humanEdit,
        now: NOW,
      });
      expect(human.version?.revision).toBe(1);

      // 迟到的模型结果：expectedRevision=0 < 人工 1 → 丢弃。
      const late = await recordScriptVersion({
        root,
        accountId: ACCOUNT,
        sheetId: SHEET,
        origin: 'model',
        author: 'model',
        content: modelScript,
        expectedRevision: 0,
        now: NOW,
      });
      expect(late.dropped).toBe(true);
      expect(late.version).toBeNull();
      expect(late.reason).toContain('人工');
      // 索引仍只保留人工稿。
      const index = await readScriptVersionIndex(root, ACCOUNT, SHEET, NOW);
      expect(index.versions).toHaveLength(1);
      expect(index.versions[0]?.origin).toBe('human');
      expect(index.revision).toBe(1);

      // 若模型任务起点 ≥ 人工 revision（无更新人工稿），则不丢弃。
      const fresh = await recordScriptVersion({
        root,
        accountId: ACCOUNT,
        sheetId: SHEET,
        origin: 'model',
        author: 'model',
        content: modelScript,
        expectedRevision: 1,
        now: NOW,
      });
      expect(fresh.dropped).toBe(false);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('事实改动检测：已确认事实数字缺失返回改动；提词稿去除 markdown 标题', async () => {
    const changes = checkFactsChanged(['今天卖了 30 份', '营业 8 小时'], '今天卖了 30 份。');
    expect(changes).toEqual([{ fact: '营业 8 小时', missing_numbers: ['8'] }]);
    expect(checkFactsChanged(['今天卖了 30 份'], '今天卖了 30 份，收摊。')).toEqual([]);

    expect(toTeleprompterText('# 标题\n\n## 钩子\n\n正文第一段\n\n正文第二段')).toBe(
      '标题\n钩子\n正文第一段\n正文第二段',
    );

    expect(deriveFactRefs('开场。今天卖了 30 份！还有 8 小时。')).toEqual([
      '今天卖了 30 份',
      '还有 8 小时',
    ]);
  });

  it('选定不存在的版本 → 稳定错误码', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-f06-'));
    try {
      const error = await catchMdesk(
        selectScriptVersion({
          root,
          accountId: ACCOUNT,
          sheetId: SHEET,
          versionId: 'sv_00000000',
          now: NOW,
        }),
      );
      expect(error.code).toBe('MD_SCRIPT_VERSION_INVALID');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
