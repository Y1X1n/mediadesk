import type { TextContent } from '@earendil-works/pi-ai';
import type { AgentTool, AgentToolParams } from '@earendil-works/pi-agent-core';
import { obj, opt, str } from '@earendil-works/pi-schema';
import type { ToolServices } from './index.js';

function textContent(text: string): TextContent[] {
  return [{ type: 'text', text }];
}

export const formatWechatArticleSchema = obj({
  projectId: str({ description: '项目 ID' }),
  themeId: opt(str({ description: '可选主题：ink | magazine | warm_gray | tech_notes | classic' })),
  title: opt(str({ description: '可选：覆盖文章标题' })),
});

export function createFormatWechatArticleTool(
  services: ToolServices,
): AgentTool<typeof formatWechatArticleSchema> {
  return {
    name: 'format_wechat_article',
    label: '公众号排版',
    description:
      '把项目主稿按选定主题排成微信兼容内联样式 HTML，并做 XSS 净化，返回标题、摘要与 HTML。',
    parameters: formatWechatArticleSchema,
    execute: async (
      _toolCallId: string,
      params: AgentToolParams<typeof formatWechatArticleSchema>,
    ) => {
      const rendered = await services.wechat.render({
        projectId: params.projectId,
        themeId: params.themeId ?? 'ink',
        ...(params.title === undefined ? {} : { title: params.title }),
      });
      return {
        content: textContent(
          `已排版：${rendered.title}（主题 ${rendered.themeId}，${rendered.html.length} 字符 HTML）`,
        ),
        details: { title: rendered.title, themeId: rendered.themeId, html: rendered.html },
      };
    },
  };
}

export const platformExportPackSchema = obj({
  projectId: str({ description: '项目 ID' }),
  platform: str({ description: 'douyin | channels | xiaohongshu | bilibili | youtube | custom' }),
});

export function createPlatformExportPackTool(
  services: ToolServices,
): AgentTool<typeof platformExportPackSchema> {
  return {
    name: 'create_platform_export_pack',
    label: '多平台导出包',
    description:
      '按目标平台调性生成标题、简介、话题标签与封面建议，并打包导出到 exports/<platform>_<时间戳>/ 与 ZIP。',
    parameters: platformExportPackSchema,
    execute: async (
      _toolCallId: string,
      params: AgentToolParams<typeof platformExportPackSchema>,
    ) => {
      const result = await services.exportPack.generate(params.projectId, params.platform);
      return {
        content: textContent(
          `已生成 ${result.manifest.label} 导出包：${result.exportRelPath}\n标题：${result.adaptation.title}\nZIP：${result.zipRelPath}`,
        ),
        details: {
          exportRelPath: result.exportRelPath,
          zipRelPath: result.zipRelPath,
          title: result.adaptation.title,
          tags: result.adaptation.tags,
        },
      };
    },
  };
}

export const analyzePublishReviewSchema = obj({
  recordId: str({ description: '发布记录 ID，可从发布复盘页或工具返回中获得' }),
});

export function createAnalyzePublishReviewTool(
  services: ToolServices,
): AgentTool<typeof analyzePublishReviewSchema> {
  return {
    name: 'analyze_publish_review',
    label: 'AI 复盘分析',
    description:
      '对一条已发布记录的真实数据做复盘，对比同平台历史，给出洞察与 2-3 条可沉淀规律（需用户确认后再写入账号手册）。',
    parameters: analyzePublishReviewSchema,
    execute: async (
      _toolCallId: string,
      params: AgentToolParams<typeof analyzePublishReviewSchema>,
    ) => {
      const analysis = await services.review.analyze(params.recordId);
      return {
        content: textContent(
          `${analysis.summary}\n\n洞察：\n${analysis.insights.map((item) => `- ${item}`).join('\n')}\n\n规律：\n${analysis.rules
            .map((item) => `- ${item}`)
            .join('\n')}`,
        ),
        details: { analysis },
      };
    },
  };
}
