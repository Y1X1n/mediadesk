import { createHash } from 'node:crypto';
import { mkdir, readFile } from 'node:fs/promises';
import { basename } from 'node:path';
import { MdeskError, isMdeskError } from '../errors.js';
import { atomicWriteFile, atomicWriteJson } from '../fs/atomic-write.js';
import { acquireAccountLock } from '../fs/lock.js';
import { resolveAccountPath } from '../fs/path-guard.js';
import { assertAccountId } from '../ids.js';
import { parseCorpusMeta, type CorpusMeta } from '../schema/corpus.js';
import { getAccount } from './account.js';

export type CorpusSource = CorpusMeta['source'];

export interface CorpusAddOptions {
  root: string;
  accountId: string;
  file?: string | undefined;
  text?: string | undefined;
  title?: string | undefined;
  source?: CorpusSource | undefined;
  tags?: string[] | undefined;
  now?: (() => Date) | undefined;
  hooks?: CorpusAddHooks | undefined;
}

export interface CorpusAddHooks {
  /** 故障注入：txt 原子写成功后、meta 原子写之前执行（测试用）。 */
  beforeMetaWrite?: () => Promise<void> | void;
}

export interface CorpusAddResult {
  corpusId: string;
  duplicate: boolean;
  title: string;
  charCount: number;
  textFile: string;
  warnings: string[];
}

export const MAX_CORPUS_BYTES = 5 * 1024 * 1024;

function inputError(message: string, cause?: unknown): MdeskError {
  return new MdeskError('MD_CORPUS_INPUT', message, {
    cause,
    remediation: '检查输入文件/文本后重试',
  });
}

function encodingError(message: string): MdeskError {
  return new MdeskError('MD_CORPUS_ENCODING', message, {
    remediation: '改用 UTF-8 编码且不含 NUL 的文本',
  });
}

interface CorpusInput {
  text: string;
  originalFilename?: string;
}

async function readCorpusFile(file: string): Promise<CorpusInput> {
  let buffer: Buffer;
  try {
    buffer = await readFile(file);
  } catch (error) {
    throw inputError(`无法读取语料文件：${basename(file)}`, error);
  }
  if (buffer.byteLength > MAX_CORPUS_BYTES) {
    throw new MdeskError('MD_CORPUS_TOO_LARGE', '语料文件超过 5MB', {
      remediation: '裁剪文件后重试',
      details: { size: buffer.byteLength, limit: MAX_CORPUS_BYTES },
    });
  }
  return {
    text: decodeCorpus(buffer),
    originalFilename: basename(file).slice(0, 120),
  };
}

function decodeCorpus(buffer: Uint8Array): string {
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch {
    throw encodingError('语料文件不是合法 UTF-8');
  }
  return normalizeCorpus(text);
}

function normalizeCorpus(text: string): string {
  let normalized = text.startsWith('\uFEFF') ? text.slice(1) : text;
  normalized = normalized.replace(/\r\n?/g, '\n');
  if (normalized.includes('\u0000')) {
    throw encodingError('语料文本含 NUL');
  }
  return normalized;
}

async function readInput(options: CorpusAddOptions): Promise<CorpusInput> {
  if ((options.file === undefined) === (options.text === undefined)) {
    throw new MdeskError('MD_CORPUS_INPUT', '--file 与 --text 必须二选一', {
      exitCode: 2,
      remediation: '只提供 --file 或 --text 其中一个',
    });
  }
  if (options.file !== undefined) {
    return readCorpusFile(options.file);
  }
  const text = normalizeCorpus(options.text as string);
  const byteLength = Buffer.byteLength(text, 'utf8');
  if (byteLength > MAX_CORPUS_BYTES) {
    throw new MdeskError('MD_CORPUS_TOO_LARGE', '语料文本超过 5MB', {
      remediation: '裁剪文本后重试',
      details: { size: byteLength, limit: MAX_CORPUS_BYTES },
    });
  }
  return { text };
}

function truncate(value: string, length: number): string {
  return value.length <= length ? value : value.slice(0, length);
}

function resolveTitle(input: CorpusInput, title: string | undefined): string {
  const explicit = title?.trim();
  if (explicit !== undefined && explicit.length > 0) {
    return truncate(explicit, 80);
  }
  const firstLine = input.text.split('\n').find((line) => line.trim().length > 0);
  if (firstLine !== undefined) {
    return truncate(firstLine.trim(), 80);
  }
  if (input.originalFilename !== undefined) {
    return truncate(input.originalFilename, 80);
  }
  return '未命名语料';
}

