import { describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  initAccount,
  parseEvidenceLink,
  parseProposal,
  parseReferenceItem,
  parseSheet,
  type EvidenceLink,
} from '@mediadesk/core';
import {
  EvidenceResolver,
  buildSheetDelivery,
  getDelivery,
  decideProposal,
  describeUnavailable,
  resolveEvidenceLink,
  saveEvidenceLink,
  saveProposal,
  type EvidenceSourceDescription,
} from '../src/index.js';

const NOW = () => new Date('2026-03-10T00:00:00.000Z');
const ACCOUNT = 'acc_f07';
const SHEET = '20260310_120000_f07a';
const PROPOSAL_ID = 'prp_55556666';
const REFERENCE_ID = 'ref_11112222';

async function setup(): Promise<{ root: string; sheetDir: string }> {
  const root = await mkdtemp(join(tmpdir(), 'mdesk-f07-'));
  await initAccount({ root, id: ACCOUNT, mode: 1, name: '交付账号', role: '店主', audience: '顾客' });
  const sheetDir = join(root, 'workspaces', ACCOUNT, 'sheets', SHEET);
  await mkdir(join(sheetDir, 'prep'), { recursive: true });
  await writeFile(join(sheetDir, 'script_final.md'), '# 定稿\n', 'utf8');
  await writeFile(join(sheetDir, 'prep', 'teleprompter.md'), '提词稿\n', 'utf8');
  await writeFile(join(sheetDir, 'prep', 'shot_list.md'), '拍摄清单\n', 'utf8');
  await writeFile(
    join(sheetDir, 'sheet.json'),
    JSON.stringify(
      parseSheet({
        schema_version: 1,
        sheet_id: SHEET,
        account_id: ACCOUNT,
        status: '3_prepped',
        created_at: '2026-03-10T00:00:00.000Z',
        updated_at: '2026-03-10T00:00:00.000Z',
        step1_brief: {
          core_story: '借灯与修灯',
          angle_ids: ['ang_11112222'],
          reference_ids: [REFERENCE_ID],
          evidence_ids: ['ev_11112222', 'ev_22223333', 'ev_33334444', 'ev_44445555'],
          proposal_id: PROPOSAL_ID,
        },
        step2_script: { selected_final: 'script_final.md' },
        step3_prep: {
          teleprompter_file: 'prep/teleprompter.md',
          shot_list_file: 'prep/shot_list.md',
        },
      }),
    ),
    'utf8',
  );
  return { root, sheetDir };
}

async function seedReference(root: string): Promise<void> {
  const dir = join(root, 'public_pool', 'radar', 'references', 'items');
  await mkdir(dir, { recursive: true });
  await writeFile(
    join(dir, `${REFERENCE_ID}.json`),
    JSON.stringify(
      parseReferenceItem({
        schema_version: 1,
        reference_id: REFERENCE_ID,
        source: 'youtube',
        source_item_id: 'video-1',
        canonical_url: 'https://example.com/video-1',
        author: '小王',
        title: '三小时卖出三十份',
        published_at: null,
        observed_at: '2026-03-09T00:00:00.000Z',
        observations: [],
        metrics: { followers: null, likes: null, saves: null, plays: null },
        license: 'user_authorized',
        usage_scope: 'internal_reference',
        import_batch_id: 'imp_11112222',
        status: 'active',
        account_id: ACCOUNT,
        created_at: '2026-03-09T00:00:00.000Z',
        updated_at: '2026-03-09T00:00:00.000Z',
      }),
    ),
    'utf8',
  );
}

function link(overrides: Partial<EvidenceLink>): EvidenceLink {
  return parseEvidenceLink({
    schema_version: 1,
    evidence_id: 'ev_11112222',
    account_id: ACCOUNT,
    source_kind: 'reference',
    source_id: REFERENCE_ID,
    quote: '早上七点开门，老客带了三个新客。',
    shot_note: null,
    speaker: '店主',
    action_object: '开门',
    time_range: { start_ms: 0, end_ms: 2000 },
    locator_kind: 'transcript',
    stale: false,
    created_at: '2026-03-10T00:00:00.000Z',
    ...overrides,
  });
}

function description(overrides: Partial<EvidenceSourceDescription> = {}): EvidenceSourceDescription {
  return {
    title: '三小时卖出三十份',
    author: '小王',
    source: 'youtube',
    observed_at: '2026-03-09T00:00:00.000Z',
    canonical_url: 'https://example.com/video-1',
    local_asset_path: null,
    ...overrides,
  };
}

