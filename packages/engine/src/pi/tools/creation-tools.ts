import type { TextContent } from '@earendil-works/pi-ai';
import type { AgentTool, AgentToolParams } from '@earendil-works/pi-agent-core';
import { num, obj, opt, str } from '@earendil-works/pi-schema';
import type { CopilotApplyAction, ToolServices } from './index.js';

function textContent(text: string): TextContent[] {
  return [{ type: 'text', text }];
}

export const searchReferencesSchema = obj({
  query: str({ description: '搜索关键词，如「餐饮 门店引流」' }),
  count: opt(num({ description: '可选：返回条数 1-20，默认 8' })),
});

export function createSearchReferencesTool(
  services: ToolServices,
): AgentTool<typeof searchReferencesSchema> {
  return {
    name: 'search_references',
    label: '搜索参考作品',
    description:
      '使用 DeepSeek 联网搜索公开热点与对标作品，返回标题、链接与摘要。需要先在设置页启用 DeepSeek 工具能力。',
    parameters: searchReferencesSchema,
    execute: async (
      _toolCallId: string,
      params: AgentToolParams<typeof searchReferencesSchema>,
    ) => {
      const count = Math.min(Math.max(Math.round(params.count ?? 8), 1), 20);
      const items = await services.radar.search(params.query, count);
      const text =
        items.length === 0
          ? '没有搜索到可用结果。'
          : items
              .map(
                (item, index) =>
                  `${index + 1}. ${item.title}\n   ${item.url}\n   ${item.snippet.slice(0, 140)}`,
              )
              .join('\n');
      return {
        content: textContent(`搜索「${params.query}」得到 ${items.length} 条结果：\n${text}`),
        details: { count: items.length },
      };
    },
  };
}

export const importReferenceTextSchema = obj({
  title: opt(str({ description: '可选：参考标题' })),
  text: str({ description: '参考正文全文' }),
  url: opt(str({ description: '可选：来源链接' })),
});

export function createImportReferenceTextTool(
  services: ToolServices,
): AgentTool<typeof importReferenceTextSchema> {
  return {
    name: 'import_reference_text',
    label: '导入参考文案',
    description: '把用户粘贴的参考文案直接入库到选题参考库，返回入库后的参考条目。',
    parameters: importReferenceTextSchema,
    execute: async (
      _toolCallId: string,
      params: AgentToolParams<typeof importReferenceTextSchema>,
    ) => {
      const reference = services.radar.importText({
        text: params.text,
        ...(params.title === undefined ? {} : { title: params.title }),
        ...(params.url === undefined ? {} : { url: params.url }),
      });
      return {
        content: textContent(
          `已入库参考「${reference.title}」（ID：${reference.id}）。可以继续调用 deconstruct_reference 做爆款拆解。`,
        ),
        details: { referenceId: reference.id, title: reference.title },
      };
    },
  };
}

export const deconstructReferenceSchema = obj({
  referenceId: str({ description: '参考作品 ID' }),
});

export function createDeconstructReferenceTool(
  services: ToolServices,
): AgentTool<typeof deconstructReferenceSchema> {
  return {
    name: 'deconstruct_reference',
    label: 'AI 爆款拆解',
    description:
      '对指定参考作品做结构化爆款拆解（钩子、结构、情绪转折、金句、转化设计、局限、可迁移规律），结果落库。',
    parameters: deconstructReferenceSchema,
    execute: async (
      _toolCallId: string,
      params: AgentToolParams<typeof deconstructReferenceSchema>,
    ) => {
      const outcome = await services.deconstruct.deconstruct(params.referenceId);
      return {
        content: textContent(
          `已拆解「${outcome.reference.title}」：\n${JSON.stringify(outcome.result, null, 2).slice(0, 4000)}`,
        ),
        details: { result: outcome.result },
      };
    },
  };
}

export const generateScriptVariantsSchema = obj({
  projectId: str({ description: '项目 ID' }),
});

