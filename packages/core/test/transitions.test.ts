import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MdeskError } from '../src/errors.js';
import { transitionSheet } from '../src/state/transitions.js';
import type { Handbook } from '../src/schema/handbook.js';
import {
  SHEET_STATUSES,
  type Sheet,
  type SheetStatus,
} from '../src/schema/sheet.js';

const ACCOUNT = 'acc_a';
const SHEET_ID = '20260101_120000_abcd';

function fixture<T>(name: string): T {
  return JSON.parse(
    readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'),
  ) as T;
}



async function expectMdeskPromise(
  promise: Promise<unknown>,
  code: string,
): Promise<MdeskError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(MdeskError);
    const mdesk = error as MdeskError;
    expect(mdesk.code).toBe(code);
    expect(mdesk.exitCode).toBe(1);
    return mdesk;
  }
  throw new Error(`预期抛出 ${code}，但未抛出`);
}

async function expectReject(
  promise: Promise<unknown>,
  reason: string,
): Promise<MdeskError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(MdeskError);
    const mdesk = error as MdeskError;
    expect(mdesk.code).toBe('MD_SCHEMA_INVALID');
    expect(mdesk.exitCode).toBe(1);
    expect((mdesk.details as { reason: string }).reason).toBe(reason);
    return mdesk;
  }
  throw new Error(`预期拒绝（${reason}），但未抛出`);
}

interface WorkspaceFixture {
  root: string;
  sheetDir: string;
  handbook: Handbook;
  sheet: Sheet;
  editPlan: Record<string, unknown>;
  review: Record<string, unknown>;
}

async function makeReadyWorkspace(): Promise<WorkspaceFixture> {
  const root = await mkdtemp(join(tmpdir(), 'mdesk-state-'));
  const sheetDir = join(root, 'workspaces', ACCOUNT, 'sheets', SHEET_ID);
  await mkdir(join(sheetDir, 'prep', 'images'), { recursive: true });
  await writeFile(join(sheetDir, 'script_final.md'), 'final script', 'utf8');
  await writeFile(join(sheetDir, 'prep', 'teleprompter.md'), 'teleprompter', 'utf8');
  await writeFile(join(sheetDir, 'prep', 'shot_list.md'), 'shot list', 'utf8');
  await writeFile(join(sheetDir, 'prep', 'images', 'cover.png'), 'png', 'utf8');
  await writeFile(join(sheetDir, 'asr.json'), '{"segments":[]}', 'utf8');

  const editPlan = {
    ...fixture<Record<string, unknown>>('edit_plan.valid.json'),
    sheet_id: SHEET_ID,
    account_id: ACCOUNT,
  };
  const review = {
    ...fixture<Record<string, unknown>>('review.valid.json'),
    sheet_id: SHEET_ID,
    account_id: ACCOUNT,
  };
  await writeFile(join(sheetDir, 'edit_plan.json'), JSON.stringify(editPlan), 'utf8');
  await writeFile(join(sheetDir, 'review.json'), JSON.stringify(review), 'utf8');

  const handbook = {
    ...fixture<Handbook>('handbook.valid.json'),
    account_id: ACCOUNT,
  };
  const sheet = {
    ...fixture<Sheet>('sheet.valid.json'),
    sheet_id: SHEET_ID,
    account_id: ACCOUNT,
    status: '1_brief' as SheetStatus,
  };
  return { root, sheetDir, handbook, sheet, editPlan, review };
}

function sheetAt(fixture: WorkspaceFixture, status: SheetStatus): Sheet {
  return {
    ...fixture.sheet,
    status,
    step2_script: {
      ...(fixture.sheet.step2_script ?? {}),
      selected_final: `script_final.md`,
      deai_passed: true,
    },
    step3_prep: {
      teleprompter_file: `prep/teleprompter.md`,
      shot_list_file: `prep/shot_list.md`,
      generated_images: [
        {
          id: 'cover',
          role: 'cover',
          path: `prep/images/cover.png`,
        },
      ],
    },
    step4_asr: {
      jianying_source_draft: '草稿 01',
      raw_video_path: 'media/raw.mp4',
      raw_video_duration_ms: 15000,
      asr_segments_file: 'asr.json',
      asr_segments_count: 4,
    },
    step5_edit: {
      edit_plan_path: 'edit_plan.json',
      output_jianying_draft: '成片草稿 01',
      director_summary: '高潮前置',
      validation: { passed: true, attempts: 1, issues: [] },
    },
    step6_review: {
      review_file: 'review.json',
      published_url: 'https://www.douyin.com/video/123456789',
      takeaway_synced: true,
    },
    step1_brief: {
      ...fixture.sheet.step1_brief,
      goal_type: 'traffic',
      confirmed_at: '2026-01-01T12:30:00.000Z',
    },
  };
}

