import { z } from 'zod';
import type { Db } from '../storage/db.js';
import { MediaDeskError, nowIso } from '../infra/errors.js';
import type { ModelRegistry } from '../pi/models.js';
import { completeStructuredJson } from '../pi/structured.js';
import type { ProjectsService } from '../projects/service.js';
import { countEffectiveChars } from '../deconstruct/deep-report.js';

export const ViralScoreSchema = z.object({
  totalScore: z.number().int().min(0).max(100),
  gradeLabel: z.enum(['待打磨', '可发布', '潜力爆款', '高爆款潜质']),
  estimatedSec: z.number().int().positive(),
  dimensions: z.object({
    hookPower: z.object({ score: z.number().int().min(0).max(100), comment: z.string() }),
    infoDensity: z.object({ score: z.number().int().min(0).max(100), comment: z.string() }),
    emotionArc: z.object({ score: z.number().int().min(0).max(100), comment: z.string() }),
    oralFluency: z.object({ score: z.number().int().min(0).max(100), comment: z.string() }),
    conversionCta: z.object({ score: z.number().int().min(0).max(100), comment: z.string() }),
  }),
  actionableFixes: z
    .array(
      z.object({
        dimension: z.string(),
        issue: z.string(),
        suggestion: z.string(),
      }),
    )
    .min(2)
    .max(5),
});

export type ViralScore = z.infer<typeof ViralScoreSchema>;

export const COPY_STEPS = ['input', 'rewrite', 'compliance', 'score', 'final'] as const;
export type CopyStep = (typeof COPY_STEPS)[number];

export interface CopyState {
  projectId: string;
  step: CopyStep;
  compliance: unknown | null;
  viralScore: ViralScore | null;
}

export class ViralScoreService {
  constructor(
    private readonly db: Db,
    private readonly projects: ProjectsService,
    private readonly models: ModelRegistry,
  ) {}

  getState(projectId: string): CopyState {
    this.projects.get(projectId);
    const row = this.db
      .prepare('SELECT copy_step, compliance_json, viral_score_json FROM projects WHERE id = ?')
      .get<{ copy_step: string; compliance_json: string | null; viral_score_json: string | null }>(
        projectId,
      );
    const step = COPY_STEPS.includes((row?.copy_step ?? '') as CopyStep)
      ? ((row?.copy_step ?? 'input') as CopyStep)
      : 'input';
    const parse = (value: string | null): unknown | null => {
      if (value === null) return null;
      try {
        return JSON.parse(value);
      } catch {
        return null;
      }
    };
    const viralParsed = ViralScoreSchema.safeParse(parse(row?.viral_score_json ?? null));
    return {
      projectId,
      step,
      compliance: parse(row?.compliance_json ?? null),
      viralScore: viralParsed.success ? viralParsed.data : null,
    };
  }

  setCopyStep(projectId: string, step: string): CopyState {
    if (!COPY_STEPS.includes(step as CopyStep)) {
      throw new MediaDeskError('ERR_INVALID_ARGUMENT', `未知文案步骤：${step}`);
    }
    this.projects.get(projectId);
    this.db
      .prepare('UPDATE projects SET copy_step = ?, updated_at = ? WHERE id = ?')
      .run(step, nowIso(), projectId);
    return this.getState(projectId);
  }

  async scoreViral(projectId: string): Promise<ViralScore> {
    const script = await this.projects.readScript(projectId);
    if (script.content.trim().length === 0) {
      throw new MediaDeskError('ERR_INVALID_ARGUMENT', '当前主稿为空，无法打分。');
    }
    const score = await completeStructuredJson({
      models: this.models,
      schema: ViralScoreSchema,
      systemPrompt:
        '你是短视频爆款评审。对给定口播稿做 5 维打分，输出 JSON：{"totalScore":0,"gradeLabel":"待打磨|可发布|潜力爆款|高爆款潜质","estimatedSec":1,"dimensions":{"hookPower":{"score":0,"comment":""},"infoDensity":{"score":0,"comment":""},"emotionArc":{"score":0,"comment":""},"oralFluency":{"score":0,"comment":""},"conversionCta":{"score":0,"comment":""}},"actionableFixes":[{"dimension":"","issue":"","suggestion":""}]}。actionableFixes 必须 2-5 条。评分严格，不要全给高分。',
      userPrompt: script.content.slice(0, 6000),
      kind: 'chat',
      maxTokens: 3000,
    });
    const effectiveChars = countEffectiveChars(script.content);
    const normalized: ViralScore = {
      ...score,
      estimatedSec: Math.max(1, Math.round(effectiveChars / 3.8)),
    };
    this.db
      .prepare(
        'UPDATE projects SET viral_score_json = ?, copy_step = ?, updated_at = ? WHERE id = ?',
      )
      .run(JSON.stringify(normalized), 'score', nowIso(), projectId);
    return normalized;
  }

  async optimizeByScore(projectId: string): Promise<{
    version: { relPath: string; label: string; charCount: number };
    text: string;
    score: ViralScore;
  }> {
    const state = this.getState(projectId);
    const script = await this.projects.readScript(projectId);
    if (state.viralScore === null) {
      throw new MediaDeskError('ERR_INVALID_ARGUMENT', '请先完成 5 维爆款打分，再按建议优化。');
    }
    const model = await this.models.resolveWithFallback('chat');
    const message = await this.models.models.completeSimple(
      model,
      {
        systemPrompt:
          '你是短视频文案优化师。根据诊断建议重写口播稿：保留原意与真实信息，强化前3秒钩子、信息密度、情绪曲线、口语顺滑与互动转化。只输出改写后的正文，不要解释。',
        messages: [
          {
            role: 'user',
            content: [
              `诊断总分：${state.viralScore.totalScore}（${state.viralScore.gradeLabel}）`,
              '维度评分：',
              JSON.stringify(state.viralScore.dimensions),
              '改进建议：',
              JSON.stringify(state.viralScore.actionableFixes),
              '原稿：',
              script.content,
            ].join('\n'),
            timestamp: Date.now(),
          },
        ],
      },
      { maxTokens: 4000, signal: AbortSignal.timeout(120_000) },
    );
    if (message.stopReason === 'error' || message.stopReason === 'aborted') {
      throw new MediaDeskError(
        'ERR_PROVIDER_REQUEST',
        message.errorMessage ?? '优化失败，请检查模型配置。',
      );
    }
    const text = message.content
      .filter((block) => block.type === 'text')
      .map((block) => (block.type === 'text' ? block.text : ''))
      .join('')
      .trim();
    if (text.length === 0) {
      throw new MediaDeskError('ERR_PROVIDER_REQUEST', '优化结果为空。');
    }
    const version = await this.projects.saveVersionOnly(projectId, {
      content: text,
      label: '爆款优化版',
      origin: 'ai',
    });
    return { version, text, score: state.viralScore };
  }
}
