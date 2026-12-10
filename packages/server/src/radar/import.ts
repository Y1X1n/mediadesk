export type ReferenceSource = 'manual' | 'csv' | 'json' | 'deepseek_search' | 'url_fetch';

export interface ReferenceInput {
  source: ReferenceSource;
  sourceItemId: string | null;
  url: string | null;
  title: string;
  author: string;
  publishedAt: string | null;
  views: number | null;
  likes: number | null;
  comments: number | null;
  shares: number | null;
  fans: number | null;
  contentText: string;
}

export interface ImportFailure {
  row: number;
  message: string;
}

export interface ImportParseResult {
  total: number;
  items: ReferenceInput[];
  failed: ImportFailure[];
}

const HEADER_ALIASES: Record<string, keyof ReferenceInput> = {
  id: 'sourceItemId',
  itemid: 'sourceItemId',
  sourceitemid: 'sourceItemId',
  作品id: 'sourceItemId',
  条目id: 'sourceItemId',
  笔记id: 'sourceItemId',
  url: 'url',
  link: 'url',
  链接: 'url',
  地址: 'url',
  title: 'title',
  标题: 'title',
  作品标题: 'title',
  笔记标题: 'title',
  视频标题: 'title',
  author: 'author',
  作者: 'author',
  博主: 'author',
  账号: 'author',
  达人: 'author',
  publishedat: 'publishedAt',
  publishdate: 'publishedAt',
  publisheddate: 'publishedAt',
  发布时间: 'publishedAt',
  发布日期: 'publishedAt',
  views: 'views',
  viewcount: 'views',
  playcount: 'views',
  播放: 'views',
  播放量: 'views',
  阅读: 'views',
  阅读量: 'views',
  likes: 'likes',
  likecount: 'likes',
  点赞: 'likes',
  点赞量: 'likes',
  获赞: 'likes',
  comments: 'comments',
  commentcount: 'comments',
  评论: 'comments',
  评论量: 'comments',
  shares: 'shares',
  sharecount: 'shares',
  转发: 'shares',
  转发量: 'shares',
  分享: 'shares',
  分享量: 'shares',
  fans: 'fans',
  fancount: 'fans',
  followercount: 'fans',
  followers: 'fans',
  粉丝: 'fans',
  粉丝数: 'fans',
  粉丝量: 'fans',
  content: 'contentText',
  contenttext: 'contentText',
  text: 'contentText',
  正文: 'contentText',
  内容: 'contentText',
  文案: 'contentText',
  口播: 'contentText',
};

function canonicalHeader(value: string): string {
  return value
    .replace(/^\uFEFF/, '')
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, '');
}

export interface CsvTable {
  headers: string[];
  rows: string[][];
}

/** 支持引号、内嵌逗号、双引号转义与跨行字段的 CSV 解析器。 */
export function parseCsv(text: string): CsvTable {
  const input = text.replace(/^\uFEFF/, '');
  const delimiter = detectDelimiter(input);
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  let index = 0;
  while (index < input.length) {
    const char = input[index];
    if (inQuotes) {
      if (char === '"') {
        if (input[index + 1] === '"') {
          field += '"';
          index += 2;
          continue;
        }
        inQuotes = false;
        index += 1;
        continue;
      }
      field += char;
      index += 1;
      continue;
    }
    if (char === '"' && field.trim().length === 0) {
      inQuotes = true;
      field = '';
      index += 1;
      continue;
    }
    if (char === delimiter) {
      row.push(field);
      field = '';
      index += 1;
      continue;
    }
    if (char === '\n' || char === '\r') {
      row.push(field);
      field = '';
      if (row.some((cell) => cell.trim().length > 0)) {
        rows.push(row);
      }
      row = [];
      if (char === '\r' && input[index + 1] === '\n') {
        index += 2;
      } else {
        index += 1;
      }
      continue;
    }
    field += char;
    index += 1;
  }
  row.push(field);
  if (row.some((cell) => cell.trim().length > 0)) {
    rows.push(row);
  }
  const first = rows[0] ?? [];
  const headers = first.map((cell) => cell.trim());
  return { headers, rows: rows.slice(1) };
}

function detectDelimiter(input: string): string {
  const firstLine = input.split(/\r?\n/, 1)[0] ?? '';
  const tabCount = (firstLine.match(/\t/g) ?? []).length;
  const commaCount = (firstLine.match(/,/g) ?? []).length;
  const semicolonCount = (firstLine.match(/;/g) ?? []).length;
  if (tabCount > commaCount && tabCount >= semicolonCount) {
    return '\t';
  }
  if (semicolonCount > commaCount) {
    return ';';
  }
  return ',';
}

