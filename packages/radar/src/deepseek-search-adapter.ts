import { radarError, RADAR_FETCH_FAILED } from './errors.js';
import type {
  RadarAdapterQuery,
  RadarLicense,
  RadarRawItem,
  RadarRateLimit,
  RadarSourceAdapter,
} from './types.js';

/** DeepSeek Search 单条结果（与 deepseek-tools 解耦的最小结构）。 */
export interface DeepseekSearchHit {
  title: string;
  url: string;
  snippet: string;
  date?: string | null;
  site_name?: string | null;
}

export interface DeepseekSearchOptions {
  id?: string;
  license?: RadarLicense;
  rateLimit?: RadarRateLimit;
  /**
   * 注入的搜索函数（通常包装 deepseek-tools `searchWeb`）。
   * 未提供 = 未配置/无 key：适配器返回 unavailable，调用方降级为用户导入。
   */
  search?: (input: { query: string; count: number; signal?: AbortSignal }) => Promise<DeepseekSearchHit[]>;
  /** 显式开关；默认 false（未启用零请求）。 */
  enabled?: boolean;
}

/**
 * DeepSeek Search 作为雷达可选源（受 config/radar_sources.json 白名单约束）。
 * 只保存元数据与链接（标题/URL/摘要/日期/站点），不保存正文。
 * - 默认关闭：enabled=false 或未注入 search → RADAR_SOURCE_UNAVAILABLE，不发请求。
 * - 无 key：调用方传入的 search 会抛 MD_DS_TOOLS_DISABLED；此处转为 unavailable，
 *   由 UI/CLI 降级为用户导入（不静默改用其他厂商）。
 */
export function createDeepseekSearchAdapter(options: DeepseekSearchOptions = {}): RadarSourceAdapter {
  return {
    id: options.id ?? 'deepseek_search',
    sourceKind: 'commercial_api',
    license: options.license ?? 'licensed_api',
    rateLimit: options.rateLimit ?? { perMinute: 10, daily: 100 },
    requiresUserKey: true,
    async fetch(query: RadarAdapterQuery, ctx): Promise<RadarRawItem[]> {
      if (options.enabled !== true || options.search === undefined) {
        throw radarError(RADAR_FETCH_FAILED, 'DeepSeek Search 未启用或缺少 key', {
          remediation: '在 providers.json 启用 deepseek_tools.search 并设置 DEEPSEEK_API_KEY；或改用用户导入',
          details: { sourceId: options.id ?? 'deepseek_search', reason: 'disabled' },
        });
      }
      const keyword = query.keyword?.trim() ?? '';
      if (keyword.length === 0) {
        return [];
      }
      let hits: DeepseekSearchHit[];
      try {
        hits = await options.search({
          query: keyword,
          count: Math.min(Math.max(query.limit, 1), 50),
          ...(ctx.signal === undefined ? {} : { signal: ctx.signal }),
        });
      } catch (error) {
        const code = (error as { code?: unknown }).code;
        // 无 key/未启用 → 归一为 unavailable（由上层降级用户导入）。
        if (code === 'MD_DS_TOOLS_DISABLED') {
          throw radarError(RADAR_FETCH_FAILED, 'DeepSeek Search 无 key，降级用户导入', {
            cause: error,
            remediation: '设置 DEEPSEEK_API_KEY 后重试，或继续使用用户导入',
            details: { sourceId: options.id ?? 'deepseek_search', reason: 'no_key' },
          });
        }
        throw error;
      }
      return hits
        .filter((hit) => /^https?:\/\/[^\s]+$/.test(hit.url) && hit.title.trim().length > 0)
        .slice(0, query.limit)
        .map((hit) => ({
          url: hit.url,
          title: hit.title,
          ...(hit.site_name == null ? {} : { author: hit.site_name }),
          excerpt: hit.snippet,
          ...(hit.date == null ? {} : { publishedAt: hit.date }),
          form: 'article' as const,
          license: options.license ?? 'licensed_api',
        }));
    },
  };
}
