import type { TextContent } from '@earendil-works/pi-ai';
import type { AgentTool, AgentToolParams } from '@earendil-works/pi-agent-core';
import { arr, num, obj, opt, str } from '@earendil-works/pi-schema';
import type { FrameworksService } from '../../frameworks/service.js';
import type { CreatorsService } from '../../creators/service.js';
import type { BenchmarkService } from '../../benchmark/service.js';
import type { ResearchService } from '../../research/web-search.js';
import type { HotspotService } from '../../hotspot/service.js';
import type { MaitianService } from '../../maitian/service.js';

export interface V6ToolServices {
  frameworks: FrameworksService;
  creators: CreatorsService;
  benchmark: BenchmarkService;
  research: ResearchService;
  hotspot: HotspotService;
  maitian: MaitianService;
}

function textContent(text: string): TextContent[] {
  return [{ type: 'text', text }];
}

function parseFacts(json: string): Record<string, string> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    throw new Error('factsJson 不是合法 JSON 对象。');
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('factsJson 必须是 JSON 对象。');
  }
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
    if (typeof value !== 'string') {
      throw new Error(`factsJson 字段 ${key} 必须是字符串。`);
    }
    result[key] = value;
  }
  return result;
}

export const listFrameworksSchema = obj({
  category: opt(
    str({
      description:
        '可选分类：pain_reversal/checklist/story_empathy/store_local/opinion_debate/compare_review/long_article',
    }),
  ),
  platform: opt(
    str({ description: '可选平台：douyin/xiaohongshu/bilibili/channels/wechat/youtube/x' }),
  ),
  keyword: opt(str({ description: '搜索框架名称/用途' })),
});

export function createListFrameworksTool(
  services: V6ToolServices,
): AgentTool<typeof listFrameworksSchema> {
  return {
    name: 'list_frameworks',
    label: '查看文案框架库',
    description:
      '列出本地文案框架库（8 套内置 + 自定义），返回 ID、名称、分类、适用平台、槽位占比与必填事实。套框架写稿前先调用它。',
    parameters: listFrameworksSchema,
    execute: async (_id, params: AgentToolParams<typeof listFrameworksSchema>) => {
      const list = services.frameworks.list({
        ...(params.category === undefined ? {} : { category: params.category }),
        ...(params.platform === undefined ? {} : { platform: params.platform }),
        ...(params.keyword === undefined ? {} : { keyword: params.keyword }),
      });
      const text =
        list.length === 0
          ? '没有匹配框架。'
          : list
              .map(
                (framework) =>
                  `- ${framework.id}｜${framework.name}｜${framework.category}｜${framework.platformFit.join('/')}｜${framework.slots.map((slot) => `${slot.name}${slot.pct}%`).join('→')}｜必填：${framework.requiredFacts
                    .filter((fact) => fact.required)
                    .map((fact) => fact.label)
                    .join('、')}`,
              )
              .join('\n');
      return {
        content: textContent(`共 ${list.length} 套框架：\n${text}`),
        details: { count: list.length },
      };
    },
  };
}

export const generateFromFrameworkSchema = obj({
  projectId: str({ description: '项目 ID' }),
  frameworkId: str({ description: '框架 ID，来自 list_frameworks' }),
  factsJson: str({
    description:
      '真实事实 JSON 对象字符串，如 {"contrast":"...","case":"...","numbers":"..."}；不得编造',
  }),
  accountId: opt(str({ description: '可选账号人设 ID' })),
});

export function createGenerateFromFrameworkTool(
  services: V6ToolServices,
): AgentTool<typeof generateFromFrameworkSchema> {
  return {
    name: 'generate_script_from_framework',
    label: '套框架生成 3 版脚本',
    description:
      '把用户提供的真实事实填进指定框架，由 pi 按账号人设生成 3 个不同切入角的完整口播稿，自动落盘 script.md 与 versions/。缺少必填事实会报错。',
    parameters: generateFromFrameworkSchema,
    execute: async (_id, params: AgentToolParams<typeof generateFromFrameworkSchema>) => {
      const result = await services.frameworks.generateFromFramework({
        projectId: params.projectId,
        frameworkId: params.frameworkId,
        facts: parseFacts(params.factsJson),
        ...(params.accountId === undefined ? {} : { accountId: params.accountId }),
      });
      return {
        content: textContent(
          `已用「${result.framework.name}」生成 ${result.versions.length} 版脚本：\n${result.versions.map((version) => `- ${version.label}（${version.charCount} 字）`).join('\n')}\n主稿已更新，可在短视频创作台继续去 AI 味与合规检查。`,
        ),
        details: { projectId: result.project.id, versions: result.versions },
      };
    },
  };
}

