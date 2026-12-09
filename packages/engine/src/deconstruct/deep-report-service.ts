import { z } from 'zod';
import type { Db } from '../storage/db.js';
import { MediaDeskError, nowIso } from '../infra/errors.js';
import type { ModelRegistry } from '../pi/models.js';
import { completeStructuredJson } from '../pi/structured.js';
import type { RadarService, ReferenceItem } from '../radar/service.js';
import type { AccountsService, Account } from '../accounts/service.js';
import type { ProjectsService } from '../projects/service.js';
import {
  countEffectiveChars,
  computeQuantitative,
  DeepBreakdownReportSchema,
  CommentAnalysisSchema,
  breakdownToMarkdown,
  normalizeStagePcts,
  type DeepBreakdownReport,
  type CommentAnalysis,
} from './deep-report.js';
import {
  COMMENT_ANALYSIS_SYSTEM_PROMPT,
  DEEP_BREAKDOWN_SYSTEM_PROMPT,
  PRODUCT_REWRITE_SYSTEM_PROMPT,
  buildDeepBreakdownPrompt,
} from '../prompts/deep-breakdown.js';

const RewriteSchema = z.object({
  recommendedTitle: z.string().min(1),
  customProductPrompt: z.string().min(1),
  segments: z
    .array(
      z.object({
        no: z.string(),
        name: z.string(),
        timeRange: z.string(),
        charCount: z.number().int().positive(),
        directorCue: z.string(),
        spokenText: z.string().min(10),
      }),
    )
    .min(3)
    .max(6),
});

export interface BreakdownSummary {
  referenceId: string;
  title: string;
  platform: string;
  sourceUrl: string | null;
  updatedAt: string;
}

export class DeepReportService {
  constructor(
    private readonly db: Db,
    private readonly radar: RadarService,
    private readonly projects: ProjectsService,
    private readonly accounts: AccountsService,
    private readonly models: ModelRegistry,
  ) {}

  private accountOf(accountId?: string | null): Account | null {
    if (accountId === undefined || accountId === null) {
      return null;
    }
    return this.accounts.get(accountId);
  }

  private applyDeterministic(
    report: DeepBreakdownReport,
    transcript: string,
    durationSec?: number | null,
  ): DeepBreakdownReport {
    const quantitative = computeQuantitative(transcript, durationSec);
    const stages = normalizeStagePcts(report.stages);
    const segments = report.readyToShoot.segments.map((segment) => ({
      ...segment,
      charCount: Math.max(1, countEffectiveChars(segment.spokenText)),
    }));
    const totalChars = segments.reduce((sum, segment) => sum + segment.charCount, 0);
    const estimatedSeconds = Math.max(10, Math.round(totalChars / 3.8));
    return {
      ...report,
      quantitative,
      stages,
      readyToShoot: {
        ...report.readyToShoot,
        segments,
        totalChars,
        estimatedDurationLabel: `${String(Math.floor(estimatedSeconds / 60)).padStart(2, '0')}:${String(estimatedSeconds % 60).padStart(2, '0')}`,
      },
      coreConclusion: {
        ...report.coreConclusion,
        transcriptSourceLabel:
          report.coreConclusion.transcriptSourceLabel.trim().length > 0
            ? report.coreConclusion.transcriptSourceLabel
            : '手工逐字稿',
      },
    };
  }

  private save(refId: string, report: DeepBreakdownReport): void {
    this.db
      .prepare('UPDATE references_items SET deep_breakdown_json = ?, updated_at = ? WHERE id = ?')
      .run(JSON.stringify(report), nowIso(), refId);
  }

