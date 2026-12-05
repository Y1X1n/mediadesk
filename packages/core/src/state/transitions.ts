import { readFile, stat } from 'node:fs/promises';
import { MdeskError } from '../errors.js';
import { resolveSheetPath } from '../fs/path-guard.js';
import { formatZodIssues } from '../schema/common.js';
import { editPlanSchema } from '../schema/edit-plan.js';
import { reviewSchema } from '../schema/review.js';
import { SHEET_STATUSES, type Sheet, type SheetStatus } from '../schema/sheet.js';
import type { Handbook } from '../schema/handbook.js';

export const PREP_PLACEHOLDER = '（待补充）';

export interface TransitionSheetOptions {
  root: string;
  sheet: Sheet;
  handbook: Handbook;
  target: SheetStatus;
  now?: () => Date;
}

function reject(
  target: SheetStatus,
  reason: string,
  details: Record<string, unknown> = {},
): never {
  throw new MdeskError('MD_SCHEMA_INVALID', `无法推进到 ${target}`, {
    remediation: '补齐当前步骤的产物、人工确认与必要文件后重试',
    details: { scope: 'state_transition', target, reason, ...details },
  });
}

function isFilled(value: string | null | undefined): value is string {
  return value !== null && value !== undefined && value.trim().length > 0;
}

function isPlaceholder(value: string): boolean {
  return value.trim() === PREP_PLACEHOLDER;
}

interface FileCheck {
  field: string;
  relativePath: string;
}

async function checkFiles(
  root: string,
  accountId: string,
  sheetId: string,
  checks: FileCheck[],
  missing: string[],
): Promise<void> {
  for (const check of checks) {
    const absolute = resolveSheetPath(root, accountId, sheetId, check.relativePath, check.field);
    const metadata = await stat(absolute).catch(() => undefined);
    if (metadata?.isFile() !== true) {
      missing.push(check.field);
    }
  }
}

async function readJsonForGuard(
  root: string,
  accountId: string,
  sheetId: string,
  relativePath: string,
  field: string,
  target: SheetStatus,
): Promise<unknown> {
  const absolute = resolveSheetPath(root, accountId, sheetId, relativePath, field);
  const text = await readFile(absolute, 'utf8');
  try {
    return JSON.parse(text) as unknown;
  } catch {
    reject(target, 'INVALID_JSON', { field });
  }
}

function requireFields(
  target: SheetStatus,
  missing: string[],
  context: Record<string, unknown> = {},
): void {
  if (missing.length > 0) {
    reject(target, 'MISSING_PREREQUISITES', { missing, ...context });
  }
}

/**
 * 制片单状态机：status = 最近完成闸门；只允许逐级向前，不实现 reopen。
 * 返回带 status_history 的新对象，不直接写盘（写盘由命令层加锁 + 原子写）。
 */
