import { randomBytes } from 'node:crypto';
import { mkdir, readFile, stat } from 'node:fs/promises';
import { basename, dirname, extname, resolve, sep } from 'node:path';
import { atomicWriteJson, resolveWorkspacePath } from '@mediadesk/core';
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
 * DeepSeek OCR（Issue #75）。
 *
 * 官方字段（api-docs.deepseek.com/api/ocr/，核验于 2026-12-07）：
 * - `POST /v1/tools/ocr`，`multipart/form-data`：`file`（二进制，带文件名）、
 *   `purpose`（`text_recognition` | `rich_layout_recognition`）。其他字段 → 400。
 * - 支持 PDF / Word(DOC/DOCX) / PowerPoint(PPT/PPTX) / 图片(PNG/JPEG/WebP/GIF/BMP/TIFF)。
 * - 上限：文件 ≤100 MiB；≤1,000 页；上传 ≤120 s；总时长 ≤180 s。
 * - 响应 JSON：`{id, object:"ocr.result", created, purpose, page_count, pages:[{index,text,finish_reason}], usage}`。
 * - 错误：400/402/408/413/429/500/503/504；识别已开始时状态为 200，失败时 body 含 `error`。
 * - 计费：每 1,000 页 $0.225；按成功识别的 `page_count` 计费，失败/超时不计费。
 */

export const DEEPSEEK_OCR_ENDPOINT = '/v1/tools/ocr';
/** 官方文件大小上限 100 MiB。 */
export const DS_OCR_MAX_BYTES = 100 * 1024 * 1024;
/** 官方页数上限。 */
export const DS_OCR_MAX_PAGES = 1_000;
export const DS_OCR_PURPOSES = ['text_recognition', 'rich_layout_recognition'] as const;
export type DsOcrPurpose = (typeof DS_OCR_PURPOSES)[number];

const OCR_CONTENT_TYPES: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.ppt': 'application/vnd.ms-powerpoint',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp',
  '.tif': 'image/tiff',
  '.tiff': 'image/tiff',
};

export interface OcrPage {
  index: number;
  text: string;
  finish_reason: 'stop' | 'length';
}

export interface OcrResponse {
  id: string;
  object: 'ocr.result';
  created: number;
  purpose: DsOcrPurpose;
  page_count: number;
  pages: OcrPage[];
  usage: { input_tokens: number; output_tokens: number; total_tokens: number };
}

export interface DsOcrOptions {
  client: Pick<DeepseekToolsClient, 'request'>;
  consent: boolean;
  consentOptions?: ConsentOptions;
  purpose?: DsOcrPurpose;
  /** 页预算账本；按成功识别的 page_count 计费。 */
  budget?: ToolBudgetOptions;
  signal?: AbortSignal;
  logger?: { debug(event: string, fields?: Record<string, unknown>): void };
}

export interface DsOcrResult {
  /** 输出 JSON 绝对路径。 */
  outputPath: string;
  /** 相对工作区根的 POSIX 路径。 */
  relativePath: string;
  id: string;
  pageCount: number;
  pages: OcrPage[];
  purpose: DsOcrPurpose;
}

/** 按扩展名推断 MIME；未知类型拒绝（官方按实际内容识别，但本地先做白名单）。 */
export function contentTypeFor(filePath: string): string {
  const ext = extname(filePath).toLowerCase();
  const type = OCR_CONTENT_TYPES[ext];
  if (type === undefined) {
    throw dsToolsError(DS_TOOLS_FAILED, `不支持的 OCR 文件类型: ${ext || '（无扩展名）'}`, {
      remediation: '使用 PDF/Word/PPT/PNG/JPEG/WebP/GIF/BMP/TIFF',
      details: { field: 'file' },
    });
  }
  return type;
}