export function createGenerateScriptVariantsTool(
  services: ToolServices,
): AgentTool<typeof generateScriptVariantsSchema> {
  return {
    name: 'generate_script_variants',
    label: '生成 3 版切入角',
    description:
      '基于当前项目、账号人设、关联拆解与角度，流式生成 3 版不同切入角的脚本，并分别保存为项目历史版本。',
    parameters: generateScriptVariantsSchema,
    execute: async (
      _toolCallId: string,
      params: AgentToolParams<typeof generateScriptVariantsSchema>,
    ) => {
      const versions = await services.writing.generateVariants(
        { projectId: params.projectId, requestId: `tool-${Date.now()}` },
        () => undefined,
      );
      if (versions.length === 0) {
        return {
          content: textContent('生成未完成，请检查模型配置后重试。'),
          details: { versions: [] },
        };
      }
      const first = versions[0];
      const applyAction: CopilotApplyAction | undefined =
        first === undefined
          ? undefined
          : {
              kind: 'apply_script',
              projectId: params.projectId,
              versionRelPath: first.relPath,
              label: first.label,
              charCount: first.charCount,
            };
      return {
        content: textContent(
          `已生成 ${versions.length} 版脚本并保存为历史版本：\n${versions
            .map((version) => `- ${version.label}（${version.charCount} 字）`)
            .join('\n')}`,
        ),
        details: applyAction === undefined ? { versions } : { versions, applyAction },
      };
    },
  };
}

export const deaiRewriteScriptSchema = obj({
  projectId: str({ description: '项目 ID' }),
  content: opt(str({ description: '可选：要改写的文本；缺省时使用当前主稿' })),
});

export function createDeaiRewriteScriptTool(
  services: ToolServices,
): AgentTool<typeof deaiRewriteScriptSchema> {
  return {
    name: 'deai_rewrite_script',
    label: '去 AI 味重写',
    description:
      '扫描并改写当前主稿中的 AI 套话与公文腔，按账号口癖改写为自然口语，结果保存为新版本而不覆盖主稿。',
    parameters: deaiRewriteScriptSchema,
    execute: async (
      _toolCallId: string,
      params: AgentToolParams<typeof deaiRewriteScriptSchema>,
    ) => {
      const result = await services.writing.deaiRewrite(params.projectId, params.content);
      const applyAction: CopilotApplyAction = {
        kind: 'apply_script',
        projectId: params.projectId,
        versionRelPath: result.version.relPath,
        label: result.version.label,
        charCount: result.version.charCount,
      };
      return {
        content: textContent(
          `去 AI 味改写完成，保存为版本「${result.version.label}」（${result.version.charCount} 字）。改写后仍命中 ${result.scan.hits.length} 处可疑表达。`,
        ),
        details: { version: result.version, applyAction },
      };
    },
  };
}

export const generatePrepDocsSchema = obj({
  projectId: str({ description: '项目 ID' }),
});

export function createGeneratePrepDocsTool(
  services: ToolServices,
): AgentTool<typeof generatePrepDocsSchema> {
  return {
    name: 'generate_prep_docs',
    label: '生成提词稿与拍摄清单',
    description:
      '基于当前主稿生成提词稿 teleprompter.md 与分镜拍摄清单 shot_list.md，并写入项目文件夹。',
    parameters: generatePrepDocsSchema,
    execute: async (
      _toolCallId: string,
      params: AgentToolParams<typeof generatePrepDocsSchema>,
    ) => {
      const result = await services.writing.generatePrepDocs(params.projectId);
      return {
        content: textContent(
          `已生成提词稿与拍摄清单：\n- ${result.teleprompterPath}（${result.teleprompter.length} 字）\n- ${result.shotListPath}（${result.shotList.length} 字）`,
        ),
        details: {
          teleprompterPath: result.teleprompterPath,
          shotListPath: result.shotListPath,
        },
      };
    },
  };
}
