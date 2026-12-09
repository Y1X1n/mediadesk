import { z } from 'zod';

export const BreakdownStageColorSchema = z.enum([
  '#f97316',
  '#a855f7',
  '#3b82f6',
  '#ef4444',
  '#10b981',
]);

export const DeepBreakdownReportSchema = z.object({
  coreConclusion: z.object({
    viralMechanism: z.string().min(10),
    bestActionsToCopy: z.string().min(10),
    forbiddenBoundaries: z.string().min(10),
    transcriptSourceLabel: z.string().min(2),
  }),
  quantitative: z.object({
    totalChars: z.number().int().nonnegative(),
    durationSec: z.number().int().positive(),
    durationLabel: z.string(),
    speechRateCharsPerSec: z.number().positive(),
    sentenceCount: z.number().int().positive(),
    avgCharsPerSentence: z.number().int().positive(),
    isDurationEstimated: z.boolean(),
    basisNote: z.string(),
  }),
  copyArchitecture: z.object({
    archetypeTag: z.string(),
    flowChainText: z.string(),
    overview: z.string(),
    openingHook: z.object({
      hookType: z.string(),
      quote: z.string(),
      analysis: z.string(),
      catalogExpectation: z.string(),
    }),
    transitions: z.object({
      techniqueTag: z.string(),
      items: z
        .array(
          z.object({
            fromTo: z.string(),
            sentence: z.string(),
            whyItWorks: z.string(),
          }),
        )
        .min(2),
    }),
    metaphorsAndCases: z.object({
      styleTag: z.string(),
      mainMetaphor: z.string(),
      runningExample: z.string(),
      teasingBoundary: z.string(),
      goldenQuotes: z.array(z.string()).min(1),
    }),
    toneAndCompliance: z.object({
      toneFingerprint: z.string(),
      concreteNumbers: z.array(z.string()),
      complianceRisks: z.array(z.string()).min(1),
    }),
  }),
  stages: z
    .array(
      z.object({
        id: z.string(),
        rangeLabel: z.string(),
        pct: z.number().int().min(5).max(60),
        name: z.string(),
        kind: z.string(),
        roleTag: z.enum(['hook', 'body', 'cta']),
        color: BreakdownStageColorSchema,
        purpose: z.string(),
        transcriptSegment: z.string().min(10),
        timeMarks: z.array(z.object({ time: z.string(), note: z.string() })).min(1),
        reusableStructureTip: z.string(),
      }),
    )
    .min(3)
    .max(6),
  visualAndShots: z.object({
    formatSummary: z.string(),
    pacingAdvice: z.string(),
    subtitleAndAudioRule: z.string(),
    shots: z
      .array(z.object({ title: z.string(), timeRange: z.string(), visualSpec: z.string() }))
      .min(3),
  }),
  fillBlankTemplate: z.object({
    templateName: z.string(),
    steps: z
      .array(
        z.object({
          stepName: z.string(),
          secRange: z.string(),
          patternWithSlots: z.string(),
          functionNote: z.string(),
        }),
      )
      .min(3),
    hardConstraints: z.array(z.string()).min(2),
  }),
  differentiation: z.object({
    boundAccountName: z.string().nullable(),
    upgradeActions: z.array(z.string()).min(2),
    structureNodes: z.array(z.string()).min(3).max(6),
    shootingPlaybooks: z
      .array(
        z.object({
          label: z.string(),
          suitableScene: z.string(),
          howToShoot: z.string(),
          hookAndConversion: z.string(),
        }),
      )
      .length(3),
  }),
  readyToShoot: z.object({
    recommendedTitle: z.string(),
    customProductPrompt: z.string().nullable(),
    totalChars: z.number().int().positive(),
    estimatedDurationLabel: z.string(),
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
  }),
});

export type DeepBreakdownReport = z.infer<typeof DeepBreakdownReportSchema>;

export const CommentAnalysisSchema = z.object({
  sampleCount: z.number().int().positive(),
  painPoints: z
    .array(
      z.object({
        keyword: z.string(),
        frequencyHint: z.string(),
        representativeQuote: z.string(),
        angleOpportunity: z.string(),
      }),
    )
    .min(2),
  unansweredQuestions: z
    .array(
      z.object({
        question: z.string(),
        audienceIntent: z.string(),
        suggestedVideoTitle: z.string(),
      }),
    )
    .min(1),
  controversies: z.array(z.string()),
  recommendedTopics: z
    .array(
      z.object({
        title: z.string(),
        hook: z.string(),
        whyItWorks: z.string(),
      }),
    )
    .length(3),
});

export type CommentAnalysis = z.infer<typeof CommentAnalysisSchema>;

/** 有效汉字/字母数字计数（去空白与标点）。 */
export function countEffectiveChars(text: string): number {
  return [...text.replace(/[\s\p{P}\p{S}]/gu, '')].length;
}

export function sentenceCountOf(text: string): number {
  return text
    .split(/[。！？!?;\n]+/)
    .map((part) => part.trim())
    .filter((part) => part.length > 0).length;
}

export function formatDurationLabel(seconds: number): string {
  const padded = Math.max(0, Math.round(seconds));
  return `${String(Math.floor(padded / 60)).padStart(2, '0')}:${String(padded % 60).padStart(2, '0')}`;
}