/** 空指标必须严格为 null；禁止 Number("") === 0 的旧缺陷。 */
export function parseMetric(value: unknown): number | null {
  if (typeof value === 'number') {
    return Number.isFinite(value) && value >= 0 ? Math.round(value) : null;
  }
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim().replace(/[,，\s]/g, '');
  if (trimmed.length === 0) {
    return null;
  }
  const suffixMatch = /^(\d+(?:\.\d+)?)(万|w|亿|k|m)?$/i.exec(trimmed);
  if (suffixMatch) {
    const base = Number(suffixMatch[1]);
    const suffix = suffixMatch[2]?.toLowerCase();
    const factor =
      suffix === '万' || suffix === 'w'
        ? 10_000
        : suffix === '亿'
          ? 100_000_000
          : suffix === 'k'
            ? 1_000
            : suffix === 'm'
              ? 1_000_000
              : 1;
    const result = base * factor;
    return Number.isFinite(result) && result >= 0 ? Math.round(result) : null;
  }
  return null;
}

function normalizeUrl(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return null;
  }
  return /^https?:\/\/[^\s]+$/i.test(trimmed) ? trimmed : null;
}

function normalizeText(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function normalizeDate(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length === 0 ? null : trimmed;
}

function buildReference(
  source: ReferenceSource,
  values: Partial<Record<keyof ReferenceInput, unknown>>,
): ReferenceInput {
  const contentText = normalizeText(values.contentText);
  let title = normalizeText(values.title);
  if (title.length === 0) {
    const firstLine = contentText.split(/\r?\n/)[0] ?? '';
    title = firstLine.trim().slice(0, 120);
  }
  const url = normalizeUrl(values.url);
  const explicitId = normalizeText(values.sourceItemId);
  return {
    source,
    sourceItemId: explicitId.length > 0 ? explicitId : (url ?? null),
    url,
    title,
    author: normalizeText(values.author),
    publishedAt: normalizeDate(values.publishedAt),
    views: parseMetric(values.views),
    likes: parseMetric(values.likes),
    comments: parseMetric(values.comments),
    shares: parseMetric(values.shares),
    fans: parseMetric(values.fans),
    contentText,
  };
}

export function parseCsvReferences(
  text: string,
  source: ReferenceSource = 'csv',
): ImportParseResult {
  const table = parseCsv(text);
  const mapping = new Map<number, keyof ReferenceInput>();
  table.headers.forEach((header, column) => {
    const key = HEADER_ALIASES[canonicalHeader(header)];
    if (key !== undefined) {
      mapping.set(column, key);
    }
  });
  if (![...mapping.values()].includes('title') && ![...mapping.values()].includes('contentText')) {
    throw new Error(
      `CSV 缺少标题或正文字段。可识别的表头示例：title / 标题 / content / 正文（当前表头：${table.headers.join('、')}）`,
    );
  }
  const failed: ImportFailure[] = [];
  const items: ReferenceInput[] = [];
  table.rows.forEach((cells, rowIndex) => {
    const values: Partial<Record<keyof ReferenceInput, string>> = {};
    mapping.forEach((key, column) => {
      const value = cells[column];
      if (value !== undefined && value.trim().length > 0) {
        values[key] = value;
      }
    });
    const item = buildReference(source, values);
    if (item.title.length === 0) {
      failed.push({ row: rowIndex + 2, message: '标题为空' });
      return;
    }
    items.push(item);
  });
  return { total: table.rows.length, items, failed };
}

export function parseJsonReferences(text: string): ImportParseResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('JSON 文件解析失败，请检查语法。');
  }
  const rawItems = Array.isArray(parsed)
    ? parsed
    : typeof parsed === 'object' &&
        parsed !== null &&
        Array.isArray((parsed as { items?: unknown }).items)
      ? (parsed as { items: unknown[] }).items
      : [];
  if (rawItems.length === 0) {
    throw new Error('JSON 中未找到参考条目数组（需要顶层数组或 { items: [] }）。');
  }
  const failed: ImportFailure[] = [];
  const items: ReferenceInput[] = [];
  rawItems.forEach((raw, index) => {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
      failed.push({ row: index + 1, message: '条目不是对象' });
      return;
    }
    const values: Partial<Record<keyof ReferenceInput, unknown>> = {};
    for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
      const mapped = HEADER_ALIASES[canonicalHeader(key)];
      if (mapped !== undefined && value !== null && value !== undefined) {
        values[mapped] = value;
      }
    }
    const item = buildReference('json', values);
    if (item.title.length === 0) {
      failed.push({ row: index + 1, message: '标题为空' });
      return;
    }
    items.push(item);
  });
  return { total: rawItems.length, items, failed };
}

export function dedupeReferenceInputs(items: ReferenceInput[]): {
  unique: ReferenceInput[];
  duplicates: number;
} {
  const seen = new Set<string>();
  const unique: ReferenceInput[] = [];
  let duplicates = 0;
  for (const item of items) {
    const key =
      item.sourceItemId !== null
        ? `${item.source}|${item.sourceItemId}`
        : `title:${item.url ?? item.title}`;
    if (seen.has(key)) {
      duplicates += 1;
      continue;
    }
    seen.add(key);
    unique.push(item);
  }
  return { unique, duplicates };
}