export const listTrackedCreatorsSchema = obj({});

export function createListTrackedCreatorsTool(
  services: V6ToolServices,
): AgentTool<typeof listTrackedCreatorsSchema> {
  return {
    name: 'list_tracked_creators',
    label: '查看对标账号',
    description: '列出已入库的对标账号（ID、平台、粉丝、作品数、最近同步时间），供横向对比。',
    parameters: listTrackedCreatorsSchema,
    execute: async () => {
      const list = services.creators.list();
      const text =
        list.length === 0
          ? '还没有对标账号；可在「对标账号分析」用 CDP 抓取公开主页或 CSV 补录。'
          : list
              .map(
                (creator) =>
                  `- ${creator.id}｜${creator.name}｜${creator.platform}｜粉丝 ${creator.followers ?? '—'}｜作品 ${creator.totalWorks ?? '—'}｜同步 ${creator.lastSyncedAt ?? '从未'}`,
              )
              .join('\n');
      return { content: textContent(text), details: { count: list.length } };
    },
  };
}

export const compareCreatorsSchema = obj({
  creatorIds: arr(str({ description: '对标账号 ID' }), {
    description: '勾选 2-5 个对标账号 ID',
  }),
  accountId: opt(str({ description: '可选我方账号人设 ID' })),
});

export function createCompareCreatorsTool(
  services: V6ToolServices,
): AgentTool<typeof compareCreatorsSchema> {
  return {
    name: 'compare_tracked_creators',
    label: '多对标号横向对比',
    description:
      '对 2-5 个已入库对标号生成确定性量化矩阵，并由 pi 输出赛道共性、护城河、蓝海空白与 5 个差异化选题（含匹配框架 ID）。',
    parameters: compareCreatorsSchema,
    execute: async (_id, params: AgentToolParams<typeof compareCreatorsSchema>) => {
      const result = await services.benchmark.compare(
        params.creatorIds,
        params.accountId === undefined ? null : params.accountId,
      );
      const matrixText = result.matrix.rows
        .map(
          (row) =>
            `- ${row.name}（${row.platform}）：粉丝 ${row.followers ?? '—'}｜样本 ${row.sampleSize}｜中位赞 ${row.medianLikes ?? '—'}｜爆款率 ${row.hitRate ?? '—'}%｜评赞比 ${row.commentLikeRatio ?? '—'}%`,
        )
        .join('\n');
      const topicText = result.report.actionableTopics
        .map((topic, index) => `${index + 1}. ${topic.title}（框架 ${topic.frameworkId}）`)
        .join('\n');
      return {
        content: textContent(
          `横向对比（${result.comparisonId}）：\n${matrixText}\n\n蓝海空白：${result.report.blueOceanGaps.map((gap) => gap.gap).join('；')}\n\n可开拍选题：\n${topicText}`,
        ),
        details: {
          comparisonId: result.comparisonId,
          matrix: result.matrix,
          report: result.report,
        },
      };
    },
  };
}

export const searchWebSchema = obj({
  query: str({ description: '搜索关键词' }),
  count: opt(num({ description: '结果数量，1-20，默认 10' })),
  backend: opt(str({ description: '可选 searxng/chromium/deepseek；默认按设置优先级' })),
});

export function createSearchWebTool(services: V6ToolServices): AgentTool<typeof searchWebSchema> {
  return {
    name: 'search_web',
    label: '全网搜索资料',
    description:
      '用真实搜索后端（SearXNG / Chromium 搜索页 / DeepSeek Search）搜索全网资料，返回标题、URL 与摘要；不编造结果。',
    parameters: searchWebSchema,
    execute: async (_id, params: AgentToolParams<typeof searchWebSchema>) => {
      const backend =
        params.backend === 'searxng' ||
        params.backend === 'chromium' ||
        params.backend === 'deepseek'
          ? params.backend
          : undefined;
      const result = await services.research.search({
        query: params.query,
        ...(params.count === undefined ? {} : { count: Math.round(params.count) }),
        ...(backend === undefined ? {} : { backend }),
      });
      const text = result.items
        .map((item, index) => `${index + 1}. ${item.title}\n   ${item.url}\n   ${item.snippet}`)
        .join('\n');
      return {
        content: textContent(`搜索后端：${result.backend}\n${text}`),
        details: { backend: result.backend, items: result.items, attempts: result.attempts },
      };
    },
  };
}

export const fetchWebPageSchema = obj({
  url: str({ description: '要抓取正文的 http/https URL' }),
});