export async function transitionSheet(options: TransitionSheetOptions): Promise<Sheet> {
  const { root, sheet, handbook, target } = options;
  const now = options.now ?? (() => new Date());

  if (sheet.account_id !== handbook.account_id) {
    reject(target, 'ACCOUNT_MISMATCH', {
      sheetAccount: sheet.account_id,
      handbookAccount: handbook.account_id,
    });
  }

  const currentIndex = SHEET_STATUSES.indexOf(sheet.status);
  const targetIndex = SHEET_STATUSES.indexOf(target);
  if (currentIndex === -1 || targetIndex !== currentIndex + 1) {
    reject(target, 'NOT_SEQUENTIAL', { current: sheet.status, next: SHEET_STATUSES[currentIndex + 1] ?? null });
  }

  const missing: string[] = [];
  const fileChecks: FileCheck[] = [];
  let planPathToRead: string | undefined;
  let reviewPathToRead: string | undefined;

  if (target === '2_scripted') {
    const { step1_brief: brief } = sheet;
    if (!isFilled(brief.confirmed_at)) {
      missing.push('step1_brief.confirmed_at');
    }
    if (brief.goal_type === null || brief.goal_type === undefined) {
      missing.push('step1_brief.goal_type');
    }
    if (!isFilled(handbook.persona.role) || isPlaceholder(handbook.persona.role)) {
      missing.push('handbook.persona.role');
    }
    if (
      !isFilled(handbook.persona.target_audience) ||
      isPlaceholder(handbook.persona.target_audience)
    ) {
      missing.push('handbook.persona.target_audience');
    }
    const selected = sheet.step2_script?.selected_final;
    if (!isFilled(selected)) {
      missing.push('step2_script.selected_final');
    } else {
      fileChecks.push({ field: 'step2_script.selected_final', relativePath: selected });
    }
    if (sheet.step2_script?.deai_passed !== true) {
      missing.push('step2_script.deai_passed');
    }
  }

  if (target === '3_prepped') {
    const prep = sheet.step3_prep;
    for (const [field, relativePath] of [
      ['step3_prep.teleprompter_file', prep?.teleprompter_file],
      ['step3_prep.shot_list_file', prep?.shot_list_file],
    ] as const) {
      if (!isFilled(relativePath)) {
        missing.push(field);
      } else {
        fileChecks.push({ field, relativePath });
      }
    }
    for (const [index, image] of (prep?.generated_images ?? []).entries()) {
      fileChecks.push({ field: `step3_prep.generated_images.${index}.path`, relativePath: image.path });
    }
  }

  if (target === '4_shot_asr') {
    const asr = sheet.step4_asr;
    const segmentsFile = asr?.asr_segments_file ?? 'asr.json';
    fileChecks.push({ field: 'step4_asr.asr_segments_file', relativePath: segmentsFile });
    if ((asr?.asr_segments_count ?? 0) <= 0) {
      missing.push('step4_asr.asr_segments_count');
    }
    if (!isFilled(asr?.jianying_source_draft)) {
      missing.push('step4_asr.jianying_source_draft');
    }
  }

  if (target === '5_edited') {
    const edit = sheet.step5_edit;
    const planPath = edit?.edit_plan_path ?? 'edit_plan.json';
    fileChecks.push({ field: 'step5_edit.edit_plan_path', relativePath: planPath });
    if (edit?.validation?.passed !== true) {
      missing.push('step5_edit.validation.passed');
    }
    if (!isFilled(edit?.output_jianying_draft)) {
      missing.push('step5_edit.output_jianying_draft');
    }
    if (!((sheet.step4_asr?.raw_video_duration_ms ?? 0) > 0)) {
      missing.push('step4_asr.raw_video_duration_ms');
    }
    planPathToRead = planPath;
  }

  if (target === '6_reviewed') {
    const reviewFile = sheet.step6_review?.review_file ?? 'review.json';
    fileChecks.push({ field: 'step6_review.review_file', relativePath: reviewFile });
    reviewPathToRead = reviewFile;
  }

  await checkFiles(root, sheet.account_id, sheet.sheet_id, fileChecks, missing);

  if (planPathToRead !== undefined && missing.length === 0) {
    const planValue = await readJsonForGuard(
      root,
      sheet.account_id,
      sheet.sheet_id,
      planPathToRead,
      'edit_plan',
      target,
    );
    const parsedPlan = editPlanSchema.safeParse(planValue);
    if (!parsedPlan.success) {
      reject(target, 'EDIT_PLAN_INVALID', {
        field: 'edit_plan',
        issues: formatZodIssues(parsedPlan.error),
      });
    }
    if (
      parsedPlan.data.sheet_id !== sheet.sheet_id ||
      parsedPlan.data.account_id !== sheet.account_id
    ) {
      reject(target, 'EDIT_PLAN_MISMATCH', {
        field: 'edit_plan',
        sheetId: parsedPlan.data.sheet_id,
        accountId: parsedPlan.data.account_id,
      });
    }
  }

  if (reviewPathToRead !== undefined && missing.length === 0) {
    const reviewValue = await readJsonForGuard(
      root,
      sheet.account_id,
      sheet.sheet_id,
      reviewPathToRead,
      'review',
      target,
    );
    const parsedReview = reviewSchema.safeParse(reviewValue);
    if (!parsedReview.success) {
      reject(target, 'REVIEW_INVALID', {
        field: 'review',
        issues: formatZodIssues(parsedReview.error),
      });
    }
    if (
      parsedReview.data.sheet_id !== sheet.sheet_id ||
      parsedReview.data.account_id !== sheet.account_id
    ) {
      reject(target, 'REVIEW_MISMATCH', {
        field: 'review',
        sheetId: parsedReview.data.sheet_id,
        accountId: parsedReview.data.account_id,
      });
    }
    if (!isFilled(parsedReview.data.published_url)) {
      missing.push('review.published_url');
    }
    if (parsedReview.data.metrics_72h === null || parsedReview.data.metrics_72h === undefined) {
      missing.push('review.metrics_72h');
    }
  }

  requireFields(target, missing);

  const at = now().toISOString();
  const history = sheet.status_history ?? [];
  return {
    ...sheet,
    status: target,
    updated_at: at,
    status_history: [...history, { from: sheet.status, to: target, at }],
  };
}