describe('F07 事实定位与失效提示', () => {
  it('参考段落/自有素材时间段可定位；估算定位显式标注', async () => {
    const { root } = await setup();
    try {
      await seedReference(root);
      await saveEvidenceLink(root, link({}), description(), { now: NOW });
      const ownPath = `workspaces/${ACCOUNT}/media/own.mp4`;
      await mkdir(join(root, 'workspaces', ACCOUNT, 'media'), { recursive: true });
      await writeFile(join(root, 'workspaces', ACCOUNT, 'media', 'own.mp4'), 'video');
      await saveEvidenceLink(
        root,
        link({
          evidence_id: 'ev_22223333',
          source_kind: 'own_media',
          source_id: 'own_1',
          quote: null,
          shot_note: '志愿者把备用灯借给居民',
          locator_kind: 'estimated',
        }),
        description({ title: '自有素材 1', local_asset_path: ownPath }),
        { now: NOW },
      );

      const reference = await resolveEvidenceLink(root, {
        accountId: ACCOUNT,
        evidenceId: 'ev_11112222',
      });
      expect(reference).toMatchObject({
        source_kind: 'reference',
        source_id: REFERENCE_ID,
        start_ms: 0,
        end_ms: 2000,
        available: true,
        reason: 'ok',
        estimated: false,
      });
      expect(reference.source_description?.title).toBe('三小时卖出三十份');

      const own = await resolveEvidenceLink(root, {
        accountId: ACCOUNT,
        evidenceId: 'ev_22223333',
      });
      expect(own).toMatchObject({
        source_kind: 'own_media',
        source_id: 'own_1',
        available: true,
        estimated: true,
      });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('参考失效保留来源说明；自有素材文件缺失提示重新绑定；跨账号隔离', async () => {
    const { root } = await setup();
    try {
      await seedReference(root);
      await saveEvidenceLink(root, link({}), description(), { now: NOW });
      await saveEvidenceLink(
        root,
        link({
          evidence_id: 'ev_33334444',
          source_kind: 'own_media',
          source_id: 'own_2',
          quote: null,
          shot_note: '备用灯',
        }),
        description({ title: '自有素材 2', local_asset_path: `workspaces/${ACCOUNT}/media/missing.mp4` }),
        { now: NOW },
      );
      await rm(join(root, 'public_pool', 'radar', 'references', 'items', `${REFERENCE_ID}.json`));
      const brokenReference = await resolveEvidenceLink(root, {
        accountId: ACCOUNT,
        evidenceId: 'ev_11112222',
      });
      expect(brokenReference).toMatchObject({
        available: false,
        reason: 'reference_unavailable',
        source_id: REFERENCE_ID,
      });
      expect(brokenReference.source_description?.title).toBe('三小时卖出三十份');

      const missingMedia = await resolveEvidenceLink(root, {
        accountId: ACCOUNT,
        evidenceId: 'ev_33334444',
      });
      expect(missingMedia).toMatchObject({
        available: false,
        reason: 'media_missing',
        rebind_path: `workspaces/${ACCOUNT}/media/missing.mp4`,
      });

      const foreign = await resolveEvidenceLink(root, {
        accountId: 'acc_other',
        evidenceId: 'ev_11112222',
      });
      expect(foreign).toMatchObject({ available: false, reason: 'evidence_missing' });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe('F07 EvidenceResolver（DEV_SPEC §5 接口）', () => {
  it('locate 返回 camelCase 结构；失效给中文 reason；跨账号抛 NOT_FOUND；ASR estimated 标估算', async () => {
    const { root } = await setup();
    try {
      await seedReference(root);
      const resolver = new EvidenceResolver(root, NOW);
      await resolver.save(link({}), { sourceTimingMode: 'exact', description: description() });
      const ownPath = `workspaces/${ACCOUNT}/media/own-1.mp4`;
      await mkdir(join(root, 'workspaces', ACCOUNT, 'media'), { recursive: true });
      await writeFile(join(root, 'workspaces', ACCOUNT, 'media', 'own-1.mp4'), 'video');
      await resolver.save(
        link({
          evidence_id: 'ev_22223333',
          source_kind: 'own_media',
          source_id: 'own_1',
          quote: null,
          shot_note: '志愿者借出备用灯',
          locator_kind: 'transcript',
        }),
        {
          sourceTimingMode: 'estimated',
          description: description({ title: '自有素材 1', local_asset_path: ownPath }),
        },
      );
      await resolver.save(
        link({
          evidence_id: 'ev_33334444',
          source_kind: 'reference',
          source_id: 'ref_99990000',
          quote: '已下架原话',
        }),
        { description: description({ title: '已下架参考' }) },
      );

      const ok = await resolver.locate({ accountId: ACCOUNT, evidenceId: 'ev_11112222' });
      expect(ok).toMatchObject({
        sourceKind: 'reference',
        sourceId: REFERENCE_ID,
        timeRange: { startMs: 0, endMs: 2000 },
        locatorKind: 'transcript',
        available: true,
      });
      expect(ok.quote).toContain('老客');
      expect(ok.reason).toBeUndefined();

      // ASR timing_mode=estimated：即使 locator_kind=transcript 也标 estimated。
      const estimated = await resolver.locate({ accountId: ACCOUNT, evidenceId: 'ev_22223333' });
      expect(estimated.locatorKind).toBe('estimated');
      expect(estimated.available).toBe(true);

      const broken = await resolver.locate({ accountId: ACCOUNT, evidenceId: 'ev_33334444' });
      expect(broken.available).toBe(false);
      expect(broken.reason).toContain('参考链接已失效');
      expect(broken.reason).toContain('已下架参考');

      await expect(
        resolver.locate({ accountId: 'acc_other', evidenceId: 'ev_11112222' }),
      ).rejects.toMatchObject({ code: 'MD_DIRECTOR_NOT_FOUND' });

      // 素材文件缺失 → 重新绑定说明。
      const missing = await resolveEvidenceLink(root, { accountId: ACCOUNT, evidenceId: 'ev_22223333' });
      expect(describeUnavailable({ ...missing, available: false, reason: 'media_missing' })).toContain(
        '重新绑定',
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe('F07 交付视图', () => {
  it('getDelivery 与 buildSheetDelivery 等价（DEV_SPEC 入口名）', async () => {
    const { root } = await setup();
    try {
      await seedReference(root);
      await saveEvidenceLink(root, link({}), description(), { now: NOW });
      const viaAlias = await getDelivery(root, { accountId: ACCOUNT, sheetId: SHEET });
      const viaBuild = await buildSheetDelivery(root, { accountId: ACCOUNT, sheetId: SHEET });
      expect(viaAlias).toEqual(viaBuild);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('汇总四类交付物、待补镜头与立项依据；旧单兼容；无证据明确说明', async () => {
    const { root } = await setup();
    try {
      await seedReference(root);
      await saveEvidenceLink(root, link({}), description(), { now: NOW });
      await saveEvidenceLink(
        root,
        link({
          evidence_id: 'ev_44445555',
          source_kind: 'reference',
          source_id: 'ref_99990000',
          quote: '另一段原话',
          locator_kind: 'estimated',
        }),
        description({ title: '已下架参考' }),
        { now: NOW },
      );
      await saveProposal(
        root,
        parseProposal({
          schema_version: 1,
          proposal_id: PROPOSAL_ID,
          account_id: ACCOUNT,
          goal: 'conversion',
          title: '借灯题',
          audience_reason: '面向社区维修受众',
          angle_ids: ['ang_11112222'],
          reference_ids: [REFERENCE_ID],
          evidence_ids: ['ev_11112222', 'ev_22223333', 'ev_33334444', 'ev_44445555'],
          objections: [],
          gaps: [{ kind: 'missing_shot', note: '补拍借灯特写' }],
          status: 'reviewing',
          round_id: 'rnd_11112222',
          created_at: '2026-03-10T00:00:00.000Z',
          updated_at: '2026-03-10T00:00:00.000Z',
        }),
      );
      await decideProposal(root, {
        accountId: ACCOUNT,
        proposalId: PROPOSAL_ID,
        decidedBy: 'chief',
        chiefEditorId: 'chief',
        outcome: 'needs_evidence',
        reason: '缺备用灯镜头',
        reshootList: [{ kind: 'missing_shot', note: '补拍备用灯借出过程' }],
        now: NOW,
      });

      const view = await buildSheetDelivery(root, { accountId: ACCOUNT, sheetId: SHEET });
      expect(view.files.final_script).toMatchObject({ exists: true, path: 'script_final.md' });
      expect(view.files.teleprompter.exists).toBe(true);
      expect(view.files.shot_list.exists).toBe(true);
      expect(view.pending_shots.map((shot) => shot.note)).toContain('补拍备用灯借出过程');
      expect(view.facts.find((fact) => fact.evidence_id === 'ev_11112222')?.available).toBe(true);
      expect(view.facts.find((fact) => fact.evidence_id === 'ev_44445555')).toMatchObject({
        available: false,
        reason: 'reference_unavailable',
        estimated: true,
      });
      expect(view.basis.proposal_id).toBe(PROPOSAL_ID);
      expect(view.basis.references[0]?.description?.title).toBe('三小时卖出三十份');
      expect(view.basis.decisions[0]?.outcome).toBe('needs_evidence');
      expect(view.notes.join(' ')).toContain('事实来源参考已失效');
      expect(view.notes.join(' ')).toContain('已下架参考');
      expect(view.notes.join(' ')).toContain('估算时间轴');

      // 旧单：无 F05/F06 字段仍可读，文件缺失但明确提示。
      const legacySheet = '20240101_000000_abcd';
      const legacyDir = join(root, 'workspaces', ACCOUNT, 'sheets', legacySheet);
      await mkdir(legacyDir, { recursive: true });
      await writeFile(
        join(legacyDir, 'sheet.json'),
        JSON.stringify(
          parseSheet({
            schema_version: 1,
            sheet_id: legacySheet,
            account_id: ACCOUNT,
            status: '1_brief',
            created_at: '2024-01-01T00:00:00.000Z',
            updated_at: '2024-01-01T00:00:00.000Z',
            step1_brief: { core_story: '历史素材' },
          }),
        ),
        'utf8',
      );
      const legacy = await buildSheetDelivery(root, { accountId: ACCOUNT, sheetId: legacySheet });
      expect(legacy.files.final_script.exists).toBe(false);
      expect(legacy.facts).toEqual([]);
      expect(legacy.pending_shots).toEqual([]);
      expect(legacy.notes.join(' ')).toContain('旧单兼容');
      expect(legacy.notes.join(' ')).toContain('无证据链接');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
