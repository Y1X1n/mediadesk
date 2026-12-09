import type { McpToolDefinition } from './server.js';
import type { DiscoverRadarService } from '../radar/discover-service.js';
import type { LinkResolverService } from '../resolver/service.js';
import type { TopicsService } from '../topics/service.js';
import type { DeepReportService } from '../deconstruct/deep-report-service.js';
import type { ProjectsService } from '../projects/service.js';
import type { CardsService } from '../cards/service.js';
import type { CardSlide } from '../cards/types.js';

export interface McpToolServices {
  radar: DiscoverRadarService;
  resolver: LinkResolverService;
  topics: TopicsService;
  deepReport: DeepReportService;
  projects: ProjectsService;
  cards: CardsService;
}

const text = (description: string): Record<string, unknown> => ({ type: 'string', description });
const integer = (description: string): Record<string, unknown> => ({
  type: 'integer',
  description,
});

function projectSummary(project: {
  id: string;
  title: string;
  stage: string;
  accountId: string | null;
  updatedAt: string;
}): Record<string, unknown> {
  return {
    id: project.id,
    title: project.title,
    stage: project.stage,
    accountId: project.accountId,
    updatedAt: project.updatedAt,
  };
}

/** 8 个真实本地 MCP 工具：全部读写工作区真实数据，不做任何模拟。 */
export function createMcpTools(services: McpToolServices): McpToolDefinition[] {
  return [
    {
      name: 'list_references',
      description: '列出参考素材（可按平台/栏目、关键词、低粉爆款筛选）。',
      inputSchema: {
        type: 'object',
        properties: {
          column: {
            type: 'string',
            description: '栏目：douyin/xiaohongshu/youtube/github/lowfan/zhishi/aigc/checklist',
          },
          keyword: text('标题/作者/正文关键词'),
          lowFansOnly: { type: 'boolean', description: '只看低粉爆款' },
          limit: integer('返回条数，默认 30，最大 100'),
        },
        additionalProperties: false,
      },
      handler: async (args) => {
        const column = typeof args['column'] === 'string' ? args['column'] : undefined;
        const keyword = typeof args['keyword'] === 'string' ? args['keyword'] : undefined;
        const limit =
          typeof args['limit'] === 'number' ? Math.min(100, Math.max(1, args['limit'])) : 30;
        const rows = services.radar.listMaterials({
          ...(column === undefined ? {} : { column: column as never }),
          ...(keyword === undefined ? {} : { keyword }),
          ...(args['lowFansOnly'] === true ? { lowFansOnly: true } : {}),
          limit,
        });
        return rows.map((row) => ({
          id: row.id,
          title: row.title,
          platform: row.platform,
          author: row.author,
          likes: row.likes,
          collects: row.collects,
          fans: row.fans,
          url: row.url,
          status: row.status,
        }));
      },
    },
    {
      name: 'resolve_link',
      description: '解析抖音/小红书/B站/YouTube/公众号分享链接或口令，返回真实可得元信息与层级。',
      inputSchema: {
        type: 'object',
        properties: {
          rawInput: text('分享链接或平台口令'),
          extractTranscript: { type: 'boolean', description: '是否尝试提取字幕/转写' },
        },
        required: ['rawInput'],
        additionalProperties: false,
      },
      handler: async (args) => {
        const rawInput = typeof args['rawInput'] === 'string' ? args['rawInput'] : '';
        return services.resolver.resolve(rawInput, {
          extractTranscript: args['extractTranscript'] === true,
        });
      },
    },
    {
      name: 'list_topics',
      description: '列出「我的选题」素材，可按分组、分析状态与关键词筛选。',
      inputSchema: {
        type: 'object',
        properties: {
          collectionId: text('选题分组 ID'),
          analysis: {
            type: 'string',
            enum: ['all', 'both', 'comments', 'breakdown', 'pending'],
            description: '分析完成度筛选',
          },
          keyword: text('关键词'),
        },
        additionalProperties: false,
      },
      handler: async (args) => {
        const collectionId =
          typeof args['collectionId'] === 'string' ? args['collectionId'] : undefined;
        const analysis = typeof args['analysis'] === 'string' ? (args['analysis'] as never) : 'all';
        const keyword = typeof args['keyword'] === 'string' ? args['keyword'] : undefined;
        const rows = services.topics.listTopics({
          ...(collectionId === undefined ? {} : { collectionId }),
          analysis,
          ...(keyword === undefined ? {} : { keyword }),
        });
        return rows.map((row) => ({
          id: row.id,
          title: row.title,
          platform: row.platform,
          author: row.author,
          collectionIds: row.collectionIds,
          hasBreakdown: row.deepBreakdown !== null,
          hasComments: row.commentAnalysis !== null,
        }));
      },
    },
    {
      name: 'get_breakdown',
      description: '读取某个素材的 8 章节深度拆解报告（含结构、钩子、量化数据与可复用公式）。',
      inputSchema: {
        type: 'object',
        properties: { referenceId: text('素材 ID，可从 list_topics/list_references 获取') },
        required: ['referenceId'],
        additionalProperties: false,
      },
      handler: async (args) => {
        const referenceId = typeof args['referenceId'] === 'string' ? args['referenceId'] : '';
        const { reference, report } = services.deepReport.getReport(referenceId);
        return {
          reference: {
            id: reference.id,
            title: reference.title,
            platform: reference.platform,
            url: reference.url,
          },
          report,
        };
      },
    },
    {
      name: 'list_projects',
      description: '列出工作区内的创作项目。',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      handler: async () => services.projects.list().map(projectSummary),
    },
    {
      name: 'read_script',
      description: '读取指定项目当前主稿全文与版本信息。',
      inputSchema: {
        type: 'object',
        properties: { projectId: text('项目 ID') },
        required: ['projectId'],
        additionalProperties: false,
      },
      handler: async (args) => {
        const projectId = typeof args['projectId'] === 'string' ? args['projectId'] : '';
        const project = services.projects.get(projectId);
        const script = await services.projects.readScript(projectId);
        return {
          project: projectSummary(project),
          content: script.content,
          charCount: [...script.content].length,
          updatedAt: script.updatedAt,
        };
      },
    },
    {
      name: 'save_draft_version',
      description:
        '把当前草稿另存为一个历史版本（不会覆盖主稿），供用户在 MediaDesk 内审阅与手动应用。',
      inputSchema: {
        type: 'object',
        properties: {
          projectId: text('项目 ID'),
          content: text('草稿全文'),
          label: text('版本标签，例如「MCP 副驾草稿」'),
        },
        required: ['projectId', 'content', 'label'],
        additionalProperties: false,
      },
      handler: async (args) => {
        const projectId = typeof args['projectId'] === 'string' ? args['projectId'] : '';
        const content = typeof args['content'] === 'string' ? args['content'] : '';
        const label = typeof args['label'] === 'string' ? args['label'] : 'MCP 草稿';
        const version = await services.projects.saveVersionOnly(projectId, {
          content,
          label,
          origin: 'ai',
        });
        return {
          projectId,
          relPath: version.relPath,
          charCount: version.charCount,
          label: version.label,
        };
      },
    },
    {
      name: 'create_card_deck',
      description: '根据文案创建 3:4 贴图草稿（封面 + 按段落拆分的内容卡），返回 deckId 供预览。',
      inputSchema: {
        type: 'object',
        properties: {
          title: text('贴图标题'),
          sourceText: text('源文案；省略时只创建封面卡'),
          projectId: text('可选：关联项目 ID'),
          themeId: {
            type: 'string',
            description: '模板：editorial_paper/warm_spark/mint_grid/ink_orange/retro_film',
          },
        },
        required: ['title'],
        additionalProperties: false,
      },
      handler: async (args) => {
        const title = typeof args['title'] === 'string' ? args['title'] : '';
        const sourceText = typeof args['sourceText'] === 'string' ? args['sourceText'] : '';
        const projectId = typeof args['projectId'] === 'string' ? args['projectId'] : null;
        const themeId = typeof args['themeId'] === 'string' ? args['themeId'] : 'editorial_paper';
        const paragraphs = sourceText
          .split(/\n{2,}/)
          .map((part) => part.trim())
          .filter((part) => part.length > 0)
          .slice(0, 4);
        const slides: Array<Partial<CardSlide>> = [
          {
            kind: 'cover',
            kicker: 'COVER',
            heading: title.slice(0, 24),
            body: '',
            bullets: [],
            highlightBox: '',
            footnote: '',
          },
          ...paragraphs.map((paragraph) => ({
            kind: 'step' as const,
            kicker: 'KEY',
            heading: paragraph.slice(0, 24),
            body: paragraph.slice(0, 160),
            bullets: [],
            highlightBox: '',
            footnote: '',
          })),
        ];
        const deck = services.cards.createDeck({
          title,
          themeId,
          ...(projectId === null ? {} : { projectId }),
          slides,
        });
        return { deckId: deck.id, title: deck.title, slideCount: deck.slides.length };
      },
    },
  ];
}
