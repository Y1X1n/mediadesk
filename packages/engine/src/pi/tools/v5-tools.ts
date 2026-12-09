import type { AgentTool } from '@earendil-works/pi-agent-core';
import type { TextContent } from '@earendil-works/pi-ai';
import { bool, obj, opt, str } from '@earendil-works/pi-schema';
import type { CardSlide } from '../../cards/types.js';
import type { CardsService } from '../../cards/service.js';
import type { DeepReportService } from '../../deconstruct/deep-report-service.js';
import type { LinkResolverService } from '../../resolver/service.js';
import type { ComplianceService } from '../../writing/compliance.js';
import type { ViralScoreService } from '../../writing/viral-score.js';

export interface V5ToolServices {
  resolver: LinkResolverService;
  deepReport: DeepReportService;
  compliance: ComplianceService;
  viral: ViralScoreService;
  cards: CardsService;
}

function textContent(text: string): TextContent[] {
  return [{ type: 'text', text }];
}

export const resolveShareLinkSchema = obj({
  rawInput: str({ description: '抖音/小红书/B站/YouTube/公众号分享链接或口令' }),
  extractTranscript: opt(bool({ description: '是否尝试提取字幕/转写' })),
});

export function createResolveShareLinkTool(
  services: V5ToolServices,
): AgentTool<typeof resolveShareLinkSchema> {
  return {
    name: 'resolve_share_link',
    label: '解析分享链接',
    description:
      '解析分享链接或平台口令，返回真实可得的标题、作者、封面、互动数据与解析层级；失败时如实返回 partial/missing，不编造。',
    parameters: resolveShareLinkSchema,
    execute: async (_id, params) => {
      const item = await services.resolver.resolve(params.rawInput, {
        extractTranscript: params.extractTranscript === true,
      });
      return {
        content: textContent(JSON.stringify(item, null, 2)),
        details: { platform: item.platform, sourceLayer: item.sourceLayer },
      };
    },
  };
}

export const getDeepBreakdownSchema = obj({
  referenceId: str({ description: '素材 ID；可先用 search_references 查找' }),
});

export function createGetDeepBreakdownTool(
  services: V5ToolServices,
): AgentTool<typeof getDeepBreakdownSchema> {
  return {
    name: 'get_deep_breakdown',
    label: '读取深度拆解',
    description: '读取某条素材的 8 章节深度拆解报告，包含结构节点、钩子、量化指标与可复用公式。',
    parameters: getDeepBreakdownSchema,
    execute: async (_id, params) => {
      const { reference, report } = services.deepReport.getReport(params.referenceId);
      return {
        content: textContent(
          JSON.stringify(
            {
              title: reference.title,
              platform: reference.platform,
              url: reference.url,
              report,
            },
            null,
            2,
          ),
        ),
        details: { referenceId: reference.id },
      };
    },
  };
}

export const scanComplianceSchema = obj({
  projectId: str({ description: '项目 ID' }),
  content: opt(str({ description: '可选：待检测文本；省略时读取当前主稿' })),
});

export function createScanComplianceTool(
  services: V5ToolServices,
): AgentTool<typeof scanComplianceSchema> {
  return {
    name: 'scan_compliance',
    label: '扫描合规风险',
    description:
      '对文案执行五类合规词库扫描（极限词、虚假承诺、医疗断言、导流与账号禁忌），返回精确区间与安全替换建议。',
    parameters: scanComplianceSchema,
    execute: async (_id, params) => {
      const result = await services.compliance.scanCompliance(
        params.projectId,
        params.content,
        false,
      );
      return {
        content: textContent(
          JSON.stringify(
            {
              hitCount: result.hits.length,
              hits: result.hits.map((hit) => ({
                id: hit.id,
                matchedText: hit.matchedText,
                category: hit.category,
                severity: hit.severity,
                reason: hit.reason,
                safeReplacement: hit.safeReplacement,
              })),
            },
            null,
            2,
          ),
        ),
        details: { hitCount: result.hits.length, aiUsed: result.aiUsed },
      };
    },
  };
}

export const scoreViralSchema = obj({
  projectId: str({ description: '项目 ID' }),
});

export function createScoreViralTool(services: V5ToolServices): AgentTool<typeof scoreViralSchema> {
  return {
    name: 'score_viral',
    label: '五维爆款打分',
    description:
      '对项目主稿做钩子力、信息密度、情绪曲线、口语顺滑度、转化 CTA 五维打分，并给出可执行修改建议。',
    parameters: scoreViralSchema,
    execute: async (_id, params) => {
      const score = await services.viral.scoreViral(params.projectId);
      return {
        content: textContent(JSON.stringify(score, null, 2)),
        details: { totalScore: score.totalScore, grade: score.gradeLabel },
      };
    },
  };
}

export const createCardDeckToolSchema = obj({
  title: str({ description: '贴图标题' }),
  sourceText: opt(str({ description: '源文案；省略时只创建封面卡' })),
  projectId: opt(str({ description: '可选：关联项目 ID' })),
  themeId: opt(
    str({ description: '模板：editorial_paper/warm_spark/mint_grid/ink_orange/retro_film' }),
  ),
});

export function createCreateCardDeckTool(
  services: V5ToolServices,
): AgentTool<typeof createCardDeckToolSchema> {
  return {
    name: 'create_card_deck',
    label: '创建贴图草稿',
    description:
      '把文案按段落拆成 3:4 贴图草稿（封面 + 最多 4 张内容卡），返回 deckId 可在贴图制作页预览。',
    parameters: createCardDeckToolSchema,
    execute: async (_id, params) => {
      const paragraphs = (params.sourceText ?? '')
        .split(/\n{2,}/)
        .map((part) => part.trim())
        .filter((part) => part.length > 0)
        .slice(0, 4);
      const slides: Array<Partial<CardSlide>> = [
        {
          kind: 'cover',
          kicker: 'COVER',
          heading: params.title.slice(0, 24),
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
        title: params.title,
        themeId: params.themeId ?? 'editorial_paper',
        ...(params.projectId === undefined ? {} : { projectId: params.projectId }),
        slides,
      });
      return {
        content: textContent(
          `已创建贴图草稿「${deck.title}」（deckId：${deck.id}，${deck.slides.length} 张）。请在贴图制作页预览与导出。`,
        ),
        details: { deckId: deck.id, slideCount: deck.slides.length },
      };
    },
  };
}
