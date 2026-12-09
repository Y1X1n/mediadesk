import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { fauxAssistantMessage, fauxProvider } from '@earendil-works/pi-ai/providers/faux';
import {
  scanLocalCompliance,
  applyReplacementsDescending,
  resolveOverlaps,
  renderCardSlideHtml,
  CARD_THEMES,
  createEngine,
  type MediaDeskEngine,
  type CardSlide,
} from '../src/index.js';

let root: string;
let engine: MediaDeskEngine;
let faux: ReturnType<typeof fauxProvider>;

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'mediadesk-w4-'));
  engine = createEngine({
    workspaceRoot: root,
    credentialPersistence: { load: async () => null, save: async () => undefined },
  });
  await engine.init();
  faux = fauxProvider();
  engine.models.models.setProvider(faux.provider);
  const model = faux.getModel();
  engine.models.setConfig({
    chat: { provider: faux.provider.id, id: model.id },
    utility: { provider: faux.provider.id, id: model.id },
    image: null,
  });
});
afterAll(async () => {
  engine.close();
  await rm(root, { recursive: true, force: true });
});

test('合规扫描区间、重叠消除与倒序替换防偏移', () => {
  const text = '全网最低，加微信领取，绝对是躺赚，包治百病。';
  const hits = scanLocalCompliance(text, ['领取']);
  expect(hits.some((hit) => hit.matchedText === '全网最低')).toBe(true);
  expect(hits.some((hit) => hit.matchedText === '加微信')).toBe(true);
  expect(hits.some((hit) => hit.category === 'account_taboo')).toBe(true);
  for (const hit of hits) {
    expect(text.slice(hit.start, hit.end)).toBe(hit.matchedText);
  }
  const overlapping = resolveOverlaps([
    {
      id: 'a',
      start: 0,
      end: 4,
      matchedText: '全网最低',
      category: 'extreme',
      severity: 'high',
      reason: '',
      safeReplacement: 'A',
      source: 'local',
    },
    {
      id: 'b',
      start: 1,
      end: 3,
      matchedText: '网最',
      category: 'extreme',
      severity: 'high',
      reason: '',
      safeReplacement: 'B',
      source: 'local',
    },
  ]);
  expect(overlapping).toHaveLength(1);
  const replaced = applyReplacementsDescending('0123456789', [
    { start: 2, end: 4, safeReplacement: 'XX' },
    { start: 6, end: 8, safeReplacement: 'YY' },
  ]);
  expect(replaced).toBe('01XX45YY89');
});

test('5 维爆款打分覆盖 estimatedSec 并持久化', async () => {
  const project = await engine.projects.create({ title: '打分测试' });
  await engine.projects.saveScript(project.id, {
    content: '这是一段用于打分的口播文案，长度足够触发估算。',
    origin: 'human',
    forceSnapshot: true,
  });
  faux.setResponses([
    fauxAssistantMessage(
      JSON.stringify({
        totalScore: 72,
        gradeLabel: '潜力爆款',
        estimatedSec: 999,
        dimensions: {
          hookPower: { score: 70, comment: '钩子尚可' },
          infoDensity: { score: 68, comment: '密度一般' },
          emotionArc: { score: 75, comment: '有起伏' },
          oralFluency: { score: 80, comment: '口语顺' },
          conversionCta: { score: 65, comment: '转化偏弱' },
        },
        actionableFixes: [
          { dimension: 'hookPower', issue: '开头偏平', suggestion: '加反常识问题' },
          { dimension: 'conversionCta', issue: '缺少互动', suggestion: '结尾加提问' },
        ],
      }),
    ),
  ]);
  const score = await engine.viral.scoreViral(project.id);
  expect(score.totalScore).toBe(72);
  expect(score.estimatedSec).not.toBe(999);
  expect(score.estimatedSec).toBe(
    Math.max(
      1,
      Math.round(
        [...'这是一段用于打分的口播文案，长度足够触发估算。'.replace(/[\s\p{P}\p{S}]/gu, '')]
          .length / 3.8,
      ),
    ),
  );
  const state = engine.viral.getState(project.id);
  expect(state.step).toBe('score');
  expect(state.viralScore?.totalScore).toBe(72);
});

test('3:4 模板像素一致渲染 + AI 拆卡首封面末总结', async () => {
  const html = renderCardSlideHtml(
    {
      id: 's1',
      index: 1,
      kind: 'cover',
      kicker: 'COVER',
      heading: '<测试>',
      body: '正文',
      bullets: [],
      highlightBox: '',
      footnote: '角注',
    },
    'warm_spark',
    4,
  );
  expect(html).toContain('width:540px');
  expect(html).toContain('height:720px');
  expect(html).toContain(CARD_THEMES.warm_spark.accent);
  expect(html).toContain('&lt;测试&gt;');
  expect(html).not.toContain('<测试>');

  const deck = engine.cards.createDeck({ title: '拆卡测试' });
  const makeSlide = (kind: string, heading: string): Record<string, unknown> => ({
    kind,
    kicker: 'K',
    heading,
    body: '正文内容',
    bullets: ['要点一', '要点二'],
    highlightBox: '高亮',
    footnote: '注',
  });
  faux.setResponses([
    fauxAssistantMessage(
      JSON.stringify({
        slides: [
          makeSlide('step', '第一张'),
          makeSlide('step', '第二张'),
          makeSlide('step', '第三张'),
          makeSlide('step', '第四张'),
        ],
      }),
    ),
  ]);
  const generated = await engine.cards.generateSlides(
    deck.id,
    '这是一段足够长的源稿，用于测试 AI 拆成四张卡片。',
    4,
  );
  expect(generated.slides).toHaveLength(4);
  expect(generated.slides[0]?.kind).toBe('cover');
  expect(generated.slides[3]?.kind).toBe('summary');
  expect(engine.cards.exportMarkdown(deck.id)).toContain('## P01');
  const custom = engine.cards.updateDeck(deck.id, {
    slides: [
      {
        kind: 'cover',
        heading: '自定义封面',
        kicker: '',
        body: '',
        bullets: [],
        highlightBox: '',
        footnote: '',
      },
    ] as CardSlide[],
  });
  expect(custom.slides).toHaveLength(1);
  expect(custom.slides[0]?.heading).toBe('自定义封面');
});
