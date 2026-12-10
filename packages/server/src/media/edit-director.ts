import { z } from 'zod';
import { MediaDeskError, nowIso } from '../infra/errors.js';
import type { ModelRegistry } from '../pi/models.js';
import type { ProjectsService } from '../projects/service.js';
import type { MediaAsset, MediaService } from './service.js';
import { effectiveDurationMs } from './service.js';
import {
  EDIT_DIRECTOR_SYSTEM_PROMPT,
  buildEditPlanPrompt,
  buildEditPlanRepairPrompt,
} from '../prompts/video.js';

export const EditPlanSchema = z.object({
  synopsis: z.string().default(''),
  totalEstimatedMs: z.number().int().nonnegative(),
  clips: z
    .array(
      z.object({
        order: z.number().int().nonnegative(),
        assetId: z.string().min(1),
        startMs: z.number().int().nonnegative(),
        endMs: z.number().int().positive(),
        text: z.string().default(''),
        reason: z.string().default(''),
      }),
    )
    .min(1),
});

export type EditPlan = z.infer<typeof EditPlanSchema>;

export interface PlanAssetBound {
  assetId: string;
  durationMs: number | null;
}

const MAX_TOLERANCE_MS = 50;

/** 防时间码幻觉校验：资产必须真实存在，时间码不越界、不倒置。 */
export function validateEditPlan(plan: EditPlan, assets: PlanAssetBound[]): string[] {
  const errors: string[] = [];
  const bounds = new Map(assets.map((asset) => [asset.assetId, asset.durationMs]));
  if (plan.clips.length === 0) {
    errors.push('剪辑计划没有任何片段');
  }
  if (plan.totalEstimatedMs <= 0) {
    errors.push('总时长必须大于 0');
  }
  plan.clips.forEach((clip, index) => {
    const label = `第 ${index + 1} 个片段`;
    if (!bounds.has(clip.assetId)) {
      errors.push(`${label}引用了不存在的素材 ${clip.assetId}`);
      return;
    }
    if (clip.startMs < 0) {
      errors.push(`${label}开始时间为负`);
    }
    if (clip.endMs <= clip.startMs) {
      errors.push(`${label}结束时间必须大于开始时间`);
    }
    const duration = bounds.get(clip.assetId) ?? null;
    if (duration !== null && clip.endMs > duration + MAX_TOLERANCE_MS) {
      errors.push(`${label}结束时间超出素材时长（${clip.endMs} > ${duration}）`);
    }
  });
  const orders = plan.clips.map((clip) => clip.order);
  if (new Set(orders).size !== orders.length) {
    errors.push('片段 order 重复');
  }
  return errors;
}

function extractJsonObject(text: string): string {
  const trimmed = text.trim();
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  const candidate = fenced?.[1]?.trim() ?? trimmed;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) {
    throw new MediaDeskError('ERR_PROVIDER_REQUEST', '模型未返回可解析的 JSON 计划。');
  }
  return candidate.slice(start, end + 1);
}

function assistantText(message: {
  content: ReadonlyArray<{ type: string; text?: string }>;
  stopReason: string;
  errorMessage?: string;
}): string {
  if (message.stopReason === 'error' || message.stopReason === 'aborted') {
    throw new MediaDeskError(
      'ERR_PROVIDER_REQUEST',
      message.errorMessage ?? '模型调用失败，请检查密钥与网络。',
    );
  }
  return message.content
    .filter((block) => block.type === 'text')
    .map((block) => (typeof block.text === 'string' ? block.text : ''))
    .join('')
    .trim();
}

export class EditDirectorService {
  constructor(
    private readonly media: MediaService,
    private readonly projects: ProjectsService,
    private readonly models: ModelRegistry,
  ) {}

  private assetsWithTimeline(projectId: string): MediaAsset[] {
    return this.media
      .listAssets(projectId)
      .filter((asset) => asset.asr !== null && asset.asr.length > 0);
  }

