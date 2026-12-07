import { describe, expect, it } from 'vitest';
import { Command } from 'commander';
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MdeskError, createLogger } from '@mediadesk/core';
import type { CommandContext, CommandResult } from '../src/define.js';
import { command as discussCommand } from '../src/commands/proposal-discuss.command.js';

const ACCOUNT = 'acc_discuss_inproc';
const SHEET = '20260102_120000_abcd';

function context(root: string): CommandContext {
  return {
    root,
    rootSource: 'flag',
    json: true,
    verbose: false,
    color: false,
    command: 'proposal discuss',
    env: { MEDIADESK_OFFLINE: '1' },
    logger: createLogger({ sink: () => undefined }),
  };
}

async function invoke(args: string[], ctx: CommandContext): Promise<CommandResult | void> {
  const leaf = new Command('discuss');
  leaf.exitOverride();
  discussCommand.configure?.(leaf);
  let result: CommandResult | void;
  leaf.action(async () => {
    result = await discussCommand.run([], ctx);
  });
  await leaf.parseAsync(args, { from: 'user' });
  return result;
}

const HEADER =
  'source,source_item_id,canonical_url,author,title,published_at,observed_at,followers,likes,saves,plays,license,usage_scope';

async function seed(root: string): Promise<string> {
  const accountDir = join(root, 'workspaces', ACCOUNT);
  const sheetDir = join(accountDir, 'sheets', SHEET);
  await mkdir(sheetDir, { recursive: true });
  await writeFile(
    join(accountDir, 'handbook.json'),
    JSON.stringify({
      schema_version: 1,
      account_id: ACCOUNT,
      mode: 1,
      persona: { role: '店主', target_audience: '顾客' },
      editing_rules: { master_template: 'templates/master' },
    }),
    'utf8',
  );
  await writeFile(
    join(sheetDir, 'sheet.json'),
    JSON.stringify({
      schema_version: 1,
      sheet_id: SHEET,
      account_id: ACCOUNT,
      status: '3_prepped',
      created_at: '2026-01-02T12:00:00.000Z',
      updated_at: '2026-01-02T12:00:00.000Z',
      status_history: [{ from: null, to: '3_prepped', at: '2026-01-02T12:00:00.000Z' }],
      step1_brief: { core_story: '素材' },
      step4_asr: { asr_segments_file: 'asr.json' },
    }),
    'utf8',
  );
  await writeFile(
    join(sheetDir, 'asr.json'),
    JSON.stringify({
      schema_version: 2,
      sheet_id: SHEET,
      account_id: ACCOUNT,
      duration_ms: 6000,
      segments: [
        { start_ms: 0, end_ms: 2000, text: '三小时卖出三十份。' },
        { start_ms: 2000, end_ms: 4000, text: '后厨人手不够。' },
      ],
    }),
    'utf8',
  );
  // 导入参考 + 保存角度（直接调用库，避免 spawn）。
  const { importReferences, SUPPORTED_REFERENCE_SOURCES, readReference } = await import('@mediadesk/radar');
  const csv = [
    HEADER,
    'user_import,v1,https://example.com/v1,小王,标题A,2026-01-01T00:00:00.000Z,2026-01-02T00:00:00.000Z,1000,120,30,5000,user_authorized,internal_reference',
  ].join('\n');
  await importReferences({ root, content: csv, accountId: ACCOUNT, allowedSources: SUPPORTED_REFERENCE_SOURCES });
  const item = await readReference(
    root,
    ACCOUNT,
    (await readdir(join(root, 'public_pool', 'radar', 'references', 'items')))[0]!.replace('.json', ''),
  );
  const { saveAngle } = await import('@mediadesk/director');
  const angle = await saveAngle(root, {
    accountId: ACCOUNT,
    referenceId: item!.reference_id,
    statement: '用「三小时卖出三十份」建立可信度',
    audience: '本地顾客',
    locator: { kind: 'time', start_ms: 0, end_ms: 2000 },
    rationale: '数字钩子',
    createdBy: 'cli',
  });
  return angle.angle_id;
}

