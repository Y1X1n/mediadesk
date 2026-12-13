import test from 'node:test';
import assert from 'node:assert/strict';
import { fileTitle, spokenText, reportMarkdown } from '../src/lib/videoReport.ts';

const draft = {
  customProductPrompt: '本地示例',
  segments: [
    {name: '开场', spokenText: '改写第一句。', directorCue: '近景'},
    {name: '收尾', spokenText: '改写最后一句。', directorCue: ''},
  ],
};

test('project transfer, clipboard and prompter share the selected draft', () => {
  assert.equal(spokenText(draft), '改写第一句。\n改写最后一句。');
  assert.equal(spokenText(draft, true), '近景\n改写第一句。\n\n改写最后一句。');
  assert.equal(spokenText(undefined), '');
  assert.equal(spokenText({segments: [...draft.segments, {spokenText: '  '}]}), '');
  assert.equal(fileTitle('原稿<>:"/\\|?*'), '原稿_________');
  assert.equal(fileTitle(' '), '视频拆解');
});

test('all chapters, original stages and selected rewrite export as literal text', () => {
  const report = {
    coreConclusion: { transcriptSourceLabel: '示例', viralMechanism: '![](https://example.invalid)', bestActionsToCopy: '', forbiddenBoundaries: '' },
    quantitative: { totalChars: 8, sentenceCount: 2, durationLabel: '约 5 秒', speechRateCharsPerSec: 5, basisNote: '估算' },
    copyArchitecture: { flowChainText: '', openingHook: { quote: '', analysis: '' }, transitions: {items: []}, metaphorsAndCases: {goldenQuotes: []} },
    stages: ['第一段原文', '末段原文'].map((transcriptSegment) => ({
      name: '主体', rangeLabel: '00:00', pct: 50, purpose: '', reusableStructureTip: '', transcriptSegment,
    })),
    visualAndShots: { formatSummary: '', pacingAdvice: '', shots: [] },
    fillBlankTemplate: {steps: []},
    differentiation: {structureNodes: [], upgradeActions: []},
  };
  const text = reportMarkdown('合成标题\n## 不是章节', '', report, draft);
  assert.equal(text.match(/^## /gm).length, 8);
  assert.match(text, /第一段原文[\s\S]*末段原文[\s\S]*改写稿[\s\S]*改写最后一句。/);
  assert.ok(!text.includes('![]('));
  assert.ok(!text.includes(draft.customProductPrompt));
});
