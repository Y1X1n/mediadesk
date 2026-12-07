import { readFile, readdir, stat } from 'node:fs/promises';
import {
  MdeskError,
  getAccount,
  isSheetId,
  listAccounts,
  parseAsr,
  parseSheet,
  parseScriptVariant,
  resolveAccountPath,
  resolveSheetPath,
  toMdeskError,
  type ScriptVariant,
  type Sheet,
} from '@mediadesk/core';
import type {
  AccountDto,
  AccountsDto,
  SheetArtifactDto,
  SheetDetailDto,
  SheetGeneratedImageDto,
  SheetIssueDto,
  SheetReadDto,
  SheetStepDto,
  SheetSummaryDto,
  SheetsDto,
  ScriptVariantSummaryDto,
  ArtifactPreviewDto,
} from '../shared/ipc.js';

const SHEET_STATUS_ORDER = [
  '1_brief',
  '2_scripted',
  '3_prepped',
  '4_shot_asr',
  '5_edited',
  '6_reviewed',
] as const;

const STEP_LABELS = ['立项', '写稿', '筹备', '实拍', '剪辑', '复盘'] as const;

function errorText(error: unknown): string {
  const normalized = toMdeskError(error);
  return `${normalized.code}: ${normalized.message}`;
}

function stableAccountError(entry: string): string {
  if (entry.includes('账号目录不存在')) {
    return 'MD_ACC_NOT_FOUND';
  }
  if (entry.includes('账号 ID 非法')) {
    return 'MD_ACC_INVALID_ID';
  }
  if (entry.includes('handbook')) {
    return 'MD_ACC_HANDBOOK_INVALID';
  }
  return /^MD_[A-Z0-9_]+/.exec(entry)?.[0] ?? 'MD_ACC_INVALID';
}

function excerpt(text: string, limit = 60): string {
  const line = text.split('\n').find((value) => value.trim().length > 0)?.trim() ?? '';
  return line.length <= limit ? line : `${line.slice(0, limit)}…`;
}

async function readSheetSummaries(root: string, accountId: string): Promise<SheetSummaryDto[]> {
  let entries;
  try {
    entries = await readdir(resolveAccountPath(root, accountId, 'sheets'), {
      withFileTypes: true,
    });
  } catch {
    return [];
  }
  const summaries: SheetSummaryDto[] = [];
  for (const entry of entries.sort((left, right) => left.name.localeCompare(right.name, 'en'))) {
    if (!entry.isDirectory()) {
      continue;
    }
    const sheetId = entry.name;
    if (!isSheetId(sheetId)) {
      summaries.push({
        sheetId,
        status: 'invalid',
        coreStoryExcerpt: '',
        updatedAt: '',
        valid: false,
        awaitingConfirmation: false,
        error: 'sheet_id 目录名非法',
      });
      continue;
    }
    try {
      const sheetPath = resolveAccountPath(
        root,
        accountId,
        `sheets/${sheetId}/sheet.json`,
      );
      const sheet = parseSheet(JSON.parse(await readFile(sheetPath, 'utf8')) as unknown);
      if (sheet.sheet_id !== sheetId || sheet.account_id !== accountId) {
        throw new MdeskError('MD_SCHEMA_INVALID', 'sheet_id/account_id 与目录不一致');
      }
      summaries.push({
        sheetId,
        status: sheet.status,
        coreStoryExcerpt: excerpt(sheet.step1_brief.core_story),
        updatedAt: sheet.updated_at,
        valid: true,
        awaitingConfirmation:
          sheet.status === '1_brief' && sheet.step1_brief.confirmed_at == null,
      });
    } catch (error) {
      summaries.push({
        sheetId,
        status: 'invalid',
        coreStoryExcerpt: '',
        updatedAt: '',
        valid: false,
        awaitingConfirmation: false,
        error: errorText(error),
      });
    }
  }
  return summaries;
}

export async function readAccountList(root: string): Promise<AccountsDto> {
  const listed = await listAccounts(root);
  const accounts: AccountDto[] = [];
  for (const summary of listed.accounts) {
    let invalidCount = 0;
    if (summary.valid) {
      const sheets = await readSheetSummaries(root, summary.id);
      invalidCount = sheets.filter((sheet) => !sheet.valid).length;
    }
    accounts.push({
      id: summary.id,
      displayName: summary.displayName,
      mode: summary.mode,
      modeLabel: summary.modeLabel,
      sheetCount: summary.sheetCount,
      invalidCount,
      valid: summary.valid,
      errors: summary.errors.map(stableAccountError),
    });
  }
  return { accounts };
}