function normalizeTags(tags: string[] | undefined): string[] {
  if (tags === undefined) {
    return [];
  }
  const unique: string[] = [];
  for (const tag of tags) {
    const value = tag.trim();
    if (value.length > 0 && !unique.includes(value)) {
      unique.push(value);
    }
  }
  return unique.slice(0, 20);
}

function resolveCorpusId(text: string): { sha256: string; corpusId: string } {
  const sha256 = createHash('sha256').update(text, 'utf8').digest('hex');
  return { sha256, corpusId: `c_${sha256.slice(0, 8)}` };
}

async function readExistingMeta(path: string): Promise<CorpusMeta | undefined> {
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || code === 'ENOTDIR') {
      return undefined;
    }
    throw new MdeskError('MD_IO_ATOMIC', '无法读取既有语料元数据', {
      cause: error,
      remediation: '检查文件权限后重试',
    });
  }
  try {
    return parseCorpusMeta(JSON.parse(text) as unknown);
  } catch (error) {
    throw inputError('既有语料 meta 非法', error);
  }
}

/**
 * 语料入库：账号级锁内 SHA-256 去重，先原子写 txt、后原子写 meta 作为提交标记。
 */
export async function addCorpus(options: CorpusAddOptions): Promise<CorpusAddResult> {
  assertAccountId(options.accountId);
  const account = await getAccount(options.root, options.accountId);
  if (!account.valid) {
    throw new MdeskError('MD_ACC_NOT_FOUND', `账号 ${options.accountId} 不存在或 handbook 非法`, {
      remediation: '先运行 mdesk account init',
      details: { errors: account.errors },
    });
  }

  const input = await readInput(options);
  if (input.text.length === 0) {
    throw inputError('语料内容为空');
  }
  const title = resolveTitle(input, options.title);
  const tags = normalizeTags(options.tags);
  const { sha256, corpusId } = resolveCorpusId(input.text);
  const source = options.source ?? 'manual';
  const charCount = Array.from(input.text).length;
  const now = options.now ?? (() => new Date());
  const textFile = `${corpusId}.txt`;
  const meta = parseCorpusMeta({
    schema_version: 1,
    corpus_id: corpusId,
    account_id: options.accountId,
    added_at: now().toISOString(),
    source,
    title,
    tags,
    sha256,
    char_count: charCount,
    ...(input.originalFilename === undefined
      ? {}
      : { original_filename: input.originalFilename }),
    text_file: textFile,
  });

  const corpusDir = resolveAccountPath(options.root, options.accountId, 'corpus', 'corpus');
  const txtPath = resolveAccountPath(
    options.root,
    options.accountId,
    `corpus/${corpusId}.txt`,
    'corpus_text',
  );
  const metaPath = resolveAccountPath(
    options.root,
    options.accountId,
    `corpus/${corpusId}.meta.json`,
    'corpus_meta',
  );

  const lock = await acquireAccountLock({
    root: options.root,
    accountId: options.accountId,
    command: 'corpus add',
  });
  try {
    await mkdir(corpusDir, { recursive: true });
    const existing = await readExistingMeta(metaPath);
    if (existing !== undefined) {
      if (existing.sha256 !== sha256) {
        throw inputError('语料哈希前缀冲突');
      }
      return {
        corpusId: existing.corpus_id,
        duplicate: true,
        title: existing.title,
        charCount: existing.char_count,
        textFile: existing.text_file,
        warnings: ['duplicate'],
      };
    }

    await atomicWriteFile(txtPath, input.text);
    await options.hooks?.beforeMetaWrite?.();
    await atomicWriteJson(metaPath, meta);
    return {
      corpusId,
      duplicate: false,
      title,
      charCount,
      textFile,
      warnings: [],
    };
  } catch (error) {
    if (isMdeskError(error)) {
      throw error;
    }
    throw new MdeskError('MD_IO_ATOMIC', '语料写入失败', {
      cause: error,
      remediation: '检查 corpus 目录权限后重试',
    });
  } finally {
    await lock.release().catch(() => undefined);
  }
}