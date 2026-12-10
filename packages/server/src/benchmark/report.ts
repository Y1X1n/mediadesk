import { z } from 'zod';
import type { CopyFramework } from '../frameworks/schema.js';
import type { Creator } from '../creators/service.js';
import type { ComparisonMatrix } from './types.js';

export const ComparisonReportSchema = z.object({
  commonPatterns: z.array(z.string().min(8)).min(3).max(6),
  eachCreatorEdge: z
    .array(
      z.object({
        creatorId: z.string().min(1),
        name: z.string().min(1),
        moat: z.string().min(10),
        copyable: z.array(z.string().min(4)).min(1).max(4),
        notCopyable: z.array(z.string().min(4)).min(1).max(4),
      }),
    )
    .min(2)
    .max(5),
  blueOceanGaps: z
    .array(
      z.object({
        gap: z.string().min(10),
        evidence: z.string().min(10),
        angle: z.string().min(6),
      }),
    )
    .min(3)
    .max(5),
  actionableTopics: z
    .array(
      z.object({
        title: z.string().min(6).max(60),
        angle: z.string().min(6).max(80),
        whyItWorks: z.string().min(10),
        frameworkId: z.string().min(1),
        factHints: z.array(z.string().min(2)).min(2).max(5),
      }),
    )
    .length(5),
});

export type ComparisonReport = z.infer<typeof ComparisonReportSchema>;

export function buildComparisonPrompt(input: {
  creators: Creator[];
  matrix: ComparisonMatrix;
  topWorks: Array<{ creatorName: string; titles: string[] }>;
  frameworks: CopyFramework[];
  accountPersona: string;
}): { systemPrompt: string; userPrompt: string } {
  const frameworkLines = input.frameworks
    .map(
      (framework) =>
        `- ${framework.id}｜${framework.name}｜${framework.category}｜${framework.summary.slice(0, 80)}`,
    )
    .join('\n');
  return {
    systemPrompt: [
      '你是 MediaDesk 的编导赛道分析师。你只根据给定的真实矩阵与作品标题做判断，绝不编造粉丝数、播放量或案例。',
      '输出严格 JSON，结构如下：',
      '{"commonPatterns":[""],"eachCreatorEdge":[{"creatorId":"","name":"","moat":"","copyable":[""],"notCopyable":[""]}],"blueOceanGaps":[{"gap":"","evidence":"","angle":""}],"actionableTopics":[{"title":"","angle":"","whyItWorks":"","frameworkId":"","factHints":[""]}]}',
      '要求：',
      '- commonPatterns 3-6 条，写该赛道共性爆款规律（标题结构、钩子模式、内容形式），每条必须能对应矩阵或作品标题。',
      '- eachCreatorEdge 必须覆盖每个对标号，指出独特护城河、可抄点、不可抄点。',
      '- blueOceanGaps 3-5 个，必须是矩阵中尚未被满足的内容空白，并说明证据与差异化切口。',
      '- actionableTopics 必须正好 5 条，结合我方账号人设给出可直接开拍的差异化选题；每条必须从下方本地框架库中选择最匹配的 frameworkId（只能使用列出的 ID）。',
      '- factHints 是编导开拍前必须补充的真实事实（2-5 条），不能是空话。',
      '- 禁止泛泛而谈“多做优质内容”“加强互动”；所有结论要具体、可验证、可执行。',
      `本地文案框架库（只能从中选 frameworkId）：\n${frameworkLines}`,
      `我方账号人设：\n${input.accountPersona}`,
    ].join('\n\n'),
    userPrompt: [
      '对标量化矩阵（确定性计算，缺失值为 null）：',
      JSON.stringify(input.matrix, null, 2),
      '',
      '各账号 Top 作品标题样本：',
      input.topWorks
        .map(
          (entry) =>
            `${entry.creatorName}：\n${entry.titles.map((title) => `  - ${title}`).join('\n')}`,
        )
        .join('\n'),
      '',
      `对标号基础资料：\n${input.creators
        .map(
          (creator) =>
            `- ${creator.name}（${creator.platform}，粉丝 ${creator.followers ?? '未知'}，简介：${creator.bio || '未填写'}）`,
        )
        .join('\n')}`,
    ].join('\n'),
  };
}