export function createFetchWebPageTool(
  services: V6ToolServices,
): AgentTool<typeof fetchWebPageSchema> {
  return {
    name: 'fetch_web_page',
    label: '抓取网页正文',
    description:
      '用专用 Chromium 真实渲染页面并提取 Readability 正文（或诚实 HTTP 降级），返回标题、作者、字数和正文 Markdown。',
    parameters: fetchWebPageSchema,
    execute: async (_id, params: AgentToolParams<typeof fetchWebPageSchema>) => {
      const page = await services.research.fetchPage(params.url);
      return {
        content: textContent(
          `《${page.title}》｜${page.author || '未知作者'}｜${page.charCount} 字｜抓取方式：${page.fetchedBy}\n\n${page.contentMarkdown.slice(0, 3000)}`,
        ),
        details: page,
      };
    },
  };
}

export const listHotspotsSchema = obj({
  sourceId: opt(str({ description: '可选热点源 ID' })),
  keyword: opt(str({ description: '可选标题/摘要关键词' })),
  minRelevance: opt(num({ description: '最低赛道相关度 0-100' })),
  limit: opt(num({ description: '数量，默认 20' })),
});

export function createListHotspotsTool(
  services: V6ToolServices,
): AgentTool<typeof listHotspotsSchema> {
  return {
    name: 'list_hotspots',
    label: '查看热点',
    description: '读取本地热点库，可按来源、关键词与赛道相关度过滤，返回排名、热度与匹配关键词。',
    parameters: listHotspotsSchema,
    execute: async (_id, params: AgentToolParams<typeof listHotspotsSchema>) => {
      const items = services.hotspot.listItems({
        ...(params.sourceId === undefined ? {} : { sourceId: params.sourceId }),
        ...(params.keyword === undefined ? {} : { keyword: params.keyword }),
        ...(params.minRelevance === undefined ? {} : { minRelevance: params.minRelevance }),
        limit: Math.min(50, Math.max(1, Math.round(params.limit ?? 20))),
      });
      const text =
        items.length === 0
          ? '热点库暂无匹配条目。'
          : items
              .map(
                (item) =>
                  `- ${item.title}｜${item.sourceName}｜热度 ${item.hotScoreText || '—'}｜排名 ${item.rankNow ?? '—'}｜相关度 ${item.relevanceScore}${item.isBookmarked ? '｜已收藏' : ''}`,
              )
              .join('\n');
      return { content: textContent(text), details: { count: items.length, items } };
    },
  };
}

export const refreshHotspotsSchema = obj({
  sourceIds: opt(arr(str({ description: '可选热点源 ID；不传则采集全部启用源' }))),
});

export function createRefreshHotspotsTool(
  services: V6ToolServices,
): AgentTool<typeof refreshHotspotsSchema> {
  return {
    name: 'refresh_hotspots',
    label: '采集热点',
    description: '立即并发从 12 个公开热榜与自定义 RSS 采集热点；单源失败只标记该源，不阻断其余源。',
    parameters: refreshHotspotsSchema,
    execute: async (_id, params: AgentToolParams<typeof refreshHotspotsSchema>) => {
      const results = await services.hotspot.refresh(params.sourceIds);
      const text = results
        .map(
          (result) =>
            `- ${result.name}：${result.error === null ? `抓取 ${result.fetched}，新增 ${result.inserted}，更新 ${result.updated}` : `失败：${result.error}`}`,
        )
        .join('\n');
      return { content: textContent(text), details: { results } };
    },
  };
}

export const maitianDoctorSchema = obj({
  platforms: opt(
    arr(str({ description: '可选平台：bilibili/douyin/xhs/channels/wechat/youtube/x' })),
  ),
});

export function createMaitianDoctorTool(
  services: V6ToolServices,
): AgentTool<typeof maitianDoctorSchema> {
  return {
    name: 'maitian_platform_doctor',
    label: '7 平台登录体检',
    description:
      '用专用 Chromium 串行检查 7 个平台创作者后台登录态；遇到登录/验证码返回 needs_human_action，绝不自动绕过。',
    parameters: maitianDoctorSchema,
    execute: async (_id, params: AgentToolParams<typeof maitianDoctorSchema>) => {
      const result = await services.maitian.runDoctor(params.platforms);
      const text = result.items
        .map(
          (item) =>
            `- ${item.label}：${item.status}${item.nickname === null ? '' : `（${item.nickname}）`}｜${item.reason}`,
        )
        .join('\n');
      return {
        content: textContent(
          `${result.browserAvailable ? '体检完成' : '专用 Chromium 不可用'}：\n${text}`,
        ),
        details: result,
      };
    },
  };
}