  async plan(projectId: string, preferences: string): Promise<EditPlan> {
    const project = this.projects.get(projectId);
    const assets = this.assetsWithTimeline(projectId);
    if (assets.length === 0) {
      throw new MediaDeskError(
        'ERR_INVALID_ARGUMENT',
        '还没有带时间轴的素材。请先对视频/音频做语音转写，或手动添加字幕片段。',
      );
    }
    const script = await this.projects.readScript(projectId);
    const bounds: PlanAssetBound[] = assets.map((asset) => ({
      assetId: asset.id,
      durationMs: effectiveDurationMs(asset),
    }));
    const model = await this.models.resolveWithFallback('chat');
    const promptInput = {
      projectTitle: project.title,
      preferences,
      script: script.content,
      assets: assets.map((asset) => ({
        assetId: asset.id,
        filename: asset.filename,
        durationMs: effectiveDurationMs(asset),
        cues: (asset.asr ?? []).slice(0, 80),
      })),
    };
    const message = await this.models.models.completeSimple(
      model,
      {
        systemPrompt: EDIT_DIRECTOR_SYSTEM_PROMPT,
        messages: [
          {
            role: 'user',
            content: buildEditPlanPrompt(promptInput),
            timestamp: Date.now(),
          },
        ],
      },
      { maxTokens: 4000, signal: AbortSignal.timeout(120_000) },
    );
    const raw = assistantText(message);
    const first = this.parseAndValidate(raw, bounds);
    if (first.plan !== null) {
      await this.savePlan(projectId, first.plan);
      return first.plan;
    }
    const repair = await this.models.models.completeSimple(
      model,
      {
        systemPrompt: EDIT_DIRECTOR_SYSTEM_PROMPT,
        messages: [
          {
            role: 'user',
            content: buildEditPlanRepairPrompt({ previous: raw, errors: first.errors }),
            timestamp: Date.now(),
          },
        ],
      },
      { maxTokens: 4000, signal: AbortSignal.timeout(120_000) },
    );
    const second = this.parseAndValidate(assistantText(repair), bounds);
    if (second.plan === null) {
      throw new MediaDeskError(
        'ERR_PROVIDER_REQUEST',
        `剪辑计划未通过防时间码幻觉校验：${second.errors.slice(0, 4).join('；')}`,
      );
    }
    await this.savePlan(projectId, second.plan);
    return second.plan;
  }

  private parseAndValidate(
    raw: string,
    bounds: PlanAssetBound[],
  ): { plan: EditPlan | null; errors: string[] } {
    let parsed: unknown;
    try {
      parsed = JSON.parse(extractJsonObject(raw));
    } catch (error) {
      return {
        plan: null,
        errors: [error instanceof Error ? error.message : 'JSON 解析失败'],
      };
    }
    const schema = EditPlanSchema.safeParse(parsed);
    if (!schema.success) {
      return {
        plan: null,
        errors: schema.error.issues.slice(0, 6).map((issue) => issue.message),
      };
    }
    const errors = validateEditPlan(schema.data, bounds);
    if (errors.length > 0) {
      return { plan: null, errors };
    }
    return { plan: schema.data, errors: [] };
  }

  async readPlan(projectId: string): Promise<{ plan: EditPlan; raw: string } | null> {
    this.projects.get(projectId);
    const raw = await this.projects.readScriptFile(projectId, 'edit_plan.json');
    if (raw.length === 0) {
      return null;
    }
    try {
      const parsed: unknown = JSON.parse(raw);
      const schema = EditPlanSchema.safeParse(parsed);
      return schema.success ? { plan: schema.data, raw } : null;
    } catch {
      return null;
    }
  }

  async savePlan(projectId: string, plan: EditPlan): Promise<EditPlan> {
    this.projects.get(projectId);
    const assets = this.media.listAssets(projectId);
    const bounds: PlanAssetBound[] = assets.map((asset) => ({
      assetId: asset.id,
      durationMs: effectiveDurationMs(asset),
    }));
    const errors = validateEditPlan(plan, bounds);
    if (errors.length > 0) {
      throw new MediaDeskError('ERR_INVALID_ARGUMENT', `剪辑计划不合法：${errors[0]}`);
    }
    await this.projects.writeProjectFile(
      projectId,
      'edit_plan.json',
      `${JSON.stringify(plan, null, 2)}\n`,
    );
    return plan;
  }

  generatedAt(): string {
    return nowIso();
  }
}