describe('状态机：逐级推进全矩阵', () => {
  it('6×6：只允许 next；跳级/回退/原地拒绝', async () => {
    const workspace = await makeReadyWorkspace();
    const now = () => new Date('2026-02-01T00:00:00.000Z');
    try {
      for (const from of SHEET_STATUSES) {
        for (const target of SHEET_STATUSES) {
          const sheet = { ...sheetAt(workspace, from), status_history: [{ from: null, to: from, at: '2026-01-01T00:00:00.000Z' }] };
          const fromIndex = SHEET_STATUSES.indexOf(from);
          const targetIndex = SHEET_STATUSES.indexOf(target);
          if (targetIndex === fromIndex + 1) {
            const result = await transitionSheet({
              root: workspace.root,
              sheet,
              handbook: workspace.handbook,
              target,
              now,
            });
            expect(result.status).toBe(target);
            expect(result.updated_at).toBe('2026-02-01T00:00:00.000Z');
            expect(result.status_history).toHaveLength(2);
            expect(result.status_history?.[1]).toEqual({
              from,
              to: target,
              at: '2026-02-01T00:00:00.000Z',
            });
          } else {
            await expectReject(
              transitionSheet({ root: workspace.root, sheet, handbook: workspace.handbook, target, now }),
              'NOT_SEQUENTIAL',
            );
          }
        }
      }
    } finally {
      await rm(workspace.root, { recursive: true, force: true });
    }
  });

  it('非法当前状态/非法目标状态拒绝', async () => {
    const workspace = await makeReadyWorkspace();
    try {
      await expectReject(
        transitionSheet({
          root: workspace.root,
          sheet: { ...workspace.sheet, status: '9_bad' as SheetStatus },
          handbook: workspace.handbook,
          target: '2_scripted',
        }),
        'NOT_SEQUENTIAL',
      );
      await expectReject(
        transitionSheet({
          root: workspace.root,
          sheet: workspace.sheet,
          handbook: workspace.handbook,
          target: '9_bad' as SheetStatus,
        }),
        'NOT_SEQUENTIAL',
      );
    } finally {
      await rm(workspace.root, { recursive: true, force: true });
    }
  });

  it('账号不一致拒绝', async () => {
    const workspace = await makeReadyWorkspace();
    try {
      await expectReject(
        transitionSheet({
          root: workspace.root,
          sheet: workspace.sheet,
          handbook: { ...workspace.handbook, account_id: 'acc_b' },
          target: '2_scripted',
        }),
        'ACCOUNT_MISMATCH',
      );
    } finally {
      await rm(workspace.root, { recursive: true, force: true });
    }
  });
});