export async function readSheetList(root: string, accountId: string): Promise<SheetsDto> {
  const account = await getAccount(root, accountId);
  if (!account.valid) {
    throw new MdeskError('MD_ACC_NOT_FOUND', `账号 ${accountId} 不存在或 handbook 非法`);
  }
  return { sheets: await readSheetSummaries(root, accountId) };
}

async function checkArtifact(
  root: string,
  accountId: string,
  sheetId: string,
  label: string,
  relativePath: string | null | undefined,
): Promise<SheetArtifactDto | null> {
  if (relativePath === null || relativePath === undefined || relativePath.length === 0) {
    return null;
  }
  let exists: boolean;
  try {
    const absolute = resolveSheetPath(root, accountId, sheetId, relativePath);
    const metadata = await stat(absolute);
    exists = metadata.isFile() || metadata.isDirectory();
  } catch {
    exists = false;
  }
  return { label, path: relativePath, exists };
}

/** 读取 asr.json 的 timing_mode（无 asr 文件时返回 null；旧文件视为 exact）。 */
async function readAsrTimingMode(
  root: string,
  accountId: string,
  sheetId: string,
  relative: string | undefined,
): Promise<'exact' | 'estimated' | null> {
  if (relative === undefined) {
    return null;
  }
  try {
    const asr = parseAsr(
      JSON.parse(
        await readFile(resolveSheetPath(root, accountId, sheetId, relative, 'asr_segments_file'), 'utf8'),
      ) as unknown,
    );
    return asr.timing_mode === 'estimated' ? 'estimated' : 'exact';
  } catch {
    return null;
  }
}

function buildSteps(sheet: Sheet): SheetStepDto[] {
  const statusIndex = SHEET_STATUS_ORDER.indexOf(sheet.status);
  const completedThrough = sheet.status === '1_brief' ? 0 : statusIndex + 1;
  const details = [
    `${sheet.step1_brief.goal_type ?? '目标待确认'} · ${excerpt(sheet.step1_brief.core_story, 40)}`,
    sheet.step2_script?.selected_final ? '终稿已生成' : '待写稿',
    sheet.step3_prep?.teleprompter_file ? '提词器已准备' : '待筹备',
    sheet.step4_asr?.asr_segments_count
      ? `字幕片段 ${sheet.step4_asr.asr_segments_count}`
      : '待实拍',
    sheet.step5_edit?.validation?.passed ? '剪辑校验通过' : '待剪辑',
    sheet.step6_review?.review_file ? '复盘已生成' : '待复盘',
  ];
  return STEP_LABELS.map((label, index) => {
    const step = (index + 1) as SheetStepDto['step'];
    const state: SheetStepDto['state'] =
      step <= completedThrough ? 'done' : step === completedThrough + 1 ? 'current' : 'pending';
    return { step, label, state, detail: details[index] ?? '' };
  });
}

async function readVariants(
  root: string,
  accountId: string,
  sheetId: string,
): Promise<ScriptVariantSummaryDto[]> {
  const dir = resolveSheetPath(root, accountId, sheetId, 'variants', 'variants');
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const variants: ScriptVariantSummaryDto[] = [];
  for (const entry of entries.sort((left, right) => left.name.localeCompare(right.name, 'en'))) {
    if (!entry.isFile() || !/^v[1-3]_[a-z]+\.json$/.test(entry.name)) {
      continue;
    }
    try {
      const path = resolveSheetPath(
        root,
        accountId,
        sheetId,
        `variants/${entry.name}`,
        'script_variant',
      );
      const variant = parseScriptVariant(
        JSON.parse(await readFile(path, 'utf8')) as unknown,
      ) as ScriptVariant;
      variants.push({
        variantId: variant.variant_id,
        angle: variant.angle,
        title: variant.title,
        hook: variant.hook,
        bodyExcerpt: excerpt(variant.body_markdown, 120),
        cta: variant.cta,
        deaiPassed: variant.deai?.passed === true,
        dedupMaxSimilarity: variant.dedup?.max_similarity ?? null,
      });
    } catch {
      // 损坏变体不阻塞制片单详情；任务/错误仍可从文件诊断。
    }
  }
  return variants;
}