export function computeQuantitative(
  transcript: string,
  durationSec?: number | null,
): DeepBreakdownReport['quantitative'] {
  const totalChars = countEffectiveChars(transcript);
  const sentences = Math.max(1, sentenceCountOf(transcript));
  const avgCharsPerSentence = Math.max(1, Math.round(totalChars / sentences));
  const hasRealDuration =
    durationSec !== undefined &&
    durationSec !== null &&
    Number.isFinite(durationSec) &&
    durationSec > 0;
  const resolvedDuration = hasRealDuration
    ? Math.max(10, Math.round(durationSec as number))
    : Math.max(10, Math.round(totalChars / 4.2));
  return {
    totalChars,
    durationSec: resolvedDuration,
    durationLabel: formatDurationLabel(resolvedDuration),
    speechRateCharsPerSec: Number((totalChars / resolvedDuration).toFixed(2)) || 0.01,
    sentenceCount: sentences,
    avgCharsPerSentence,
    isDurationEstimated: !hasRealDuration,
    basisNote: hasRealDuration
      ? '时长来自外部真实探测；字数为去除空白与标点后的有效字符实算，不编造帧差与响度。'
      : '未提供真实时长，按中文口播均速 4.2 字/秒估算；字数为有效字符实算，不编造帧差与响度。',
  };
}

/** 将 stages 百分比归一化为合计 100，并把差值补到最大段。 */
export function normalizeStagePcts<T extends { pct: number }>(stages: T[]): T[] {
  if (stages.length === 0) {
    return stages;
  }
  const sum = stages.reduce((total, stage) => total + stage.pct, 0);
  if (sum === 100) {
    return stages;
  }
  const scaled = stages.map((stage) => ({
    ...stage,
    pct: Math.max(5, Math.min(60, Math.round((stage.pct * 100) / Math.max(sum, 1)))),
  }));
  let diff = 100 - scaled.reduce((total, stage) => total + stage.pct, 0);
  for (let iteration = 0; iteration < 200 && diff !== 0; iteration += 1) {
    const index = scaled.reduce((best, stage, i) => (stage.pct > scaled[best].pct ? i : best), 0);
    const target = scaled[index];
    if (target === undefined) break;
    const step = diff > 0 ? 1 : -1;
    const next = target.pct + step;
    if (next < 5 || next > 60) break;
    target.pct = next;
    diff -= step;
  }
  return scaled;
}

export interface BreakdownMarkdownInput {
  report: DeepBreakdownReport;
  title: string;
  url?: string | null;
}

export function breakdownToMarkdown(input: BreakdownMarkdownInput): string {
  const { report } = input;
  const lines: string[] = [];
  lines.push(`# 视频深度拆解：${input.title}`);
  if (input.url !== undefined && input.url !== null) {
    lines.push(`\n原文：${input.url}`);
  }
  lines.push('\n## 一、核心结论');
  lines.push(`- 爆款机制：${report.coreConclusion.viralMechanism}`);
  lines.push(`- 最值得抄：${report.coreConclusion.bestActionsToCopy}`);
  lines.push(`- 合规边界：${report.coreConclusion.forbiddenBoundaries}`);
  lines.push(`- 逐字稿来源：${report.coreConclusion.transcriptSourceLabel}`);
  lines.push('\n## 二、量化基本面');
  lines.push(`- 有效字符：${report.quantitative.totalChars}`);
  lines.push(
    `- 时长：${report.quantitative.durationLabel}${report.quantitative.isDurationEstimated ? '（估算）' : '（实测）'}`,
  );
  lines.push(`- 语速：${report.quantitative.speechRateCharsPerSec} 字/秒`);
  lines.push(
    `- 句数：${report.quantitative.sentenceCount}，平均 ${report.quantitative.avgCharsPerSentence} 字/句`,
  );
  lines.push(`- 依据：${report.quantitative.basisNote}`);
  lines.push('\n## 三、文案架构');
  lines.push(`- 类型：${report.copyArchitecture.archetypeTag}`);
  lines.push(`- 结构链：${report.copyArchitecture.flowChainText}`);
  lines.push(`- 钩子：${report.copyArchitecture.openingHook.quote}`);
  report.stages.forEach((stage) => {
    lines.push(`\n## 四、段落 ${stage.id}（${stage.rangeLabel} · ${stage.pct}%）`);
    lines.push(`- ${stage.name} / ${stage.kind} / ${stage.roleTag}`);
    lines.push(stage.transcriptSegment);
  });
  lines.push('\n## 五、视觉与拍摄');
  lines.push(report.visualAndShots.formatSummary);
  report.visualAndShots.shots.forEach((shot) => {
    lines.push(`- ${shot.timeRange} ${shot.title}：${shot.visualSpec}`);
  });
  lines.push('\n## 六、填空模板');
  report.fillBlankTemplate.steps.forEach((step) => {
    lines.push(`- ${step.secRange} ${step.stepName}：${step.patternWithSlots}`);
  });
  lines.push('\n## 七、差异化升级');
  report.differentiation.upgradeActions.forEach((action) => lines.push(`- ${action}`));
  lines.push('\n## 八、直接开拍新逐字稿');
  lines.push(`标题：${report.readyToShoot.recommendedTitle}`);
  report.readyToShoot.segments.forEach((segment) => {
    lines.push(
      `\n### ${segment.no} ${segment.name}（${segment.timeRange} · ${segment.charCount} 字）`,
    );
    lines.push(`镜头：${segment.directorCue}`);
    lines.push(segment.spokenText);
  });
  return lines.join('\n');
}