  async runDeepBreakdown(input: {
    referenceId?: string;
    text?: string;
    title?: string;
    durationSec?: number | null;
    accountId?: string | null;
  }): Promise<{ referenceId: string; report: DeepBreakdownReport }> {
    let reference: ReferenceItem;
    if (input.referenceId !== undefined) {
      reference = this.radar.get(input.referenceId);
    } else {
      const text = input.text?.trim() ?? '';
      if (text.length < 30) {
        throw new MediaDeskError(
          'ERR_INVALID_ARGUMENT',
          '口播逐字稿太短，请至少粘贴 30 字以上再拆解。',
        );
      }
      reference = this.radar.importText({
        text,
        ...(input.title === undefined ? {} : { title: input.title }),
      });
    }
    const transcript = (input.text ?? reference.transcript ?? reference.contentText ?? '').trim();
    if (transcript.length < 30) {
      throw new MediaDeskError(
        'ERR_INVALID_ARGUMENT',
        '该素材没有可用逐字稿：请先在超爆选题补录口播，或拖入本地视频转写。',
      );
    }
    const account = this.accountOf(input.accountId ?? referenceAccountId(reference));
    const quantitative = computeQuantitative(
      transcript,
      input.durationSec ?? reference.durationSec,
    );
    const report = await completeStructuredJson({
      models: this.models,
      schema: DeepBreakdownReportSchema,
      systemPrompt: DEEP_BREAKDOWN_SYSTEM_PROMPT,
      userPrompt: buildDeepBreakdownPrompt({
        title: reference.title,
        transcript,
        quantitative,
        account:
          account === null
            ? null
            : {
                name: account.name,
                roleDesc: account.roleDesc,
                audience: account.audience,
                toneStyle: account.toneStyle,
                catchphrases: account.catchphrases,
                tabooWords: account.tabooWords,
              },
      }),
      kind: 'chat',
      maxTokens: 8000,
    });
    const finalReport = this.applyDeterministic(
      report,
      transcript,
      input.durationSec ?? reference.durationSec,
    );
    this.save(reference.id, finalReport);
    return { referenceId: reference.id, report: finalReport };
  }

  getReport(referenceId: string): { reference: ReferenceItem; report: DeepBreakdownReport } {
    const reference = this.radar.get(referenceId);
    if (reference.deepBreakdown === null) {
      throw new MediaDeskError('ERR_NOT_FOUND', '该素材还没有 8 章节深度拆解报告。');
    }
    const parsed = DeepBreakdownReportSchema.safeParse(reference.deepBreakdown);
    if (!parsed.success) {
      throw new MediaDeskError('ERR_INVALID_ARGUMENT', '已保存的拆解报告结构已损坏，请重新拆解。');
    }
    return { reference, report: parsed.data };
  }

  listReports(): BreakdownSummary[] {
    const rows = this.db
      .prepare(
        `SELECT id, title, platform, url, updated_at FROM references_items
         WHERE deep_breakdown_json IS NOT NULL AND status = 'active'
         ORDER BY updated_at DESC LIMIT 50`,
      )
      .all<{
        id: string;
        title: string;
        platform: string;
        url: string | null;
        updated_at: string;
      }>();
    return rows.map((row) => ({
      referenceId: row.id,
      title: row.title,
      platform: row.platform,
      sourceUrl: row.url,
      updatedAt: row.updated_at,
    }));
  }