/** 产物预览：只接受 sheet 内相对路径，经过 path-guard，单文件上限 1MB。 */
export async function readArtifactPreview(
  root: string,
  accountId: string,
  sheetId: string,
  relativePath: string,
): Promise<ArtifactPreviewDto> {
  const absolute = resolveSheetPath(root, accountId, sheetId, relativePath, 'artifact');
  const metadata = await stat(absolute);
  if (!metadata.isFile() || metadata.size > 1_000_000) {
    throw new MdeskError('MD_SCHEMA_INVALID', '产物不存在或超过预览上限', {
      details: { path: relativePath },
    });
  }
  const bytes = await readFile(absolute);
  const lower = relativePath.toLowerCase();
  if (lower.endsWith('.svg') || lower.endsWith('.png') || lower.endsWith('.jpg') || lower.endsWith('.jpeg')) {
    const mimeType = lower.endsWith('.svg')
      ? 'image/svg+xml'
      : lower.endsWith('.png')
        ? 'image/png'
        : 'image/jpeg';
    return {
      kind: 'image',
      content: `data:${mimeType};base64,${bytes.toString('base64')}`,
      mimeType,
      truncated: false,
    };
  }
  const text = bytes.toString('utf8');
  return { kind: 'text', content: text, truncated: false };
}

export async function readSheetDetail(
  root: string,
  accountId: string,
  sheetId: string,
): Promise<SheetReadDto> {
  const sheetPath = resolveAccountPath(root, accountId, `sheets/${sheetId}/sheet.json`);
  let sheet: Sheet;
  try {
    sheet = parseSheet(JSON.parse(await readFile(sheetPath, 'utf8')) as unknown);
  } catch (error) {
    throw new MdeskError('MD_SCHEMA_INVALID', '制片单读取失败', {
      cause: error,
      remediation: '检查 sheet.json 字段后重试',
    });
  }
  if (sheet.sheet_id !== sheetId || sheet.account_id !== accountId) {
    throw new MdeskError('MD_SCHEMA_INVALID', 'sheet_id/account_id 与目录不一致');
  }
  const generated = await Promise.all(
    (sheet.step3_prep?.generated_images ?? []).map(async (image): Promise<{
      dto: SheetGeneratedImageDto;
      artifact: SheetArtifactDto | null;
    }> => {
      const artifact = await checkArtifact(
        root,
        accountId,
        sheetId,
        `配图 ${image.id}`,
        image.path,
      );
      return {
        dto: {
          id: image.id,
          role: image.role,
          cue: image.cue ?? null,
          path: image.path,
          exists: artifact?.exists ?? false,
        },
        artifact,
      };
    }),
  );
  const artpool = await Promise.all([
    checkArtifact(root, accountId, sheetId, '终稿', sheet.step2_script?.selected_final),
    checkArtifact(
      root,
      accountId,
      sheetId,
      '提词器',
      sheet.step3_prep?.teleprompter_file,
    ),
    checkArtifact(root, accountId, sheetId, '拍摄清单', sheet.step3_prep?.shot_list_file),
    checkArtifact(
      root,
      accountId,
      sheetId,
      '字幕',
      sheet.step4_asr?.asr_segments_file,
    ),
    checkArtifact(root, accountId, sheetId, '剪辑计划', sheet.step5_edit?.edit_plan_path),
    checkArtifact(root, accountId, sheetId, '复盘', sheet.step6_review?.review_file),
  ]);
  const artifacts = [
    ...artpool.filter((item): item is SheetArtifactDto => item !== null),
    ...generated
      .map((item) => item.artifact)
      .filter((item): item is SheetArtifactDto => item !== null),
  ];
  const awaitingConfirmation =
    sheet.status === '1_brief' && sheet.step1_brief.confirmed_at == null;
  const issues: SheetIssueDto[] = [];
  if (awaitingConfirmation) {
    issues.push({
      code: 'STEP1_UNCONFIRMED',
      path: 'step1_brief.confirmed_at',
      message: 'Step 1 待人工确认',
    });
  }
  for (const issue of sheet.step5_edit?.validation?.issues ?? []) {
    issues.push({ code: issue.code, path: issue.path, message: issue.message });
  }
  const detail: SheetDetailDto = {
    sheetId: sheet.sheet_id,
    accountId: sheet.account_id,
    status: sheet.status,
    createdAt: sheet.created_at,
    updatedAt: sheet.updated_at,
    goalType: sheet.step1_brief.goal_type ?? null,
    coreStory: sheet.step1_brief.core_story,
    frameworkRef: sheet.step1_brief.framework_ref ?? null,
    awaitingConfirmation,
    timingMode: await readAsrTimingMode(root, accountId, sheetId, sheet.step4_asr?.asr_segments_file),
    steps: buildSteps(sheet),
  };
  return {
    sheet: detail,
    artifacts,
    generatedImages: generated.map((item) => item.dto),
    issues,
    variants: await readVariants(root, accountId, sheetId),
  };
}