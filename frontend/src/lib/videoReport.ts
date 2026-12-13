import type { DeepBreakdownReportDto } from '../shared/types';

type Draft = DeepBreakdownReportDto['readyToShoot'];

export function spokenText(draft: Draft | undefined, withCues = false): string {
  if (!draft?.segments.length || draft.segments.some((part) => !part.spokenText?.trim())) return '';
  return draft.segments
    .map(({ directorCue, spokenText }) => withCues && directorCue ? `${directorCue}\n${spokenText}` : spokenText)
    .join(withCues ? '\n\n' : '\n');
}

export function fileTitle(title: string): string {
  const clean = title.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim();
  return Array.from(clean).slice(0, 40).join('') || '视频拆解';
}

// Export from the complete data, not the filtered DOM. Keep source material
// literal in Markdown readers rather than activating links or embedded HTML.
function literal(value: string): string {
  return value.trim().replace(/\r?\n|\r/g, ' / ').replace(/([\\!#*[\]<>`_{}|~])/g, '\\$1');
}

export function reportMarkdown(title: string, sourceText: string, report: DeepBreakdownReportDto, draft: Draft): string {
  const { coreConclusion: core, quantitative: stats, copyArchitecture: copy, visualAndShots: shots } = report;
  const sections: string[] = [`# ${literal(title)} · 视频深度拆解`];
  const line = (label: string, text: string) => {
    if (text.trim()) sections.push(`**${label}**　${literal(text)}`);
  };
  sections.push('## 一、核心结论');
  line('逐字稿来源', core.transcriptSourceLabel);
  line('爆款机制', core.viralMechanism);
  line('可借鉴', core.bestActionsToCopy);
  line('边界', core.forbiddenBoundaries);
  sections.push('## 二、量化基本面');
  line('原稿', `${stats.totalChars} 字 · ${stats.sentenceCount} 句 · ${stats.durationLabel} · ${stats.speechRateCharsPerSec} 字/秒`);
  line('时长依据', stats.basisNote);
  sections.push('## 三、文案架构与表达机制');
  line('结构', copy.flowChainText);
  line('开场', copy.openingHook.quote);
  line('开场分析', copy.openingHook.analysis);
  copy.transitions.items.forEach((item) => line('转场', [item.fromTo, item.sentence, item.whyItWorks].filter(Boolean).join(' · ')));
  copy.metaphorsAndCases.goldenQuotes.forEach((quote) => line('金句', quote));
  sections.push('## 四、全片逐字稿与节奏比例尺');
  if (!report.stages.length) line('未分段的原稿', sourceText);
  report.stages.forEach((stage, i) => {
    line(`第 ${i + 1} 段`, `${stage.name} · ${stage.rangeLabel} · ${stage.pct}%`);
    line('原文', stage.transcriptSegment);
    line('目的', stage.purpose);
    line('可复用结构', stage.reusableStructureTip);
  });
  sections.push('## 五、视觉构件与拍摄建议');
  line('画面', shots.formatSummary);
  line('节奏', shots.pacingAdvice);
  shots.shots.forEach((shot) => line('镜头', [shot.timeRange, shot.title, shot.visualSpec].join(' · ')));
  sections.push('## 六、可复用填空模板');
  report.fillBlankTemplate.steps.forEach((step, i) =>
    line(`步骤 ${i + 1}`, [step.secRange, step.stepName, step.patternWithSlots, step.functionNote].filter(Boolean).join(' · ')));
  sections.push('## 七、定位差异化与结构链');
  line('结构链', report.differentiation.structureNodes.join(' → '));
  report.differentiation.upgradeActions.forEach((action) => line('建议', action));
  sections.push('## 八、直接开拍 · ' + (draft.customProductPrompt ? '改写稿' : '原稿分段'));
  if (!spokenText(draft)) sections.push('未获取完整的口播段落。');
  else draft.segments.forEach((segment, i) => {
    line(`镜头 ${i + 1}`, [segment.name, segment.directorCue].filter(Boolean).join(' · '));
    line('口播', segment.spokenText);
  });
  return sections.join('\n\n') + '\n';
}