  async rewriteForProduct(
    referenceId: string,
    productContext: string,
    accountId?: string | null,
  ): Promise<DeepBreakdownReport> {
    const { reference, report } = this.getReport(referenceId);
    const account = this.accountOf(accountId ?? referenceAccountId(reference));
    const rewrite = await completeStructuredJson({
      models: this.models,
      schema: RewriteSchema,
      systemPrompt: PRODUCT_REWRITE_SYSTEM_PROMPT,
      userPrompt: [
        `产品/行业上下文：${productContext}`,
        account === null
          ? ''
          : `账号人设：${account.name}｜${account.roleDesc}｜受众：${account.audience}｜禁词：${account.tabooWords.join('、')}`,
        `结构节点（${report.differentiation.structureNodes.length} 个）：${report.differentiation.structureNodes.join(' → ')}`,
        '当前新逐字稿：',
        JSON.stringify(report.readyToShoot),
        '请按产品上下文重写第八章，段数与结构节点一致。',
      ]
        .filter((line) => line.length > 0)
        .join('\n'),
      kind: 'chat',
      maxTokens: 4000,
    });
    if (rewrite.segments.length !== report.differentiation.structureNodes.length) {
      throw new MediaDeskError(
        'ERR_AI_SCHEMA_INVALID',
        `重写段数（${rewrite.segments.length}）与结构节点数（${report.differentiation.structureNodes.length}）不一致，请重试。`,
      );
    }
    const merged: DeepBreakdownReport = {
      ...report,
      readyToShoot: {
        recommendedTitle: rewrite.recommendedTitle,
        customProductPrompt: productContext,
        totalChars: report.readyToShoot.totalChars,
        estimatedDurationLabel: report.readyToShoot.estimatedDurationLabel,
        segments: rewrite.segments,
      },
    };
    const validated = DeepBreakdownReportSchema.safeParse(merged);
    if (!validated.success) {
      throw new MediaDeskError('ERR_AI_SCHEMA_INVALID', '产品重写结果未通过结构校验。');
    }
    const finalReport = this.applyDeterministic(
      validated.data,
      validated.data.stages.map((stage) => stage.transcriptSegment).join('\n'),
      validated.data.quantitative.isDurationEstimated
        ? null
        : validated.data.quantitative.durationSec,
    );
    this.save(referenceId, finalReport);
    return finalReport;
  }

  async analyzeComments(
    referenceId: string,
    pastedText?: string,
  ): Promise<{ analysis: CommentAnalysis; stored: boolean }> {
    const reference = this.radar.get(referenceId);
    const text = pastedText?.trim() ?? '';
    if (text.length === 0) {
      throw new MediaDeskError(
        'ERR_INVALID_ARGUMENT',
        '请粘贴评论区文案后再分析（平台评论需用户自行复制，绝不绕过反爬）。',
      );
    }
    const sampleCount = Math.min(
      500,
      text.split(/\r?\n/).filter((line) => line.trim().length > 0).length,
    );
    const analysis = await completeStructuredJson({
      models: this.models,
      schema: CommentAnalysisSchema,
      systemPrompt: COMMENT_ANALYSIS_SYSTEM_PROMPT,
      userPrompt: `作品：${reference.title}\n评论样本（${sampleCount} 条）：\n${text.slice(0, 8000)}`,
      kind: 'chat',
      maxTokens: 3000,
    });
    this.db
      .prepare('UPDATE references_items SET comment_analysis_json = ?, updated_at = ? WHERE id = ?')
      .run(JSON.stringify(analysis), nowIso(), referenceId);
    return { analysis, stored: true };
  }

  exportMarkdown(referenceId: string): { markdown: string; title: string } {
    const { reference, report } = this.getReport(referenceId);
    return {
      markdown: breakdownToMarkdown({ report, title: reference.title, url: reference.url }),
      title: reference.title,
    };
  }

  async sendToCopy(referenceId: string): Promise<{ projectId: string }> {
    const { reference, report } = this.getReport(referenceId);
    const project = await this.projects.create({
      title: report.readyToShoot.recommendedTitle.slice(0, 60),
      goal: '基于深度拆解新逐字稿开拍',
      platform: reference.platform === 'wechat' ? 'douyin' : reference.platform,
      originMode: 'breakdown',
      copyStep: 'rewrite',
    });
    const content = [
      `# ${report.readyToShoot.recommendedTitle}`,
      '',
      ...report.readyToShoot.segments.map(
        (segment) =>
          `## ${segment.no} ${segment.name}（${segment.timeRange}）\n${segment.directorCue}\n\n${segment.spokenText}`,
      ),
    ].join('\n\n');
    await this.projects.saveScript(project.id, {
      content,
      origin: 'ai',
      label: '深度拆解新逐字稿',
      forceSnapshot: true,
    });
    return { projectId: project.id };
  }
}

function referenceAccountId(reference: ReferenceItem): string | null {
  void reference;
  return null;
}