describe('各步闸门', () => {
  it('2_scripted 缺少人工确认/目标/人设/成稿/去 AI 复检', async () => {
    const workspace = await makeReadyWorkspace();
    try {
      const sheet = {
        ...sheetAt(workspace, '1_brief'),
        step1_brief: { core_story: 'x' },
        step2_script: {},
      };
      const handbook = {
        ...workspace.handbook,
        persona: { role: '（待补充）', target_audience: '（待补充）' },
      };
      const error = await expectReject(
        transitionSheet({
          root: workspace.root,
          sheet,
          handbook,
          target: '2_scripted',
        }),
        'MISSING_PREREQUISITES',
      );
      expect((error.details as { missing: string[] }).missing).toEqual(
        expect.arrayContaining([
          'step1_brief.confirmed_at',
          'step1_brief.goal_type',
          'handbook.persona.role',
          'handbook.persona.target_audience',
          'step2_script.selected_final',
          'step2_script.deai_passed',
        ]),
      );
    } finally {
      await rm(workspace.root, { recursive: true, force: true });
    }
  });

  it('2_scripted 成稿文件不存在拒绝', async () => {
    const workspace = await makeReadyWorkspace();
    try {
      const sheet = {
        ...sheetAt(workspace, '1_brief'),
        step2_script: { selected_final: `missing.md`, deai_passed: true },
      };
      const error = await expectReject(
        transitionSheet({ root: workspace.root, sheet, handbook: workspace.handbook, target: '2_scripted' }),
        'MISSING_PREREQUISITES',
      );
      expect((error.details as { missing: string[] }).missing).toContain(
        'step2_script.selected_final',
      );
    } finally {
      await rm(workspace.root, { recursive: true, force: true });
    }
  });

  it('2_scripted 相对路径逃逸被路径守卫拒绝', async () => {
    const workspace = await makeReadyWorkspace();
    try {
      const sheet = {
        ...sheetAt(workspace, '1_brief'),
        step2_script: { selected_final: '../acc_b/secret.md', deai_passed: true },
      };
      const error = await expectMdeskPromise(
        transitionSheet({ root: workspace.root, sheet, handbook: workspace.handbook, target: '2_scripted' }),
        'MD_PATH_ESCAPE',
      );
      expect(error.code).toBe('MD_PATH_ESCAPE');
    } finally {
      await rm(workspace.root, { recursive: true, force: true });
    }
  });

  it('3_prepped 缺文件/缺图片拒绝', async () => {
    const workspace = await makeReadyWorkspace();
    try {
      const sheet = {
        ...sheetAt(workspace, '2_scripted'),
        step3_prep: {
          teleprompter_file: null,
          shot_list_file: null,
          generated_images: [{ id: 'x', role: 'broll', path: `prep/images/missing.png` }],
        },
      };
      const error = await expectReject(
        transitionSheet({ root: workspace.root, sheet, handbook: workspace.handbook, target: '3_prepped' }),
        'MISSING_PREREQUISITES',
      );
      expect((error.details as { missing: string[] }).missing).toEqual(
        expect.arrayContaining([
          'step3_prep.teleprompter_file',
          'step3_prep.shot_list_file',
          'step3_prep.generated_images.0.path',
        ]),
      );
    } finally {
      await rm(workspace.root, { recursive: true, force: true });
    }
  });

  it('3_prepped 无 generated_images 时允许推进', async () => {
    const workspace = await makeReadyWorkspace();
    try {
      const sheet = {
        ...sheetAt(workspace, '2_scripted'),
        step3_prep: {
          teleprompter_file: 'prep/teleprompter.md',
          shot_list_file: 'prep/shot_list.md',
        },
      };
      const result = await transitionSheet({
        root: workspace.root,
        sheet,
        handbook: workspace.handbook,
        target: '3_prepped',
      });
      expect(result.status).toBe('3_prepped');
    } finally {
      await rm(workspace.root, { recursive: true, force: true });
    }
  });

  it('4_shot_asr 缺段数/草稿/文件拒绝', async () => {
    const workspace = await makeReadyWorkspace();
    try {
      const sheet = {
        ...sheetAt(workspace, '3_prepped'),
        step4_asr: { asr_segments_file: 'missing.json', jianying_source_draft: null },
      };
      const error = await expectReject(
        transitionSheet({ root: workspace.root, sheet, handbook: workspace.handbook, target: '4_shot_asr' }),
        'MISSING_PREREQUISITES',
      );
      expect((error.details as { missing: string[] }).missing).toEqual(
        expect.arrayContaining([
          'step4_asr.asr_segments_file',
          'step4_asr.asr_segments_count',
          'step4_asr.jianying_source_draft',
        ]),
      );
    } finally {
      await rm(workspace.root, { recursive: true, force: true });
    }
  });

  it('4_shot_asr asr_segments_file 缺省为 asr.json 时允许推进', async () => {
    const workspace = await makeReadyWorkspace();
    try {
      const sheet = {
        ...sheetAt(workspace, '3_prepped'),
        step4_asr: {
          jianying_source_draft: '草稿 01',
          asr_segments_count: 1,
        },
      };
      const result = await transitionSheet({
        root: workspace.root,
        sheet,
        handbook: workspace.handbook,
        target: '4_shot_asr',
      });
      expect(result.status).toBe('4_shot_asr');
    } finally {
      await rm(workspace.root, { recursive: true, force: true });
    }
  });

  it('5_edited 缺 validation/成片/时长/计划拒绝', async () => {
    const workspace = await makeReadyWorkspace();
    try {
      const sheet = {
        ...sheetAt(workspace, '4_shot_asr'),
        step4_asr: { ...sheetAt(workspace, '4_shot_asr').step4_asr, raw_video_duration_ms: null },
        step5_edit: { output_jianying_draft: null, validation: { passed: false, attempts: 0, issues: [] } },
      };
      const error = await expectReject(
        transitionSheet({ root: workspace.root, sheet, handbook: workspace.handbook, target: '5_edited' }),
        'MISSING_PREREQUISITES',
      );
      expect((error.details as { missing: string[] }).missing).toEqual(
        expect.arrayContaining([
          'step5_edit.validation.passed',
          'step5_edit.output_jianying_draft',
          'step4_asr.raw_video_duration_ms',
        ]),
      );
    } finally {
      await rm(workspace.root, { recursive: true, force: true });
    }
  });

  it('5_edited 计划非法/不一致/JSON 损坏拒绝', async () => {
    const workspace = await makeReadyWorkspace();
    try {
      const planPath = join(workspace.sheetDir, 'edit_plan.json');
      const sheet = sheetAt(workspace, '4_shot_asr');

      await writeFile(planPath, JSON.stringify({ ...workspace.editPlan, timeline: [] }), 'utf8');
      await expectReject(
        transitionSheet({ root: workspace.root, sheet, handbook: workspace.handbook, target: '5_edited' }),
        'EDIT_PLAN_INVALID',
      );

      await writeFile(planPath, JSON.stringify({ ...workspace.editPlan, account_id: 'acc_b' }), 'utf8');
      await expectReject(
        transitionSheet({ root: workspace.root, sheet, handbook: workspace.handbook, target: '5_edited' }),
        'EDIT_PLAN_MISMATCH',
      );

      await writeFile(planPath, '{broken', 'utf8');
      await expectReject(
        transitionSheet({ root: workspace.root, sheet, handbook: workspace.handbook, target: '5_edited' }),
        'INVALID_JSON',
      );
    } finally {
      await rm(workspace.root, { recursive: true, force: true });
    }
  });

  it('6_reviewed 缺少 review / URL / 72h 指标拒绝', async () => {
    const workspace = await makeReadyWorkspace();
    try {
      const reviewPath = join(workspace.sheetDir, 'review.json');
      const sheet = { ...sheetAt(workspace, '5_edited'), step6_review: undefined };

      await rm(reviewPath);
      const missingFile = await expectReject(
        transitionSheet({ root: workspace.root, sheet, handbook: workspace.handbook, target: '6_reviewed' }),
        'MISSING_PREREQUISITES',
      );
      expect((missingFile.details as { missing: string[] }).missing).toContain(
        'step6_review.review_file',
      );

      await writeFile(
        reviewPath,
        JSON.stringify({ ...workspace.review, published_url: null }),
        'utf8',
      );
      const noUrl = await expectReject(
        transitionSheet({ root: workspace.root, sheet, handbook: workspace.handbook, target: '6_reviewed' }),
        'MISSING_PREREQUISITES',
      );
      expect((noUrl.details as { missing: string[] }).missing).toContain('review.published_url');

      const withoutMetrics = { ...workspace.review };
      delete withoutMetrics.metrics_72h;
      await writeFile(reviewPath, JSON.stringify(withoutMetrics), 'utf8');
      const noMetrics = await expectReject(
        transitionSheet({ root: workspace.root, sheet, handbook: workspace.handbook, target: '6_reviewed' }),
        'MISSING_PREREQUISITES',
      );
      expect((noMetrics.details as { missing: string[] }).missing).toContain('review.metrics_72h');
    } finally {
      await rm(workspace.root, { recursive: true, force: true });
    }
  });

  it('6_reviewed review 非法/不一致拒绝', async () => {
    const workspace = await makeReadyWorkspace();
    try {
      const reviewPath = join(workspace.sheetDir, 'review.json');
      const sheet = sheetAt(workspace, '5_edited');
      await writeFile(
        reviewPath,
        JSON.stringify({ ...workspace.review, platform: 'bilibili' }),
        'utf8',
      );
      await expectReject(
        transitionSheet({ root: workspace.root, sheet, handbook: workspace.handbook, target: '6_reviewed' }),
        'REVIEW_INVALID',
      );
      await writeFile(
        reviewPath,
        JSON.stringify({ ...workspace.review, account_id: 'acc_b' }),
        'utf8',
      );
      await expectReject(
        transitionSheet({ root: workspace.root, sheet, handbook: workspace.handbook, target: '6_reviewed' }),
        'REVIEW_MISMATCH',
      );
    } finally {
      await rm(workspace.root, { recursive: true, force: true });
    }
  });

  it('无 status_history 与已有 history 都正确追加', async () => {
    const workspace = await makeReadyWorkspace();
    try {
      const sheet = { ...sheetAt(workspace, '1_brief'), status_history: undefined };
      const result = await transitionSheet({
        root: workspace.root,
        sheet,
        handbook: workspace.handbook,
        target: '2_scripted',
      });
      expect(result.status_history).toHaveLength(1);
    } finally {
      await rm(workspace.root, { recursive: true, force: true });
    }
  });
});