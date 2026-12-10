import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { fauxAssistantMessage, fauxProvider } from '@earendil-works/pi-ai/providers/faux';
import {
  computeQuantitative,
  countEffectiveChars,
  normalizeStagePcts,
  DeepBreakdownReportSchema,
  createEngine,
  type MediaDeskEngine,
  type DeepBreakdownReport,
} from '../src/index.js';

let root: string;
let engine: MediaDeskEngine;
let faux: ReturnType<typeof fauxProvider>;
const transcript =
  '冬天门店没客流，问题不在天气。第一做门口暖光，第二做试吃台，第三做晚间套餐。先做第一条，一周后看数据。';

function reportFixture(): DeepBreakdownReport {
  return {
    coreConclusion: {
      viralMechanism: '反差痛点加清单实操驱动收藏',
      bestActionsToCopy: '开头直接点痛点然后给三步动作',
      forbiddenBoundaries: '不能承诺确定引流效果',
      transcriptSourceLabel: '手工逐字稿',
    },
    quantitative: {
      totalChars: 1,
      durationSec: 1,
      durationLabel: '00:01',
      speechRateCharsPerSec: 1,
      sentenceCount: 1,
      avgCharsPerSentence: 1,
      isDurationEstimated: true,
      basisNote: '',
    },
    copyArchitecture: {
      archetypeTag: '痛点实操型',
      flowChainText: '痛点→三步动作→复盘',
      overview: '结构清晰',
      openingHook: {
        hookType: '反差痛点钩',
        quote: '问题不在天气',
        analysis: '反常识',
        catalogExpectation: '期待解法',
      },
      transitions: {
        techniqueTag: '追问',
        items: [
          { fromTo: '痛点→动作', sentence: '第一做门口暖光', whyItWorks: '给出行动' },
          { fromTo: '动作→复盘', sentence: '一周后看数据', whyItWorks: '形成闭环' },
        ],
      },
      metaphorsAndCases: {
        styleTag: '生活化',
        mainMetaphor: '门口三件事',
        runningExample: '火锅店',
        teasingBoundary: '不夸大',
        goldenQuotes: ['问题不在天气'],
      },
      toneAndCompliance: {
        toneFingerprint: '老板口吻',
        concreteNumbers: ['三'],
        complianceRisks: ['避免绝对化承诺'],
      },
    },
    stages: [
      {
        id: 'stage-1',
        rangeLabel: '00:00-00:05',
        pct: 10,
        name: '开场钩子',
        kind: '反差痛点钩',
        roleTag: 'hook',
        color: '#f97316',
        purpose: '抓注意力',
        transcriptSegment: '冬天门店没客流，问题不在天气。',
        timeMarks: [{ time: '00:00', note: '钩子' }],
        reusableStructureTip: '前3秒反常识',
      },
      {
        id: 'stage-2',
        rangeLabel: '00:05-00:15',
        pct: 20,
        name: '三步动作',
        kind: '清单',
        roleTag: 'body',
        color: '#3b82f6',
        purpose: '给方法',
        transcriptSegment: '第一做门口暖光，第二做试吃台，第三做晚间套餐。',
        timeMarks: [{ time: '00:05', note: '动作' }],
        reusableStructureTip: '数字清单',
      },
      {
        id: 'stage-3',
        rangeLabel: '00:15-00:25',
        pct: 30,
        name: '收尾转化',
        kind: '复盘',
        roleTag: 'cta',
        color: '#10b981',
        purpose: '引导行动',
        transcriptSegment: '先做第一条，一周后看数据，评论区聊聊你的店。',
        timeMarks: [{ time: '00:15', note: '收尾' }],
        reusableStructureTip: '行动号召',
      },
    ],
    visualAndShots: {
      formatSummary: '真人口播',
      pacingAdvice: '前快后慢',
      subtitleAndAudioRule: '大字幕',
      shots: [
        { title: '正面口播', timeRange: '00:00-00:05', visualSpec: '中景' },
        { title: '门口暖光', timeRange: '00:05-00:15', visualSpec: '特写' },
        { title: '收尾', timeRange: '00:15-00:25', visualSpec: '中景' },
      ],
    },
    fillBlankTemplate: {
      templateName: '门店引流模板',
      steps: [
        {
          stepName: '钩子',
          secRange: '0-3s',
          patternWithSlots: '{痛点场景}问题不在{归因}',
          functionNote: '抓注意力',
        },
        {
          stepName: '动作',
          secRange: '3-15s',
          patternWithSlots: '{数量}做{动作}',
          functionNote: '给方法',
        },
        {
          stepName: '收尾',
          secRange: '15-25s',
          patternWithSlots: '{行动}一周后看{指标}',
          functionNote: '引导',
        },
      ],
      hardConstraints: ['不承诺效果', '数字真实'],
    },
    differentiation: {
      boundAccountName: null,
      upgradeActions: ['加老板人设', '加真实数据'],
      structureNodes: ['反差钩子', '三步动作', '行动收尾'],
      shootingPlaybooks: [
        {
          label: '拍法 1',
          suitableScene: '门店',
          howToShoot: '手持',
          hookAndConversion: '开场痛点',
        },
        {
          label: '拍法 2',
          suitableScene: '后厨',
          howToShoot: '固定机位',
          hookAndConversion: '产品特写',
        },
        {
          label: '拍法 3',
          suitableScene: '街头',
          howToShoot: '跟拍',
          hookAndConversion: '路人提问',
        },
      ],
    },
    readyToShoot: {
      recommendedTitle: '冬天门店没客流？先做这三件事',
      customProductPrompt: null,
      totalChars: 60,
      estimatedDurationLabel: '00:20',
      segments: [
        {
          no: '01',
          name: '反差钩子',
          timeRange: '0-3s',
          charCount: 10,
          directorCue: '中景正面',
          spokenText: '冬天门店没客流，问题真不在天气。',
        },
        {
          no: '02',
          name: '三步动作',
          timeRange: '3-15s',
          charCount: 30,
          directorCue: '特写切换',
          spokenText: '第一做门口暖光，第二做试吃台，第三做晚间套餐。',
        },
        {
          no: '03',
          name: '行动收尾',
          timeRange: '15-25s',
          charCount: 20,
          directorCue: '拉远收尾',
          spokenText: '先做第一条，一周后看数据，评论区聊聊你的店。',
        },
      ],
    },
  };
}

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'mediadesk-w3-'));
  engine = createEngine({
    workspaceRoot: root,
    credentialPersistence: { load: async () => null, save: async () => undefined },
  });
  await engine.init();
  faux = fauxProvider();
  engine.models.models.setProvider(faux.provider);
});
afterAll(async () => {
  engine.close();
  await rm(root, { recursive: true, force: true });
});

