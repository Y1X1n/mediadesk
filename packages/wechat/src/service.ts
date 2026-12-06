import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import {
  WECHAT_AUTHOR_MAX,
  WECHAT_CONTENT_MAX_BYTES,
  WECHAT_CONTENT_MAX_CHARS,
  WECHAT_DIGEST_MAX,
  WECHAT_TITLE_MAX,
  atomicWriteFile,
  atomicWriteJson,
  parseWechatArticle,
  resolveAccountPath,
  resolveSheetPath,
  type WechatArticle,
  type WechatTheme,
  type WechatTitleCandidate,
} from '@mediadesk/core';
import { wechatError, WECHAT_INVALID, WECHAT_LIMIT } from './errors.js';
import { buildWechatCover, type WechatCoverPlan } from './cover.js';
import {
  buildWechatTitles,
  renderWechatHtml,
  THEME_TOKENS,
} from './html.js';
import {
  externalImageWarnings,
  parseMarkdown,
  toWechatImages,
  type InlineImage,
  type ParsedMarkdown,
} from './markdown.js';

export const WECHAT_ARTICLE_FILE = 'wechat_article.json';
export const WECHAT_EXPORT_DIR = 'wechat_export';

export interface WechatImageInput {
  path: string;
  bytes?: number;
  alt?: string;
}

export interface ImportWechatInput {
  source: string;
  images?: readonly WechatImageInput[];
}

export interface ImportWechatResult {
  parsed: ParsedMarkdown;
  warnings: string[];
  stats: { blocks: number; images: number; chars: number };
}

/** 导入 md/txt：解析结构、校验图片（jpg/png ≤1MB）、外链图片仅标记不抓取。 */
export function importWechatMarkdown(input: ImportWechatInput): ImportWechatResult {
  if (typeof input.source !== 'string' || input.source.trim().length === 0) {
    throw wechatError(WECHAT_INVALID, '导入内容为空', {
      remediation: '提供 .md 或 .txt 正文',
      details: { field: 'source' },
    });
  }
  const parsed = parseMarkdown(input.source, input.images ?? []);
  const chars = Array.from(input.source).length;
  return {
    parsed,
    warnings: externalImageWarnings(parsed),
    stats: { blocks: parsed.blocks.length, images: parsed.images.length, chars },
  };
}

/** 人味改写引擎：只做确定性离线改写（去 AI 味由 #18 注入引擎负责）。 */
export interface WechatHumanizeInput {
  text: string;
  signal?: AbortSignal;
}

export interface WechatHumanizeEngine {
  humanize(input: WechatHumanizeInput): Promise<string>;
  deaiQa(input: {
    accountId: string;
    sheetId: string;
    text: string;
    blacklistHits: string[];
    catchphrases: string[];
    systemPrompt: string;
    signal?: AbortSignal;
  }): Promise<string>;
}

export interface HumanizeOptions {
  engine: WechatHumanizeEngine;
  accountId: string;
  sheetId: string;
  signal?: AbortSignal;
}

/**
 * 人味改写：引擎改写后复检数字（复用 #18 sameNumbers 语义），
 * 数字变化即拒绝，避免 AI 改写篡改事实。
 */
export async function humanizeMarkdown(
  source: string,
  options: HumanizeOptions,
): Promise<string> {
  const text = source.trim();
  if (text.length === 0) {
    throw wechatError(WECHAT_INVALID, '待改写内容为空', { details: { field: 'source' } });
  }
  const rewritten = (await options.engine.humanize({
    text,
    ...(options.signal === undefined ? {} : { signal: options.signal }),
  })).trim();
  if (rewritten.length === 0) {
    throw wechatError(WECHAT_INVALID, '改写结果为空', {
      remediation: '检查人味改写引擎',
    });
  }
  // 去 AI 味 QA 复用 #18 接口；引擎可返回原文（离线）。
  const qa = (
    await options.engine.deaiQa({
      accountId: options.accountId,
      sheetId: options.sheetId,
      text: rewritten,
      blacklistHits: [],
      catchphrases: [],
      systemPrompt: '去 AI 味：保留事实与数字，改得更口语、更短句。',
      ...(options.signal === undefined ? {} : { signal: options.signal }),
    })
  ).trim();
  const { numbersGrounded } = await import('@mediadesk/core');
  if (!numbersGrounded(text, qa)) {
    throw wechatError('MD_WECHAT_ENGINE_FAILED', '改写后数字与原文不一致', {
      remediation: '保持原文数字/单位；不得编造或改动事实',
      details: { field: 'text' },
    });
  }
  return qa;
}

export interface BuildWechatArticleOptions {
  root: string;
  accountId?: string;
  sheetId?: string;
  title: string;
  author: string;
  digest: string;
  theme: WechatTheme;
  parsed: ParsedMarkdown;
  now?: () => Date;
}

export interface BuildWechatArticleResult {
  article: WechatArticle;
  articlePath: string;
  cover: WechatCoverPlan;
  warnings: string[];
}

