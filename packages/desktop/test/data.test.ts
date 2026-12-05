import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  readAccountList,
  readSheetDetail,
  readSheetList,
} from '../src/main/data.js';
import { createDesktopFixtures, type DesktopFixtures } from '../e2e/fixtures.js';

let fixtures: DesktopFixtures;

beforeAll(async () => {
  fixtures = await createDesktopFixtures();
});

afterAll(async () => {
  await rm(join(fileURLToPath(new URL('../../../', import.meta.url)), 'sandbox', 'e2e-desktop'), {
    recursive: true,
    force: true,
  });
});

describe('desktop main data', () => {
  it('列出两个账号及 sheets/invalid 计数', async () => {
    const result = await readAccountList(fixtures.populated);
    expect(result.accounts).toHaveLength(2);
    expect(result.accounts[0]).toMatchObject({
      id: 'acc_alpha',
      mode: 1,
      sheetCount: 3,
      invalidCount: 0,
      valid: true,
    });
    expect(result.accounts[1]).toMatchObject({
      id: 'acc_beta',
      mode: 3,
      sheetCount: 4,
      invalidCount: 1,
      valid: true,
    });
  });

  it('读取合法制片单列表与 waiting 状态', async () => {
    const result = await readSheetList(fixtures.populated, 'acc_alpha');
    expect(result.sheets).toHaveLength(3);
    expect(result.sheets.map((sheet) => sheet.status)).toEqual([
      '1_brief',
      '2_scripted',
      '3_prepped',
    ]);
    expect(result.sheets[0]?.awaitingConfirmation).toBe(true);
    expect(result.sheets[0]?.coreStoryExcerpt).toContain('早上七点');
    expect(result.sheets.filter((sheet) => !sheet.valid)).toHaveLength(0);
  });

  it('读取含非法 sheet 的列表：valid=false + error', async () => {
    const result = await readSheetList(fixtures.populated, 'acc_beta');
    expect(result.sheets).toHaveLength(4);
    const invalid = result.sheets.find((sheet) => !sheet.valid);
    expect(invalid?.status).toBe('invalid');
    expect(invalid?.error).toContain('MD_SCHEMA_INVALID');
  });

  it('读取 1_brief 详情：6 步、当前步与 STEP1_UNCONFIRMED', async () => {
    const result = await readSheetDetail(
      fixtures.populated,
      'acc_alpha',
      '20260101_090000_aaaa',
    );
    expect(result.sheet).toMatchObject({
      sheetId: '20260101_090000_aaaa',
      accountId: 'acc_alpha',
      status: '1_brief',
      awaitingConfirmation: true,
    });
    expect(result.sheet.steps).toHaveLength(6);
    expect(result.sheet.steps[0]).toMatchObject({ step: 1, state: 'current', label: '立项' });
    const stepOneIssue = result.issues.some((issue) => issue.code === 'STEP1_UNCONFIRMED');
    expect(stepOneIssue).toBe(true);
    expect(result.artifacts).toHaveLength(0);
  });

  it('3_prepped 详情暴露 generated_images 与配图产物', async () => {
    const result = await readSheetDetail(
      fixtures.populated,
      'acc_alpha',
      '20260101_110000_aaaa',
    );
    expect(result.sheet.status).toBe('3_prepped');
    expect(result.generatedImages).toEqual([
      {
        id: 'img_cover',
        role: 'cover',
        cue: null,
        path: 'prep/cover.png',
        exists: true,
      },
    ]);
    const imageArtifact = result.artifacts.find((artifact) => artifact.label === '配图 img_cover');
    expect(imageArtifact).toMatchObject({ path: 'prep/cover.png', exists: true });
  });

  it('读取 5_edited 详情：产物存在性与校验问题', async () => {
    const result = await readSheetDetail(
      fixtures.populated,
      'acc_beta',
      '20260102_100000_bbbb',
    );
    expect(result.sheet.status).toBe('5_edited');
    expect(result.sheet.steps[5]).toMatchObject({ step: 6, state: 'current' });
    const subtitleIssue = result.issues.some((issue) => issue.code === 'SUBTITLE_TOO_LONG');
    expect(subtitleIssue).toBe(true);
    const editArtifact = result.artifacts.find((artifact) => artifact.label === '剪辑计划');
    expect(editArtifact).toMatchObject({
      path: 'edit_plan.json',
      exists: true,
    });
  });

  it('非法 sheet 详情读取抛 MD_SCHEMA_INVALID', async () => {
    await expect(
      readSheetDetail(fixtures.populated, 'acc_beta', '20260102_120000_bad0'),
    ).rejects.toMatchObject({ code: 'MD_SCHEMA_INVALID' });
  });

  it('账号不存在时读取列表抛 MD_ACC_NOT_FOUND', async () => {
    await expect(readSheetList(fixtures.populated, 'acc_missing')).rejects.toMatchObject({
      code: 'MD_ACC_NOT_FOUND',
    });
  });

  it('缺失 handbook 的账号 DTO errors 为稳定码且不含绝对路径', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-desktop-data-'));
    try {
      await mkdir(join(root, 'workspaces', 'acc_broken'), { recursive: true });
      const result = await readAccountList(root);
      expect(result.accounts).toHaveLength(1);
      expect(result.accounts[0]).toMatchObject({
        id: 'acc_broken',
        valid: false,
        errors: ['MD_ACC_HANDBOOK_INVALID'],
      });
      expect(JSON.stringify(result.accounts[0]?.errors)).not.toContain(root);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});