test('确定性量化与比例尺归一化恰好 100%', () => {
  const q = computeQuantitative(transcript, null);
  expect(q.totalChars).toBe(countEffectiveChars(transcript));
  expect(q.isDurationEstimated).toBe(true);
  expect(q.durationSec).toBe(Math.max(10, Math.round(q.totalChars / 4.2)));
  const normalized = normalizeStagePcts(reportFixture().stages);
  expect(normalized.reduce((sum, stage) => sum + stage.pct, 0)).toBe(100);
  expect(normalized.every((stage) => stage.pct >= 5 && stage.pct <= 60)).toBe(true);
});

test('8 章节报告强制实算量化、落库并可导出 Markdown/建文案项目', async () => {
  faux.setResponses([fauxAssistantMessage(JSON.stringify(reportFixture()))]);
  const result = await engine.deepReport.runDeepBreakdown({ text: transcript, title: '拆解测试' });
  expect(result.report.quantitative.totalChars).toBe(countEffectiveChars(transcript));
  expect(result.report.stages.reduce((sum, stage) => sum + stage.pct, 0)).toBe(100);
  const stored = engine.deepReport.getReport(result.referenceId);
  expect(stored.report.differentiation.structureNodes).toHaveLength(
    stored.report.readyToShoot.segments.length,
  );
  const md = engine.deepReport.exportMarkdown(result.referenceId).markdown;
  expect(md).toContain('## 八、直接开拍新逐字稿');
  const copy = await engine.deepReport.sendToCopy(result.referenceId);
  const script = await engine.projects.readScript(copy.projectId);
  expect(script.content).toContain('冬天门店没客流');
});

test('按产品重写段数与结构节点一致，评论分析 Schema 校验', async () => {
  const seeded = engine.radar.importText({ title: '评论测试', text: transcript });
  engine.db
    .prepare('UPDATE references_items SET deep_breakdown_json = ? WHERE id = ?')
    .run(JSON.stringify(reportFixture()), seeded.id);
  faux.setResponses([
    fauxAssistantMessage(
      JSON.stringify({
        recommendedTitle: '烘焙店引流三件事',
        customProductPrompt: '同城私房烘焙店',
        segments: reportFixture().readyToShoot.segments.map((segment) => ({
          ...segment,
          spokenText: `${segment.spokenText}（烘焙店版）`,
        })),
      }),
    ),
  ]);
  const rewritten = await engine.deepReport.rewriteForProduct(seeded.id, '同城私房烘焙店');
  expect(rewritten.readyToShoot.customProductPrompt).toBe('同城私房烘焙店');
  expect(rewritten.readyToShoot.segments).toHaveLength(3);

  faux.setResponses([
    fauxAssistantMessage(
      JSON.stringify({
        sampleCount: 3,
        painPoints: [
          {
            keyword: '贵',
            frequencyHint: '高频',
            representativeQuote: '太贵了',
            angleOpportunity: '做性价比',
          },
          {
            keyword: '远',
            frequencyHint: '中频',
            representativeQuote: '太远',
            angleOpportunity: '做同城',
          },
        ],
        unansweredQuestions: [
          { question: '能不能外卖', audienceIntent: '方便', suggestedVideoTitle: '外卖怎么点' },
        ],
        controversies: ['价格争议'],
        recommendedTopics: [
          { title: 'A', hook: 'h', whyItWorks: 'w' },
          { title: 'B', hook: 'h', whyItWorks: 'w' },
          { title: 'C', hook: 'h', whyItWorks: 'w' },
        ],
      }),
    ),
  ]);
  const comments = await engine.deepReport.analyzeComments(seeded.id, '太贵了\n太远了\n能不能外卖');
  expect(comments.analysis.painPoints).toHaveLength(2);
  expect(comments.stored).toBe(true);

  const collection = engine.topics.createCollection('烘焙选题');
  engine.topics.assignToCollection(seeded.id, collection.id);
  expect(engine.topics.listTopics({ collectionId: collection.id })).toHaveLength(1);
  expect(engine.topics.listTopics({ analysis: 'breakdown' }).length).toBeGreaterThanOrEqual(1);
  expect(DeepBreakdownReportSchema.safeParse(rewritten).success).toBe(true);
});
