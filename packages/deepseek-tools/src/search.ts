import type { DeepseekToolsClient } from './client.js';
import {
  commitToolBudget,
  reserveToolBudget,
  rollbackToolBudget,
  type ToolBudgetOptions,
  type ToolBudgetReservation,
} from './budget.js';
import { DS_TOOLS_FAILED, dsToolsError } from './errors.js';

/**
 * DeepSeek Search（Issue #76）。
 *
 * 官方字段（api-docs.deepseek.com/api/search/ 与 /guides/search/，核验于 2026-12-07）：
 * - `POST /v1/tools/search`（JSON，Bearer）：`query`（1–128 Unicode 字符，非全空白）、
 *   `count`（1–50，默认 10）、`ori_question`（可选 1–128）、`localization`（可选 IP）、
 *   `need_content`（默认 false）。
 * - 响应：`{results:[{rerank_score,title,url,snippet,summary,content,site_name,site_icon,date,authority}]}`；
 *   无匹配返回空数组。
 * - 错误：400/401/402/408/413/429/500/504。
 * - 计费：每 1,000 次成功请求 5 元；**空结果不计费**；`count` 不影响单价。
 * - QPS：账号级 100。
 */

export const DEEPSEEK_SEARCH_ENDPOINT = '/v1/tools/search';
export const DS_SEARCH_MAX_QUERY_CHARS = 128;
export const DS_SEARCH_MAX_COUNT = 50;
/** 搜索结果正文字符上限（need_content=true 时截断，防止单次返回过大）。 */
export const DS_SEARCH_MAX_CONTENT_CHARS = 50_000;

export interface DsSearchResultItem {
  rerank_score: number;
  title: string;
  url: string;
  snippet: string;
  summary: string;
  content: string;
  site_name: string | null;
  site_icon: string | null;
  date: string | null;
  authority: number;
}

export interface DsSearchOptions {
  client: Pick<DeepseekToolsClient, 'request'>;
  query: string;
  count?: number;
  oriQuestion?: string;
  /** 默认 false：不返回正文（仅元数据+链接）。 */
  needContent?: boolean;
  /** 本地化搜索结果 IP（官方 localization，可选）。 */
  localization?: string;
  /** need_content 正文上限（字符），默认 50000。 */
  maxContentChars?: number;
  /** 每次成功搜索预算（search_calls）；空结果不计费/不计次。 */
  budget?: ToolBudgetOptions;
  signal?: AbortSignal;
  logger?: { debug(event: string, fields?: Record<string, unknown>): void };
}

export interface DsSearchResult {
  results: DsSearchResultItem[];
  /** 是否产生可计费成功（非空结果）。 */
  billed: boolean;
}

function isResultItem(value: unknown): value is DsSearchResultItem {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const record = value as Record<string, unknown>;
  return typeof record['title'] === 'string' && typeof record['url'] === 'string';
}

/** 搜索关键词 → 结构化结果（仅元数据+链接；不写正文入库）。 */
export async function searchWeb(options: DsSearchOptions): Promise<DsSearchResult> {
  const query = options.query.trim();
  if (query.length === 0) {
    throw dsToolsError(DS_TOOLS_FAILED, '搜索关键词不能为空', { details: { field: 'query' } });
  }
  if ([...query].length > DS_SEARCH_MAX_QUERY_CHARS) {
    throw dsToolsError(DS_TOOLS_FAILED, `搜索关键词超过 ${String(DS_SEARCH_MAX_QUERY_CHARS)} 字符`, {
      details: { field: 'query', chars: [...query].length },
    });
  }
  const count = options.count ?? 10;
  if (!Number.isInteger(count) || count < 1 || count > DS_SEARCH_MAX_COUNT) {
    throw dsToolsError(DS_TOOLS_FAILED, `count 必须为 1–${String(DS_SEARCH_MAX_COUNT)}`, {
      details: { field: 'count', count },
    });
  }
  if (options.oriQuestion !== undefined && [...options.oriQuestion].length > DS_SEARCH_MAX_QUERY_CHARS) {
    throw dsToolsError(DS_TOOLS_FAILED, 'ori_question 超过 128 字符', {
      details: { field: 'ori_question' },
    });
  }
  const body = JSON.stringify({
    query,
    count,
    need_content: options.needContent === true,
    ...(options.oriQuestion === undefined ? {} : { ori_question: options.oriQuestion }),
    ...(options.localization === undefined || options.localization.trim() === ''
      ? {}
      : { localization: options.localization.trim() }),
  });

  let reservation: ToolBudgetReservation | undefined;
  let committed = false;
  try {
    if (options.budget !== undefined) {
      reservation = await reserveToolBudget(options.budget, 'search_calls', 1, 'deepseek-search');
    }
    const response = await options.client.request<{ results?: unknown }>({
      path: DEEPSEEK_SEARCH_ENDPOINT,
      body,
      ...(options.signal === undefined ? {} : { signal: options.signal }),
    });
    const rawResults = response.data?.results;
    const maxContentChars = options.maxContentChars ?? DS_SEARCH_MAX_CONTENT_CHARS;
    const results = (Array.isArray(rawResults) ? rawResults.filter(isResultItem) : []).map((item) => {
      const content = typeof item.content === 'string' ? item.content : '';
      return {
        ...item,
        content: content.length > maxContentChars ? content.slice(0, maxContentChars) : content,
      };
    });
    const billed = results.length > 0;
    // 空结果不计费：退回预留。
    if (options.budget !== undefined && reservation !== undefined) {
      if (billed) {
        await commitToolBudget(options.budget, reservation, { amount: 1 });
      } else {
        await rollbackToolBudget(options.budget, reservation);
      }
      committed = true;
    }
    options.logger?.debug('deepseek.search', {
      count,
      results: results.length,
      billed,
    });
    return { results, billed };
  } finally {
    if (!committed && options.budget !== undefined && reservation !== undefined) {
      await rollbackToolBudget(options.budget, reservation).catch(() => undefined);
    }
  }
}
