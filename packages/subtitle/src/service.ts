import { mkdir, readFile, readdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import {
  MdeskError,
  atomicWriteFile,
  atomicWriteJson,
  isAccountId,
  isSheetId,
  parseAsr,
  parseHandbook,
  parseSheet,
  resolveAccountPath,
  resolveSheetPath,
  resolveWorkspacePath,
  type Asr,
  type Handbook,
  type Sheet,
} from '@mediadesk/core';
import { subtitleError, SUBTITLE_OUTPUT } from './errors.js';
import {
  DEFAULT_MAX_CHARS_PER_LINE,
  segmentSubtitles,
  type SegmentationResult,
  type SubtitleCue,
} from './segment.js';
import { DEFAULT_ASS_STYLE, renderAss, renderSrt } from './render.js';

export interface GenerateSubtitlesOptions {
  root: string;
  sheetId: string;
  accountId?: string;
  /** 覆盖 handbook 行宽；未提供时读 handbook。 */
  maxCharsPerLine?: number;
  /** 测试/覆盖：直接提供 ASR 内容而非读盘。 */
  asr?: Asr;
  /** 人工微调保护：任一产物存在即跳过；true 表示强制覆盖。 */
  force?: boolean;
}

export interface GeneratedSubtitles {
  accountId: string;
  sheetId: string;
  asrFile: string;
  srtFile: string;
  assFile: string;
  /** SRT 侧车元数据（仅估算时间轴写出；精确时为 null）。 */
  metaFile: string | null;
  /** 时间轴来源：exact / estimated（DeepSeek ASR 无时间戳时为 estimated）。 */
  timingMode: 'exact' | 'estimated';
  cues: number;
  lines: number;
  maxLineWidth: number;
  maxCharsPerLine: number;
  rulesVersion: string;
  unsplittableCount: number;
  skipped: boolean;
}

export interface SubtitleArtifacts {
  cues: SubtitleCue[];
  segmentation: SegmentationResult;
  timingMode: 'exact' | 'estimated';
  srt: string;
  ass: string;
  /** 估算时间轴的 SRT 侧车元数据（精确时为 null，不写盘）。 */
  meta: SubtitleTimingMeta | null;
}

/** SRT 侧车元数据：标注估算时间轴，避免播放器把估算时间当精确时间。 */
export interface SubtitleTimingMeta {
  schema_version: 1;
  timing_mode: 'exact' | 'estimated';
  timing_source: string | null;
  note: string;
}

async function readHandbook(root: string, accountId: string): Promise<Handbook> {
  const path = resolveAccountPath(root, accountId, 'handbook.json', 'handbook');
  return parseHandbook(JSON.parse(await readFile(path, 'utf8')) as unknown);
}

async function readSheet(root: string, accountId: string, sheetId: string): Promise<Sheet> {
  const path = resolveAccountPath(root, accountId, `sheets/${sheetId}/sheet.json`, 'sheet');
  return parseSheet(JSON.parse(await readFile(path, 'utf8')) as unknown);
}

/** 仅按内容生成 SRT/ASS 与 segmentation，不写盘（纯函数便于测试/预览）。 */
export function buildSubtitles(
  asr: Asr,
  options: { maxCharsPerLine?: number } = {},
): SubtitleArtifacts {
  const segmentation = segmentSubtitles(asr.segments, {
    ...(options.maxCharsPerLine === undefined
      ? {}
      : { maxCharsPerLine: options.maxCharsPerLine }),
  });
  const timingMode: 'exact' | 'estimated' = asr.timing_mode === 'estimated' ? 'estimated' : 'exact';
  const estimated = timingMode === 'estimated';
  return {
    cues: segmentation.cues,
    segmentation,
    timingMode,
    srt: renderSrt(segmentation.cues),
    ass: renderAss(segmentation.cues, DEFAULT_ASS_STYLE, { estimated }),
    meta: estimated
      ? {
          schema_version: 1,
          timing_mode: 'estimated',
          timing_source: asr.timing_source ?? null,
          note: '时间轴为字符权重估算，非精确时间；剪片/对轴请以原片为准。',
        }
      : null,
  };
}

function assertSheetId(value: string): void {
  if (!isSheetId(value)) {
    throw new MdeskError('MD_SCHEMA_INVALID', 'sheet_id 格式非法', {
      remediation: '使用 YYYYMMDD_HHmmss_<4hex>',
      details: { field: 'sheet_id' },
    });
  }
}

/** 生成并写 asr.srt/asr.ass；已存在则默认不覆盖（保护人工微调），仍刷新 segmentation。 */
export async function generateSubtitles(
  options: GenerateSubtitlesOptions,
): Promise<GeneratedSubtitles> {
  assertSheetId(options.sheetId);
  if (options.accountId !== undefined && !isAccountId(options.accountId)) {
    throw new MdeskError('MD_SCHEMA_INVALID', 'account_id 格式非法', {
      details: { field: 'account_id' },
    });
  }
  const sheetPath = options.accountId === undefined
    ? undefined
    : resolveAccountPath(
        options.root,
        options.accountId,
        `sheets/${options.sheetId}/sheet.json`,
        'sheet',
      );
  let accountId = options.accountId;
  let sheet: Sheet | undefined;
  if (sheetPath !== undefined) {
    try {
      sheet = parseSheet(JSON.parse(await readFile(sheetPath, 'utf8')) as unknown);
    } catch {
      sheet = undefined;
    }
  }
  if (sheet === undefined) {
    const located = await locateSheet(options.root, options.sheetId);
    accountId = located.accountId;
    sheet = located.sheet;
  }
  if (accountId === undefined) {
    throw subtitleError(SUBTITLE_OUTPUT, '无法定位制片单账号', {
      details: { sheet_id: options.sheetId },
    });
  }
  if (sheet.sheet_id !== options.sheetId || sheet.account_id !== accountId) {
    throw subtitleError(SUBTITLE_OUTPUT, 'sheet_id/account_id 与目录不一致', {
      details: { sheet_id: options.sheetId, account_id: accountId },
    });
  }

  const handbook = await readHandbook(options.root, accountId);
  const maxCharsPerLine =
    options.maxCharsPerLine ??
    handbook.editing_rules.subtitle_max_chars_per_line ??
    DEFAULT_MAX_CHARS_PER_LINE;

  let asr: Asr;
  if (options.asr !== undefined) {
    asr = parseAsr(options.asr);
  } else {
    const asrRelative = sheet.step4_asr?.asr_segments_file;
    if (asrRelative === undefined) {
      throw subtitleError(SUBTITLE_OUTPUT, '制片单缺少 step4_asr.asr_segments_file', {
        remediation: '先运行 mdesk sheet asr 生成 asr.json',
        details: { sheet_id: options.sheetId },
      });
    }
    const asrPath = resolveSheetPath(options.root, accountId, options.sheetId, asrRelative, 'asr_segments_file');
    asr = parseAsr(JSON.parse(await readFile(asrPath, 'utf8')) as unknown);
  }

  // 先完成全部校验与序列化，再落盘：任何失败都不留下半成品。
  const artifacts = buildSubtitles(asr, { maxCharsPerLine });
  if (
    artifacts.segmentation.maxCharsPerLine !== maxCharsPerLine ||
    artifacts.segmentation.lineWidths.some((width) => width > maxCharsPerLine)
  ) {
    throw subtitleError(SUBTITLE_OUTPUT, '字幕行宽与配置不一致', {
      details: {
        max_chars_per_line: maxCharsPerLine,
        actual_max: artifacts.segmentation.lineWidths.length === 0
          ? 0
          : Math.max(...artifacts.segmentation.lineWidths),
      },
    });
  }
  const srtRelative = 'asr.srt';
  const assRelative = 'asr.ass';
  const metaRelative = 'asr.srt.meta.json';
  const srtPath = resolveSheetPath(options.root, accountId, options.sheetId, srtRelative, 'srt_file');
  const assPath = resolveSheetPath(options.root, accountId, options.sheetId, assRelative, 'ass_file');
  const metaPath = resolveSheetPath(options.root, accountId, options.sheetId, metaRelative, 'srt_meta_file');
  const asrPath = resolveSheetPath(
    options.root,
    accountId,
    options.sheetId,
    sheet.step4_asr?.asr_segments_file ?? 'asr.json',
    'asr_segments_file',
  );
  // 任一人工产物存在即视为人工微调：默认跳过；--force 才覆盖。
  const existingSrt = await readFile(srtPath, 'utf8').catch(() => undefined);
  const existingAss = await readFile(assPath, 'utf8').catch(() => undefined);
  const skipped = options.force !== true && (existingSrt !== undefined || existingAss !== undefined);
  if (!skipped) {
    await mkdir(dirname(srtPath), { recursive: true });
    await atomicWriteFile(srtPath, artifacts.srt);
    await atomicWriteFile(assPath, artifacts.ass);
    // SRT 不允许非标准行：估算时间用同名侧车 .meta.json 标注，SRT 本体保持合法格式。
    if (artifacts.meta !== null) {
      await atomicWriteJson(metaPath, artifacts.meta);
    }
  }
  // 跳过时不写指向不存在文件的 srt_file/ass_file（保留人工产物与 segmentation）。
  const next = parseAsr({
    ...asr,
    schema_version: 2,
    ...(skipped ? {} : { srt_file: srtRelative, ass_file: assRelative }),
    segmentation: {
      rules_version: artifacts.segmentation.rulesVersion,
      max_chars_per_line: artifacts.segmentation.maxCharsPerLine,
      unsplittable_count: artifacts.segmentation.unsplittableCount,
    },
  });
  await atomicWriteJson(asrPath, next);

  const lineWidths = artifacts.segmentation.lineWidths;
  return {
    accountId,
    sheetId: options.sheetId,
    asrFile: sheet.step4_asr?.asr_segments_file ?? 'asr.json',
    srtFile: srtRelative,
    assFile: assRelative,
    metaFile: !skipped && artifacts.meta !== null ? metaRelative : null,
    timingMode: artifacts.timingMode,
    cues: artifacts.cues.length,
    lines: lineWidths.length,
    maxLineWidth: lineWidths.length === 0 ? 0 : Math.max(...lineWidths),
    maxCharsPerLine: artifacts.segmentation.maxCharsPerLine,
    rulesVersion: artifacts.segmentation.rulesVersion,
    unsplittableCount: artifacts.segmentation.unsplittableCount,
    skipped,
  };
}

async function locateSheet(
  root: string,
  sheetId: string,
): Promise<{ accountId: string; sheet: Sheet }> {
  const workspaces = resolveWorkspacePath(root, 'workspaces', 'workspaces');
  let entries;
  try {
    entries = await readdir(workspaces, { withFileTypes: true });
  } catch {
    throw subtitleError(SUBTITLE_OUTPUT, '制片单不存在', { details: { sheet_id: sheetId } });
  }
  for (const entry of entries.sort((left, right) => left.name.localeCompare(right.name, 'en'))) {
    if (!entry.isDirectory() || !isAccountId(entry.name)) {
      continue;
    }
    try {
      const sheet = await readSheet(root, entry.name, sheetId);
      if (sheet.sheet_id === sheetId && sheet.account_id === entry.name) {
        return { accountId: entry.name, sheet };
      }
    } catch {
      // 继续扫描其他账号。
    }
  }
  throw subtitleError(SUBTITLE_OUTPUT, '制片单不存在', { details: { sheet_id: sheetId } });
}