/** 构造 multipart/form-data（字段 file + purpose）。 */
export function buildOcrMultipart(
  filename: string,
  contentType: string,
  bytes: Uint8Array,
  purpose: DsOcrPurpose,
  boundary: string,
): { body: Uint8Array; boundary: string } {
  const head = Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="purpose"\r\n\r\n${purpose}\r\n` +
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: ${contentType}\r\n\r\n`,
    'utf8',
  );
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`, 'utf8');
  return { body: new Uint8Array(Buffer.concat([head, Buffer.from(bytes), tail])), boundary };
}

function isOcrResponse(value: unknown): value is OcrResponse {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const record = value as Record<string, unknown>;
  return (
    typeof record['id'] === 'string' &&
    record['object'] === 'ocr.result' &&
    typeof record['page_count'] === 'number' &&
    Array.isArray(record['pages'])
  );
}

/** 输出文件必须位于工作区根内（拒绝绝对越界）。 */
function assertInsideRoot(root: string, outputPath: string): void {
  const rootAbs = resolve(root);
  const outAbs = resolve(outputPath);
  if (outAbs !== rootAbs && !outAbs.startsWith(`${rootAbs}${sep}`)) {
    throw dsToolsError(DS_TOOLS_FAILED, 'OCR 输出必须位于工作区根内', {
      remediation: '输出到 public_pool/materials/ocr/ 等工作区相对路径',
      details: { field: 'output' },
    });
  }
}

/** 本地 PDF 页数（用于预算/上限预检）。无第三方依赖：解析 /Type /Page 计数。 */
export function estimatePdfPages(bytes: Uint8Array): number | null {
  const text = Buffer.from(bytes).toString('latin1');
  const matches = text.match(/\/Type\s*\/Page[^s]/g);
  if (matches === null) {
    return null;
  }
  return matches.length;
}

export async function recognizeDocument(
  options: DsOcrOptions & {
    root: string;
    /** 输入文件绝对路径。 */
    filePath: string;
    /** 输出 JSON 绝对路径（须在工作区根内）。 */
    outputPath: string;
  },
): Promise<DsOcrResult> {
  if (options.consent !== true) {
    throw dsToolsError(DS_TOOLS_DISABLED, 'DeepSeek OCR 上传前必须显式同意', {
      remediation: '确认上传图片/文档后使用 --consent 重试',
      details: { reason: 'consent_missing' },
    });
  }
  await assertConsent(options.consentOptions ?? {}, 'ocr_image');
  const purpose = options.purpose ?? 'text_recognition';
  if (!DS_OCR_PURPOSES.includes(purpose)) {
    throw dsToolsError(DS_TOOLS_FAILED, 'OCR purpose 非法', {
      details: { field: 'purpose', purpose },
    });
  }
  const filePath = resolve(options.filePath);
  const metadata = await stat(filePath).catch(() => undefined);
  if (metadata?.isFile() !== true) {
    throw dsToolsError(DS_TOOLS_FAILED, 'OCR 输入文件不存在', {
      remediation: '提供本地图片或 PDF/Word/PPT 文件',
      details: { field: 'file' },
    });
  }
  if (metadata.size > DS_OCR_MAX_BYTES) {
    throw dsToolsError(DS_TOOLS_FAILED, 'OCR 文件超过 100 MiB', {
      remediation: '压缩或拆分文件后重试',
      details: { field: 'file', bytes: metadata.size, max: DS_OCR_MAX_BYTES },
    });
  }
  const contentType = contentTypeFor(filePath);
  const bytes = new Uint8Array(await readFile(filePath));
  let estimatedPages = 1;
  if (contentType === 'application/pdf') {
    const pages = estimatePdfPages(bytes);
    if (pages !== null && pages > DS_OCR_MAX_PAGES) {
      throw dsToolsError(DS_TOOLS_FAILED, 'OCR 文档超过 1000 页', {
        remediation: '拆分文档后重试',
        details: { field: 'file', pages, max: DS_OCR_MAX_PAGES },
      });
    }
    if (pages !== null && pages > 0) {
      estimatedPages = pages;
    }
  }
  // 输出必须在工作区根内（拒绝越界写入）。
  assertInsideRoot(options.root, options.outputPath);
  const boundary = `----mediadesk-ocr-${randomBytes(12).toString('hex')}`;
  const multipart = buildOcrMultipart(basename(filePath), contentType, bytes, purpose, boundary);

  let reservation: ToolBudgetReservation | undefined;
  let committed = false;
  try {
    // 按本地可估页数（PDF 解析；其他 1 页）预留，超预算在请求前拒绝。
    if (options.budget !== undefined) {
      reservation = await reserveToolBudget(options.budget, 'ocr_pages', estimatedPages, 'deepseek-ocr');
    }
    const response = await options.client.request<unknown>({
      path: DEEPSEEK_OCR_ENDPOINT,
      body: multipart.body,
      headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
      ...(options.signal === undefined ? {} : { signal: options.signal }),
    });
    const data = response.data as unknown;
    // 识别已开始后状态 200，但失败时 body 含 error 对象。
    if (typeof data === 'object' && data !== null && 'error' in data) {
      const error = (data as { error?: { message?: unknown; code?: unknown } }).error;
      throw dsToolsError(DS_TOOLS_FAILED, 'OCR 识别失败', {
        remediation: '检查文件是否加密/损坏，或拆分后重试',
        details: {
          code: typeof error?.code === 'string' ? error.code : undefined,
          message: typeof error?.message === 'string' ? error.message : undefined,
        },
      });
    }
    if (!isOcrResponse(data)) {
      throw dsToolsError(DS_TOOLS_FAILED, 'OCR 响应结构非法', {
        details: { field: 'response' },
      });
    }
    const pageCount = data.page_count;
    if (pageCount > DS_OCR_MAX_PAGES) {
      throw dsToolsError(DS_TOOLS_FAILED, 'OCR 文档超过 1000 页', {
        details: { field: 'page_count', pages: pageCount },
      });
    }
    if (options.budget !== undefined && reservation !== undefined) {
      // 按实际成功页数结算：补差（预检 1 页之外的真实页数）。
      await commitToolBudget(options.budget, reservation, { amount: pageCount });
      committed = true;
    }
    const relativePath = resolve(options.outputPath)
      .slice(resolve(options.root).length + 1)
      .split(sep)
      .join('/');
    await mkdir(dirname(options.outputPath), { recursive: true });
    await atomicWriteJson(options.outputPath, {
      schema_version: 1,
      id: data.id,
      purpose: data.purpose,
      page_count: data.page_count,
      pages: data.pages.map((page) => ({
        index: page.index,
        text: page.text,
        finish_reason: page.finish_reason,
      })),
      usage: data.usage,
      observed_at: new Date().toISOString(),
      source_file: basename(filePath),
    });
    options.logger?.debug('deepseek.ocr', { pages: pageCount, bytes: metadata.size });
    return {
      outputPath: options.outputPath,
      relativePath,
      id: data.id,
      pageCount,
      pages: data.pages,
      purpose,
    };
  } finally {
    if (!committed && options.budget !== undefined && reservation !== undefined) {
      await rollbackToolBudget(options.budget, reservation).catch(() => undefined);
    }
  }
}

/** OCR 输出路径：public_pool/materials/ocr/{id}.json（经工作区路径守卫）。 */
export function ocrOutputPath(root: string, id: string): string {
  if (!/^[a-z0-9_-]{1,64}$/i.test(id)) {
    throw dsToolsError(DS_TOOLS_FAILED, 'OCR 输出 id 非法', {
      remediation: '使用字母/数字/下划线/连字符',
      details: { field: 'id' },
    });
  }
  return resolveWorkspacePath(root, `public_pool/materials/ocr/${id}.json`, 'ocr_output');
}