describe('proposal discuss handler（进程内覆盖分支）', () => {
  it('fixture 讨论落盘；own-media 与 reference-segments 解析；零产出 emptyReason', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-discuss-inproc-'));
    try {
      const angleId = await seed(root);
      const refDir = join(root, 'public_pool', 'radar', 'references', 'items');
      const referenceId = (await readdir(refDir))[0]!.replace('.json', '');
      const ctx = context(root);

      const segFile = join(root, 'seg.json');
      await writeFile(
        segFile,
        JSON.stringify([
          { referenceId, segments: [{ start_ms: 0, end_ms: 2000, text: '三小时卖出三十份。', speaker: '店主' }] },
        ]),
        'utf8',
      );
      const ownFile = join(root, 'own.json');
      await writeFile(
        ownFile,
        JSON.stringify([{ mediaId: 'own_1', startMs: 0, endMs: 2000, text: '只卖了二十份', speaker: '店主', actionObject: '出餐' }]),
        'utf8',
      );

      const result = (await invoke(
        [
          '--account', ACCOUNT, '--goal', 'conversion', '--angles', angleId, '--references', referenceId,
          '--reference-segments', segFile, '--own-media', ownFile,
        ],
        ctx,
      )) as CommandResult;
      const data = result.data as {
        roundId: string;
        emptyReason: string | null;
        proposals: Array<{ proposalId: string; verify: unknown[] }>;
      };
      expect(data.roundId).toMatch(/^rnd_[a-f0-9]{8}$/);
      expect(data.proposals.length).toBeGreaterThan(0);
      expect(result.human).toContain('讨论完成');
      // 已落盘提案。
      const proposalFiles = await readdir(
        join(root, 'public_pool', 'director', 'proposals', ACCOUNT),
      );
      expect(proposalFiles.length).toBeGreaterThan(0);

      // 零产出：不带 reference-segments。
      const empty = (await invoke(
        ['--account', ACCOUNT, '--goal', 'traffic', '--angles', angleId, '--references', referenceId],
        ctx,
      )) as CommandResult;
      const emptyData = empty.data as { proposals: unknown[]; emptyReason: string | null };
      expect(emptyData.proposals).toEqual([]);
      expect(emptyData.emptyReason).not.toBeNull();
      expect(empty.human).toContain('零产出');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('非法入参分支：缺 goal/非法 goal/缺 angles/缺 references/文件非法/数组形状非法', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-discuss-inproc-'));
    try {
      await seed(root);
      const ctx = context(root);
      const expectCode = async (args: string[], code: string): Promise<void> => {
        const error = await invoke(args, ctx).catch((caught: unknown) => caught);
        expect(error).toBeInstanceOf(MdeskError);
        expect((error as MdeskError).code).toBe(code);
      };
      await expectCode(
        ['--account', ACCOUNT, '--goal', 'bad', '--angles', 'ang_11112222', '--references', 'ref_11112222'],
        'MD_USAGE',
      );
      await expectCode(
        ['--account', ACCOUNT, '--goal', 'traffic', '--angles', '', '--references', 'ref_11112222'],
        'MD_USAGE',
      );
      // 非法 JSON 文件。
      const bad = join(root, 'bad.json');
      await writeFile(bad, '{broken', 'utf8');
      await expectCode(
        ['--account', ACCOUNT, '--goal', 'traffic', '--angles', 'ang_11112222', '--references', 'ref_11112222', '--own-media', bad],
        'MD_DIRECTOR_INVALID',
      );
      // own-media 非数组。
      const notArr = join(root, 'notarr.json');
      await writeFile(notArr, JSON.stringify({ x: 1 }), 'utf8');
      await expectCode(
        ['--account', ACCOUNT, '--goal', 'traffic', '--angles', 'ang_11112222', '--references', 'ref_11112222', '--own-media', notArr],
        'MD_DIRECTOR_INVALID',
      );
      // own-media 项非法。
      const badItem = join(root, 'baditem.json');
      await writeFile(badItem, JSON.stringify([{ mediaId: 'x' }]), 'utf8');
      await expectCode(
        ['--account', ACCOUNT, '--goal', 'traffic', '--angles', 'ang_11112222', '--references', 'ref_11112222', '--own-media', badItem],
        'MD_DIRECTOR_INVALID',
      );
      // reference-segments 非数组 + 项非法 + 段非法。
      const rsNotArr = join(root, 'rs1.json');
      await writeFile(rsNotArr, JSON.stringify({ x: 1 }), 'utf8');
      await expectCode(
        ['--account', ACCOUNT, '--goal', 'traffic', '--angles', 'ang_11112222', '--references', 'ref_11112222', '--reference-segments', rsNotArr],
        'MD_DIRECTOR_INVALID',
      );
      const rsBadItem = join(root, 'rs2.json');
      await writeFile(rsBadItem, JSON.stringify([{ referenceId: 1 }]), 'utf8');
      await expectCode(
        ['--account', ACCOUNT, '--goal', 'traffic', '--angles', 'ang_11112222', '--references', 'ref_11112222', '--reference-segments', rsBadItem],
        'MD_DIRECTOR_INVALID',
      );
      const rsBadSeg = join(root, 'rs3.json');
      await writeFile(rsBadSeg, JSON.stringify([{ referenceId: 'ref_11112222', segments: [{ start_ms: 0 }] }]), 'utf8');
      await expectCode(
        ['--account', ACCOUNT, '--goal', 'traffic', '--angles', 'ang_11112222', '--references', 'ref_11112222', '--reference-segments', rsBadSeg],
        'MD_DIRECTOR_INVALID',
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('角度不存在 / 参考不存在 → MD_DIRECTOR_NOT_FOUND', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-discuss-inproc-'));
    try {
      const angleId = await seed(root);
      const ctx = context(root);
      const refDir = join(root, 'public_pool', 'radar', 'references', 'items');
      const referenceId = (await readdir(refDir))[0]!.replace('.json', '');
      const badAngle = await invoke(
        ['--account', ACCOUNT, '--goal', 'traffic', '--angles', 'ang_00000000', '--references', referenceId],
        ctx,
      ).catch((caught: unknown) => caught);
      expect((badAngle as MdeskError).code).toBe('MD_DIRECTOR_NOT_FOUND');
      const badRef = await invoke(
        ['--account', ACCOUNT, '--goal', 'traffic', '--angles', angleId, '--references', 'ref_00000000'],
        ctx,
      ).catch((caught: unknown) => caught);
      expect((badRef as MdeskError).code).toBe('MD_DIRECTOR_NOT_FOUND');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