function assertLimits(article: { title: string; author: string; digest: string; html: string }): void {
  const issues: string[] = [];
  if (Array.from(article.title).length > WECHAT_TITLE_MAX) issues.push('title>32');
  if (Array.from(article.author).length > WECHAT_AUTHOR_MAX) issues.push('author>16');
  if (Array.from(article.digest).length > WECHAT_DIGEST_MAX) issues.push('digest>120');
  if (Array.from(article.html).length > WECHAT_CONTENT_MAX_CHARS) issues.push('content>20000');
  if (Buffer.byteLength(article.html, 'utf8') > WECHAT_CONTENT_MAX_BYTES) issues.push('content>1MB');
  if (issues.length > 0) {
    throw wechatError(WECHAT_LIMIT, '公众号字段超限', {
      remediation: '缩短标题/作者/摘要或正文后重试',
      details: { issues },
    });
  }
}

/** 6 组标题：优先用文章标题/首段关键词；不足 6 组时补模板。 */
export function buildTitlesFor(
  title: string,
  parsed: ParsedMarkdown,
): WechatTitleCandidate[] {
  const firstParagraph = parsed.blocks.find((block) => block.type === 'paragraph');
  const result =
    firstParagraph !== undefined && firstParagraph.type === 'paragraph'
      ? firstParagraph.text.slice(0, 40)
      : title;
  const candidates = buildWechatTitles(title, result);
  const unique: WechatTitleCandidate[] = [];
  const seen = new Set<string>();
  for (const candidate of candidates) {
    if (seen.has(candidate.title)) {
      continue;
    }
    seen.add(candidate.title);
    unique.push(candidate);
    if (unique.length === 6) {
      break;
    }
  }
  return unique;
}

/** 生成 wechat_article（HTML/图片清单/6 标题/2.35:1 封面），写盘但不调用微信 API。 */
export async function buildWechatArticle(
  options: BuildWechatArticleOptions,
): Promise<BuildWechatArticleResult> {
  const now = options.now ?? (() => new Date());
  const html = renderWechatHtml(options.parsed, options.theme);
  const title = options.title.trim();
  const author = options.author.trim();
  const digest = options.digest.trim();
  if (title.length === 0 || author.length === 0 || digest.length === 0) {
    throw wechatError(WECHAT_INVALID, '标题/作者/摘要不能为空', {
      details: { fields: ['title', 'author', 'digest'] },
    });
  }
  assertLimits({ title, author, digest, html });
  const titles = buildTitlesFor(title, options.parsed);
  if (titles.length !== 6) {
    throw wechatError(WECHAT_INVALID, '标题候选必须为 6 组', {
      details: { count: titles.length },
    });
  }
  const cover = buildWechatCover({ title, author, theme: options.theme });
  const articleId = `wa_${createHash('sha256').update(`${title}\n${html}`).digest('hex').slice(0, 8)}`;
  const stamp = now().toISOString();
  const article = parseWechatArticle({
    schema_version: 1,
    article_id: articleId,
    ...(options.accountId === undefined ? {} : { account_id: options.accountId }),
    ...(options.sheetId === undefined ? {} : { sheet_id: options.sheetId }),
    title,
    author,
    digest,
    html,
    theme: options.theme,
    title_candidates: titles,
    images: toWechatImages(options.parsed),
    status: 'draft',
    created_at: stamp,
    updated_at: stamp,
  });
  const articlePath = articleFilePath(options.root, options.accountId, options.sheetId);
  await mkdir(dirname(articlePath), { recursive: true });
  await atomicWriteJson(articlePath, article);
  return { article, articlePath, cover, warnings: externalImageWarnings(options.parsed) };
}

export function articleFilePath(
  root: string,
  accountId: string | undefined,
  sheetId: string | undefined,
): string {
  if (accountId !== undefined && sheetId !== undefined) {
    return resolveSheetPath(root, accountId, sheetId, WECHAT_ARTICLE_FILE, 'wechat_article');
  }
  if (accountId !== undefined) {
    return resolveAccountPath(root, accountId, `wechat/${WECHAT_ARTICLE_FILE}`, 'wechat_article');
  }
  throw wechatError(WECHAT_INVALID, '导出需要 account_id（可选 sheet_id）', {
    details: { field: 'account_id' },
  });
}

export interface ReadWechatArticleResult {
  article: WechatArticle;
}

export async function readWechatArticle(
  root: string,
  accountId: string,
  sheetId?: string,
): Promise<WechatArticle> {
  const path = articleFilePath(root, accountId, sheetId);
  const raw = await readFile(path, 'utf8').catch((error: unknown) => {
    throw wechatError('MD_WECHAT_ARTICLE_INVALID', 'wechat_article 不存在或不可读', {
      cause: error,
      remediation: '先生成公众号文章',
      details: { field: 'wechat_article' },
    });
  });
  try {
    return parseWechatArticle(JSON.parse(raw) as unknown);
  } catch (error) {
    throw wechatError('MD_WECHAT_ARTICLE_INVALID', 'wechat_article 非法', {
      cause: error,
      details: { field: 'wechat_article' },
    });
  }
}

/* ---------------- 导出（HTML + 图片清单 + 封面 + 简单 ZIP） ---------------- */

