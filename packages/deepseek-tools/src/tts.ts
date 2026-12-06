import { createHash } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { atomicWriteFile, resolveWorkspacePath } from '@mediadesk/core';
import type { DeepseekToolsClient } from './client.js';
import {
  commitToolBudget,
  reserveToolBudget,
  rollbackToolBudget,
  type ToolBudgetOptions,
  type ToolBudgetReservation,
} from './budget.js';
import { assertConsent, type ConsentOptions } from './consent.js';
import { DS_TOOLS_FAILED, DS_TOOLS_DISABLED, dsToolsError } from './errors.js';

/**
 * DeepSeek TTS（Issue #75）。
 *
 * 官方字段（api-docs.deepseek.com/api/tts/，核验于 2026-12-07）：
 * - `POST /v1/tools/tts`，JSON body：`text`（必填，≤10,000 计费字符，body ≤64 KiB）、
 *   `voice_id`（`stella` 女 / `tide` 男，默认 stella）、`format`（`wav` 默认 / `pcm`）、
 *   `filter_markdown`（默认 true）。
 * - 响应：音频流（`audio/wav`；pcm 为 24 kHz 16-bit 单声道裸流）。单次 ≤30 分钟音频。
 * - 错误：400（无可读文本/内容审核）、429（并发）、503（忙）、504（合成超时）。
 * - 计费：每 1 万字符 $0.45（限时 5 折 $0.225）；中文按 2 计费字符，其他按 1。
 */

export const DEEPSEEK_TTS_ENDPOINT = '/v1/tools/tts';
/** 官方单请求上限（计费字符）。 */
export const DS_TTS_MAX_CHARS = 10_000;
/** 官方 body 上限 64 KiB。 */
export const DS_TTS_MAX_BODY_BYTES = 64 * 1024;
export const DS_TTS_VOICES = ['stella', 'tide'] as const;
export const DS_TTS_FORMATS = ['wav', 'pcm'] as const;

export type DsTtsVoice = (typeof DS_TTS_VOICES)[number];
export type DsTtsFormat = (typeof DS_TTS_FORMATS)[number];

export interface DsTtsOptions {
  client: Pick<DeepseekToolsClient, 'requestBinary'>;
  /** 显式同意（首次上传文本前）。 */
  consent: boolean;
  consentOptions?: ConsentOptions;
  /** 单请求最大字符数（≤官方 10000）；超长按标点切分。 */
  maxCharsPerRequest?: number;
  voice?: string;
  format?: string;
  /** 字符预算账本；成功计费、失败退回。 */
  budget?: ToolBudgetOptions;
  signal?: AbortSignal;
  logger?: { debug(event: string, fields?: Record<string, unknown>): void };
}

export interface DsTtsResult {
  /** 合成音频绝对路径。 */
  audioPath: string;
  /** 相对工作区根的 POSIX 路径（用于 manifest 引用）。 */
  relativePath: string;
  bytes: number;
  chars: number;
  segments: number;
  voice: DsTtsVoice;
  format: DsTtsFormat;
  sha256: string;
}

/** 中文（含全角/CJK 区）按 2 计费字符，其他按 1（官方计费口径）。 */
export function billedChars(text: string): number {
  let total = 0;
  for (const char of text) {
    total += /[\u3400-\u9fff\uf900-\ufaff\u3000-\u303f\uff00-\uffef]/.test(char) ? 2 : 1;
  }
  return total;
}

/** 在标点处切分文本，使每段计费字符 ≤ max；返回段列表（不丢字）。 */
export function splitForTts(text: string, maxChars: number): string[] {
  if (maxChars < 1) {
    throw dsToolsError(DS_TOOLS_FAILED, 'TTS 单段字符上限必须为正整数', {
      details: { field: 'max_chars_per_request' },
    });
  }
  const trimmed = text.trim();
  if (trimmed === '') {
    throw dsToolsError(DS_TOOLS_FAILED, 'TTS 文本不能为空', { details: { field: 'text' } });
  }
  // 先按句末标点分段，再对超长句按逗号/顿号等次级标点切分，最后硬切。
  const sentences = trimmed.split(/(?<=[。！？!?；;…\n])/).filter((part) => part.trim() !== '');
  const pieces: string[] = [];
  for (const sentence of sentences) {
    if (billedChars(sentence) <= maxChars) {
      pieces.push(sentence);
      continue;
    }
    const clauses = sentence.split(/(?<=[，,、：:])/).filter((part) => part.trim() !== '');
    for (const clause of clauses) {
      if (billedChars(clause) <= maxChars) {
        pieces.push(clause);
        continue;
      }
      // 硬切：按字符累积，避免超限。
      let current = '';
      for (const char of clause) {
        if (billedChars(current + char) > maxChars) {
          pieces.push(current);
          current = char;
        } else {
          current += char;
        }
      }
      if (current !== '') {
        pieces.push(current);
      }
    }
  }
  return pieces.filter((part) => part.trim() !== '');
}

function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/** 校验输出目录必须位于工作区根内（拒绝绝对路径/越界）。 */
function assertInsideRoot(root: string, outputDir: string): string {
  const rootAbs = resolve(root);
  const dirAbs = resolve(outputDir);
  if (dirAbs !== rootAbs && !dirAbs.startsWith(`${rootAbs}${sep}`)) {
    throw dsToolsError(DS_TOOLS_FAILED, 'TTS 输出目录必须位于工作区根内', {
      remediation: '输出到 sheets/<id>/prep/tts/<run>/ 等工作区相对路径',
      details: { field: 'output_dir' },
    });
  }
  return dirAbs;
}

