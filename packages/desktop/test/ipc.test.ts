import { describe, expect, it } from 'vitest';
import { MdeskError } from '@mediadesk/core';
import {
  artifactPreviewInputSchema,
  crashAckSchema,
  createSheetTaskSchema,
  parseInput,
  selectTaskSchema,
  taskIdInputSchema,
  wechatPublishSchema,
  publishTaskInputSchema,
  publishManualCompleteSchema,
} from '../src/main/ipc-schemas.js';

function catchInput(schema: Parameters<typeof parseInput>[0], payload: unknown): MdeskError {
  try {
    parseInput(schema, payload);
  } catch (error) {
    expect(error).toBeInstanceOf(MdeskError);
    return error as MdeskError;
  }
  throw new Error('预期 IPC 入参被拒绝');
}

describe('IPC 入参 Zod 单测', () => {
  it('Step 1 goal 必填，合法 goal 通过', () => {
    const goalMissing = catchInput(createSheetTaskSchema, {
      accountId: 'acc_a',
      idea: '真实素材',
    });
    expect(goalMissing.code).toBe('MD_SCHEMA_INVALID');
    expect(goalMissing.exitCode).toBe(1);

    expect(
      parseInput(createSheetTaskSchema, {
        accountId: 'acc_a',
        idea: '真实素材',
        goal: 'traffic',
      }),
    ).toMatchObject({ goal: 'traffic' });

    expect(
      catchInput(createSheetTaskSchema, {
        accountId: 'acc_a',
        idea: '真实素材',
        goal: 'unknown',
      }).code,
    ).toBe('MD_SCHEMA_INVALID');
  });

  it('task_id 只接受 t_[a-f0-9]{8}，拒绝路径/额外字段', () => {
    expect(parseInput(taskIdInputSchema, { taskId: 't_12345678' })).toEqual({
      taskId: 't_12345678',
    });
    for (const taskId of ['t_1234567', 't_123456789', '../t_12345678', 't_../../x']) {
      expect(catchInput(taskIdInputSchema, { taskId }).code).toBe('MD_SCHEMA_INVALID');
    }
    expect(
      catchInput(taskIdInputSchema, { taskId: 't_12345678', extra: true }).code,
    ).toBe('MD_SCHEMA_INVALID');
  });

  it('公众号发布入参只接受账号/制片单/动作，拒绝密钥与路径字段', () => {
    expect(
      parseInput(wechatPublishSchema, {
        accountId: 'acc_a',
        sheetId: '20260101_120000_abcd',
        action: 'publish',
      }),
    ).toEqual({
      accountId: 'acc_a',
      sheetId: '20260101_120000_abcd',
      action: 'publish',
    });
    for (const invalid of [
      { accountId: 'acc_a', sheetId: '20260101_120000_abcd', action: 'delete' },
      { accountId: 'acc_a', sheetId: '20260101_120000_abcd', action: 'draft', appSecret: 'x' },
      { accountId: 'acc_a', sheetId: '../escape', action: 'draft' },
      { accountId: 'acc_a', sheetId: '20260101_120000_abcd', action: 'draft', coverPath: 'C:/x.png' },
    ]) {
      expect(catchInput(wechatPublishSchema, invalid).code).toBe('MD_SCHEMA_INVALID');
    }
  });

  it('发布中心入参只接受 pt_ 任务 ID 与可选备注，拒绝路径/密钥/多余字段', () => {
    expect(parseInput(publishTaskInputSchema, { taskId: 'pt_12345678' })).toEqual({
      taskId: 'pt_12345678',
    });
    expect(
      parseInput(publishManualCompleteSchema, { taskId: 'pt_12345678', note: '已上传小红书' }),
    ).toMatchObject({ taskId: 'pt_12345678', note: '已上传小红书' });
    for (const invalid of [
      { taskId: 't_12345678' },
      { taskId: 'pt_1234567' },
      { taskId: 'pt_12345678', path: 'C:/x.mp4' },
      { taskId: 'pt_12345678', appSecret: 'x' },
      { taskId: 'pt_12345678', note: 'x'.repeat(501) },
    ]) {
      expect(catchInput(publishManualCompleteSchema, invalid).code).toBe('MD_SCHEMA_INVALID');
    }
  });

  it('script/select/artifact 入参严格校验', () => {
    expect(
      parseInput(selectTaskSchema, {
        accountId: 'acc_a',
        sheetId: '20260101_120000_abcd',
        variantId: 'v2',
      }),
    ).toMatchObject({ variantId: 'v2' });
    expect(
      catchInput(selectTaskSchema, {
        accountId: 'acc_a',
        sheetId: '20260101_120000_abcd',
        variantId: 'v4',
      }).code,
    ).toBe('MD_SCHEMA_INVALID');
    expect(
      catchInput(artifactPreviewInputSchema, {
        accountId: '../acc_a',
        sheetId: '20260101_120000_abcd',
        path: 'prep/images/cover.svg',
      }).code,
    ).toBe('MD_SCHEMA_INVALID');
  });

  it('崩溃确认入参只接受 crash-*.jsonl，拒绝路径穿越/额外字段', () => {
    expect(parseInput(crashAckSchema, { fileName: 'crash-2026-06-01T10-00-00-000Z.jsonl' })).toEqual({
      fileName: 'crash-2026-06-01T10-00-00-000Z.jsonl',
    });
    for (const invalid of [
      { fileName: '../crash-evil.jsonl' },
      { fileName: 'crash-a/../b.jsonl' },
      { fileName: 'evil.jsonl' },
      { fileName: 'crash-x.txt' },
      { fileName: 'crash-ok.jsonl', extra: true },
    ]) {
      expect(catchInput(crashAckSchema, invalid).code).toBe('MD_SCHEMA_INVALID');
    }
  });
});