interface ZipEntry {
  name: string;
  data: Buffer;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(data: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of data) {
    crc = (CRC_TABLE[(crc ^ byte) & 0xff] as number) ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** 最小 STORE 模式 ZIP（无压缩），确定性时间戳；不依赖外部库。 */
export function buildZip(entries: readonly ZipEntry[], mtime = new Date('2026-01-01T00:00:00Z')): Buffer {
  const dosTime =
    ((mtime.getUTCHours() << 11) | (mtime.getUTCMinutes() << 5) | Math.floor(mtime.getUTCSeconds() / 2)) &
    0xffff;
  const dosDate =
    (((mtime.getUTCFullYear() - 1980) << 9) | ((mtime.getUTCMonth() + 1) << 5) | mtime.getUTCDate()) &
    0xffff;
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name, 'utf8');
    const crc = crc32(entry.data);
    const size = entry.data.length;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt16LE(dosTime, 10);
    local.writeUInt16LE(dosDate, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(size, 18);
    local.writeUInt32LE(size, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    locals.push(local, name, entry.data);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt16LE(dosTime, 12);
    central.writeUInt16LE(dosDate, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(size, 20);
    central.writeUInt32LE(size, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);
    offset += local.length + name.length + size;
  }
  const centralBuffer = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralBuffer.length, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20);
  return Buffer.concat([...locals, centralBuffer, end]);
}

export interface ExportWechatResult {
  exportDir: string;
  htmlPath: string;
  zipPath: string;
  files: string[];
}

/**
 * 导出：`wechat_export/article.html`、`cover.svg`、`images.json`、`README.md`、`wechat_export.zip`。
 * 仅本地文件；不调用微信 API、不抓取外链图片。
 */
export async function exportWechatArticle(options: {
  root: string;
  accountId: string;
  sheetId?: string;
  article: WechatArticle;
  cover: WechatCoverPlan;
}): Promise<ExportWechatResult> {
  const base =
    options.sheetId === undefined
      ? resolveAccountPath(options.root, options.accountId, WECHAT_EXPORT_DIR, 'wechat_export')
      : resolveSheetPath(options.root, options.accountId, options.sheetId, WECHAT_EXPORT_DIR, 'wechat_export');
  await mkdir(base, { recursive: true });
  const htmlPath = join(base, 'article.html');
  const coverPath = join(base, 'cover.svg');
  const imagesPath = join(base, 'images.json');
  const readmePath = join(base, 'README.md');
  const zipPath = join(base, 'wechat_export.zip');

  const external = options.article.images.filter((image) => image.external);
  const readme = [
    '# 公众号导出包',
    '',
    `- 标题：${options.article.title}`,
    `- 作者：${options.article.author}`,
    `- 摘要：${options.article.digest}`,
    `- 主题：${options.article.theme}`,
    `- 正文：${Array.from(options.article.html).length} 字符`,
    `- 封面：940×400（2.35:1），SVG 模板`,
    '',
    '## 人工发布步骤',
    '',
    '1. 打开公众号后台 → 新建图文；',
    '2. 复制 article.html 渲染后的正文（或按结构重排）；',
    '3. 上传图片（jpg/png ≤1MB）并替换正文图片；',
    external.length > 0
      ? `4. 外链图片需先转存：${external.map((image) => image.path).join(', ')}；`
      : '4. 正文图片均为本地授权文件；',
    '5. 上传 cover.svg 转 PNG 后作为封面，裁剪比例 2.35:1。',
    '',
    '> 本导出包不调用微信 API，不抓取外链图片；未认证/无固定 IP 时可人工粘贴发布。',
  ].join('\n');

  await atomicWriteFile(htmlPath, options.article.html);
  await atomicWriteFile(coverPath, options.cover.svg);
  await atomicWriteJson(imagesPath, options.article.images);
  await atomicWriteFile(readmePath, `${readme}\n`);

  const entries: ZipEntry[] = [
    { name: 'article.html', data: Buffer.from(options.article.html, 'utf8') },
    { name: 'cover.svg', data: Buffer.from(options.cover.svg, 'utf8') },
    { name: 'images.json', data: Buffer.from(JSON.stringify(options.article.images, null, 2), 'utf8') },
    { name: 'README.md', data: Buffer.from(`${readme}\n`, 'utf8') },
  ];
  await writeFile(zipPath, buildZip(entries));
  return {
    exportDir: base,
    htmlPath,
    zipPath,
    files: ['article.html', 'cover.svg', 'images.json', 'README.md', 'wechat_export.zip'],
  };
}

export interface WechatPreview {
  theme: WechatTheme;
  label: string;
  html: string;
}

/** 主题预览：同一文档渲染 ≥5 套主题（不依赖外部资源）。 */
export function previewThemes(
  parsed: ParsedMarkdown,
  themes: readonly WechatTheme[],
): WechatPreview[] {
  return themes.map((theme) => ({
    theme,
    label: THEME_TOKENS[theme] === undefined ? theme : theme,
    html: renderWechatHtml(parsed, theme),
  }));
}

export type { InlineImage, ParsedMarkdown };
