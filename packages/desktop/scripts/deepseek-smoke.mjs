import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createEngine } from '@mediadesk/engine';

const key = process.env.DEEPSEEK_KEY ?? '';
if (key.trim().length === 0) {
  throw new Error('DEEPSEEK_KEY 缺失');
}
const repoRoot = fileURLToPath(new URL('../../..', import.meta.url));
const evidenceDir = join(repoRoot, 'docs', 'evidence', 'v5.0', 'wave3');

const transcript = `冬天一到，很多开店的朋友就开始焦虑：街上人少了，店里更冷清。但你有没有想过，问题真的只是天气吗？
我跑了三家店，发现生意好的那家，门口永远有一盏暖光灯，玻璃上贴着当天现做的小黑板；第二家把试吃台从后厨搬到了门口，路过的人先尝一口再走；第三家最狠，晚上八点以后把套餐价打到白天的一半，专门接附近下班的人。
这三件事听起来都不高级，但它们解决的是同一个问题：让路过的人有理由停下来。停下来的时间越长，进店的概率越高。
你先别急着装修、投广告。今天回去就做第一件：把门口那盏灯换暖色，再写一块小黑板，只写今天最想卖的那一样东西。坚持七天，每天记录进店人数和成交数，一周后你再看数据。
如果有效，再把试吃台搬出去；如果没效果，评论区告诉我你的城市和品类，我帮你看看到底卡在哪一步。`;

const root = await mkdtemp(join(tmpdir(), 'mediadesk-real-'));
const engine = createEngine({
  workspaceRoot: root,
  credentialPersistence: {
    load: async () => ({ deepseek: { type: 'api_key', key } }),
    save: async () => undefined,
  },
});
await engine.init();
const chat = { provider: 'deepseek', id: 'deepseek-chat' };
engine.models.setConfig({ chat, utility: chat, image: null });

const mask = (value) => `${value.slice(0, 3)}****${value.slice(-4)}`;
const report = {
  keyMasked: mask(key),
  startedAt: new Date().toISOString(),
  connection: null,
  breakdown: null,
  rewrite: null,
  comments: null,
};

try {
  const test = await engine.models.testConnection(chat);
  report.connection = {
    ok: true,
    latencyMs: test.latencyMs,
    model: test.model,
    sample: test.sample,
  };

  const started = Date.now();
  const breakdown = await engine.deepReport.runDeepBreakdown({
    text: transcript,
    title: '冬季门店引流真实冒烟',
  });
  const pctSum = breakdown.report.stages.reduce((sum, stage) => sum + stage.pct, 0);
  report.breakdown = {
    referenceId: breakdown.referenceId,
    latencyMs: Date.now() - started,
    totalChars: breakdown.report.quantitative.totalChars,
    durationLabel: breakdown.report.quantitative.durationLabel,
    isDurationEstimated: breakdown.report.quantitative.isDurationEstimated,
    stageCount: breakdown.report.stages.length,
    pctSum,
    structureNodes: breakdown.report.differentiation.structureNodes.length,
    segments: breakdown.report.readyToShoot.segments.length,
    recommendedTitle: breakdown.report.readyToShoot.recommendedTitle,
    mechanism: breakdown.report.coreConclusion.viralMechanism.slice(0, 120),
  };

  const rewriteStarted = Date.now();
  const rewritten = await engine.deepReport.rewriteForProduct(
    breakdown.referenceId,
    '同城私房烘焙店，主打现烤可颂与生日蛋糕，希望引流到店',
  );
  report.rewrite = {
    latencyMs: Date.now() - rewriteStarted,
    customProductPrompt: rewritten.readyToShoot.customProductPrompt,
    segments: rewritten.readyToShoot.segments.length,
    title: rewritten.readyToShoot.recommendedTitle,
    firstSpokenText: rewritten.readyToShoot.segments[0]?.spokenText.slice(0, 120) ?? '',
  };

  const commentsStarted = Date.now();
  const comments = await engine.deepReport.analyzeComments(
    breakdown.referenceId,
    [
      '太贵了吧，普通人吃不起',
      '这个灯我们这城管不让装',
      '能不能出一期外卖怎么设置满减',
      '我家也是餐饮，冬天真的没人',
      '说了半天还是要投广告',
      '试吃台放门口不会被偷吗',
    ].join('\n'),
  );
  report.comments = {
    latencyMs: Date.now() - commentsStarted,
    sampleCount: comments.analysis.sampleCount,
    painPoints: comments.analysis.painPoints.map((item) => item.keyword),
    questions: comments.analysis.unansweredQuestions.map((item) => item.question),
    topics: comments.analysis.recommendedTopics.map((item) => item.title),
  };
  report.ok = true;
} catch (error) {
  report.ok = false;
  report.error = {
    name: error instanceof Error ? error.name : 'unknown',
    message: error instanceof Error ? error.message : String(error),
    code: typeof error === 'object' && error !== null && 'code' in error ? error.code : undefined,
  };
} finally {
  await writeFile(join(evidenceDir, 'real-smoke.json'), `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify(report));
  engine.close();
  await rm(root, { recursive: true, force: true });
}