function toRelative(root: string, absolute: string): string {
  return resolve(absolute)
    .slice(resolve(root).length + 1)
    .split(sep)
    .join('/');
}

function normalizeVoice(voice: string | undefined): DsTtsVoice {
  if (voice === undefined || voice === '' || voice === 'default') {
    return 'stella';
  }
  if (voice === 'stella' || voice === 'tide') {
    return voice;
  }
  // 配置化：未知 voice 视为配置错误，不静默改用其他声音。
  throw dsToolsError(DS_TOOLS_FAILED, `未知 TTS voice: ${voice}`, {
    remediation: 'tts.voice 使用 stella 或 tide（官方值）',
    details: { field: 'voice', voice },
  });
}

function normalizeFormat(format: string | undefined): DsTtsFormat {
  if (format === undefined || format === '' || format === 'default') {
    return 'wav';
  }
  if (format === 'wav' || format === 'pcm') {
    return format;
  }
  // 配置里历史默认 mp3；官方不支持 mp3，明确拒绝并提示改用 wav/pcm。
  throw dsToolsError(DS_TOOLS_FAILED, `未知 TTS format: ${format}`, {
    remediation: 'tts.format 使用 wav 或 pcm（官方值；不支持 mp3）',
    details: { field: 'format', format },
  });
}

/**
 * 文本 → 音频：超长按标点切分，逐段合成后拼接；字符预算成功计费、失败退回；
 * 输出到 outputDir 并返回相对工作区根的路径。
 */
export async function synthesizeSpeech(
  options: DsTtsOptions & {
    root: string;
    /** 输出目录（绝对路径，须在工作区根内）。 */
    outputDir: string;
    text: string;
    /** 音频文件名（不含扩展名）。 */
    basename?: string;
  },
): Promise<DsTtsResult> {
  if (options.consent !== true) {
    throw dsToolsError(DS_TOOLS_DISABLED, 'DeepSeek TTS 上传前必须显式同意', {
      remediation: '确认上传文本后使用 --consent 重试',
      details: { reason: 'consent_missing' },
    });
  }
  await assertConsent(options.consentOptions ?? {}, 'tts_text');
  const maxChars = Math.min(options.maxCharsPerRequest ?? 2000, DS_TTS_MAX_CHARS);
  const voice = normalizeVoice(options.voice);
  const format = normalizeFormat(options.format);
  const segments = splitForTts(options.text, maxChars);
  const totalChars = billedChars(options.text);
  const outputDir = assertInsideRoot(options.root, options.outputDir);
  await mkdir(outputDir, { recursive: true });

  let reservation: ToolBudgetReservation | undefined;
  let committed = false;
  try {
    if (options.budget !== undefined) {
      reservation = await reserveToolBudget(options.budget, 'tts_chars', totalChars, 'deepseek-tts');
    }
    const audioParts: Uint8Array[] = [];
    for (const [index, segment] of segments.entries()) {
      const body = JSON.stringify({
        text: segment,
        voice_id: voice,
        format,
        filter_markdown: true,
      });
      if (Buffer.byteLength(body, 'utf8') > DS_TTS_MAX_BODY_BYTES) {
        throw dsToolsError(DS_TOOLS_FAILED, `TTS 第 ${String(index + 1)} 段请求体超过 64 KiB`, {
          remediation: '缩短单段文本或降低 max_chars_per_request',
          details: { segment: index + 1, bytes: Buffer.byteLength(body, 'utf8') },
        });
      }
      const response = await options.client.requestBinary({
        path: DEEPSEEK_TTS_ENDPOINT,
        body,
        headers: { 'content-type': 'application/json' },
        ...(options.signal === undefined ? {} : { signal: options.signal }),
      });
      audioParts.push(response.bytes);
      options.logger?.debug('deepseek.tts', {
        segment: index + 1,
        chars: billedChars(segment),
        bytes: response.bytes.byteLength,
      });
    }
    const audio = Buffer.concat(audioParts.map((part) => Buffer.from(part)));
    const name = options.basename ?? 'voiceover';
    const extension = format === 'pcm' ? 'pcm' : 'wav';
    const audioPath = join(outputDir, `${name}.${extension}`);
    await atomicWriteFile(audioPath, new Uint8Array(audio));
    if (options.budget !== undefined && reservation !== undefined) {
      await commitToolBudget(options.budget, reservation, { amount: totalChars });
      committed = true;
    }
    return {
      audioPath,
      relativePath: toRelative(options.root, audioPath),
      bytes: audio.byteLength,
      chars: totalChars,
      segments: segments.length,
      voice,
      format,
      sha256: sha256(audio),
    };
  } finally {
    if (!committed && options.budget !== undefined && reservation !== undefined) {
      await rollbackToolBudget(options.budget, reservation).catch(() => undefined);
    }
  }
}

/** 便捷路径：输出到 sheets/{sheetId}/prep/tts/{run}/（经工作区路径守卫）。 */
export function ttsOutputDir(root: string, accountId: string, sheetId: string, run: string): string {
  if (!/^[a-z0-9_-]{1,64}$/i.test(run)) {
    throw dsToolsError(DS_TOOLS_FAILED, 'TTS run 标识非法', {
      remediation: '使用字母/数字/下划线/连字符',
      details: { field: 'run' },
    });
  }
  return resolveWorkspacePath(
    root,
    `workspaces/${accountId}/sheets/${sheetId}/prep/tts/${run}`,
    'tts_output',
  );
}
