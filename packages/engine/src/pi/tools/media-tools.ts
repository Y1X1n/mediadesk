import type { TextContent } from '@earendil-works/pi-ai';
import type { AgentTool, AgentToolParams } from '@earendil-works/pi-agent-core';
import { bool, obj, opt, str } from '@earendil-works/pi-schema';
import type { CopilotApplyAction, ToolServices } from './index.js';

function textContent(text: string): TextContent[] {
  return [{ type: 'text', text }];
}

export const transcribeMediaSchema = obj({
  assetId: str({ description: '媒体素材 ID，可从 get_project_script 或工具返回中获得' }),
});

export function createTranscribeMediaTool(
  services: ToolServices,
): AgentTool<typeof transcribeMediaSchema> {
  return {
    name: 'transcribe_media',
    label: '语音转写',
    description:
      '对项目内的视频/音频素材做真实语音转写（DeepSeek 或 Whisper 兼容接口），产出毫秒级字幕并写入 media/.srt。',
    parameters: transcribeMediaSchema,
    execute: async (_toolCallId: string, params: AgentToolParams<typeof transcribeMediaSchema>) => {
      const result = await services.asr.transcribeAsset(params.assetId);
      return {
        content: textContent(
          `转写完成（${result.result.provider} / ${result.result.timingMode}），共 ${result.cues.length} 段字幕。`,
        ),
        details: { assetId: params.assetId, cues: result.cues },
      };
    },
  };
}

export const generateCoverImageSchema = obj({
  projectId: str({ description: '项目 ID' }),
  prompt: opt(str({ description: '可选：画面提示词；缺省时根据脚本自动建议' })),
  aspectRatio: opt(str({ description: '可选：3:4 | 16:9 | 2.35:1，默认 3:4' })),
});

export function createGenerateCoverImageTool(
  services: ToolServices,
): AgentTool<typeof generateCoverImageSchema> {
  return {
    name: 'generate_cover_image',
    label: '生成封面/配图',
    description: '根据当前脚本与提示词调用真实生图模型，生成封面或配图并落盘到项目 media/。',
    parameters: generateCoverImageSchema,
    execute: async (
      _toolCallId: string,
      params: AgentToolParams<typeof generateCoverImageSchema>,
    ) => {
      const result = await services.imageGen.generate({
        projectId: params.projectId,
        prompt: params.prompt ?? '',
        aspectRatio: params.aspectRatio ?? '3:4',
        kind: 'cover',
      });
      return {
        content: textContent(
          `已生成封面图：${result.asset.relPath}（提示词：${result.prompt.slice(0, 80)}）`,
        ),
        details: { assetId: result.asset.id, relPath: result.asset.relPath },
      };
    },
  };
}

export const planVideoEditSchema = obj({
  projectId: str({ description: '项目 ID' }),
  preferences: opt(str({ description: '可选：剪辑偏好，如「前置钩子，45-75 秒」' })),
});

export function createPlanVideoEditTool(
  services: ToolServices,
): AgentTool<typeof planVideoEditSchema> {
  return {
    name: 'plan_video_edit',
    label: 'AI 剪辑导演',
    description: '基于实拍字幕时间轴与脚本生成剪辑重排计划 edit_plan.json，带防时间码幻觉校验。',
    parameters: planVideoEditSchema,
    execute: async (_toolCallId: string, params: AgentToolParams<typeof planVideoEditSchema>) => {
      const plan = await services.editDirector.plan(
        params.projectId,
        params.preferences ?? '前置高潮钩子，切掉卡壳废话，总时长 45-75 秒',
      );
      return {
        content: textContent(
          `已生成剪辑计划：${plan.clips.length} 个片段，预计 ${Math.round(plan.totalEstimatedMs / 1000)} 秒。${plan.synopsis}`,
        ),
        details: { plan },
      };
    },
  };
}

export const exportJianyingDraftSchema = obj({
  projectId: str({ description: '项目 ID' }),
  copyToDraftRoot: opt(bool({ description: '可选：是否同时复制到已配置的剪映草稿目录' })),
});

export function createExportJianyingDraftTool(
  services: ToolServices,
): AgentTool<typeof exportJianyingDraftSchema> {
  return {
    name: 'export_jianying_draft',
    label: '导出剪映草稿',
    description:
      '把当前项目的时间轴导出为标准剪映专业版草稿目录（draft_content.json + draft_meta_info.json + 素材），无 FFmpeg 也可生成纯 JSON 草稿。',
    parameters: exportJianyingDraftSchema,
    execute: async (
      _toolCallId: string,
      params: AgentToolParams<typeof exportJianyingDraftSchema>,
    ) => {
      const result = await services.jianying.exportDraft(params.projectId, {
        copyToDraftRoot: params.copyToDraftRoot === true,
      });
      return {
        content: textContent(
          `已导出剪映草稿：${result.exportRelPath}（${result.segmentCount} 个片段）${
            result.copiedToDraftRoot ? `，并复制到 ${result.draftRootPath ?? ''}` : ''
          }`,
        ),
        details: {
          exportRelPath: result.exportRelPath,
          copiedToDraftRoot: result.copiedToDraftRoot,
        },
      };
    },
  };
}

export type { CopilotApplyAction };
