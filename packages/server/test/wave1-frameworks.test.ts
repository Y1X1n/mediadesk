import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { AccountsService } from '../src/accounts/service.js';
import { DeepBreakdownReportSchema } from '../src/deconstruct/deep-report.js';
import { FrameworksService, normalizePct } from '../src/frameworks/service.js';
import { BUILTIN_FRAMEWORKS } from '../src/frameworks/builtins.js';
import type { ModelRegistry } from '../src/pi/models.js';
import { ProjectsService } from '../src/projects/service.js';
import { RadarService } from '../src/radar/service.js';
import { openDatabase, runMigrations, type Db } from '../src/storage/db.js';
import { Workspace } from '../src/storage/workspace.js';
import type { DeepseekTools } from '../src/integrations/deepseek-tools.js';
import { nowIso } from '../src/infra/errors.js';
import { deepReportFixture } from './fixtures/deep-report.fixture.js';

let root: string;
let db: Db;
let workspace: Workspace;
let projects: ProjectsService;
let accounts: AccountsService;
let frameworks: FrameworksService;

function fakeModels(): ModelRegistry {
  const slotNames = ['3秒反差钩子', '痛点与解法承诺', '单案例全程演示', '边界与避坑', '行动收口'];
  const pcts = [15, 15, 40, 15, 15];
  const versions = [0, 1, 2].map((index) => ({
    label: ['结果先行版', '踩坑复盘版', '反常识版'][index],
    angle: ['先甩结果', '先讲踩坑', '先反常识'][index],
    segments: slotNames.map((name, slotIndex) => ({
      stepNo: slotIndex + 1,
      name,
      pct: pcts[slotIndex],
      spokenText: `这是第${index + 1}版第${slotIndex + 1}段的口播正文，全部使用用户提供的真实事实。`,
    })),
    fullText: `第${index + 1}版完整口播稿。\n\n${slotNames
      .map(
        (name, slotIndex) =>
          `【${name} · ${pcts[slotIndex]}%】这是第${index + 1}版第${slotIndex + 1}段的完整口播正文，严格遵守框架占比，不编造任何数字与案例。`,
      )
      .join('\n\n')}`,
  }));
  const message = {
    role: 'assistant',
    content: [{ type: 'text', text: JSON.stringify({ versions }) }],
    api: 'test',
    provider: 'test',
    model: 'test',
    usage: {
      input: 1,
      output: 1,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 2,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
    stopReason: 'stop',
    timestamp: Date.now(),
  };
  return {
    resolveWithFallback: async () => ({ provider: 'test', id: 'test' }),
    models: { completeSimple: async () => message },
  } as unknown as ModelRegistry;
}

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'mediadesk-frameworks-'));
  workspace = new Workspace(root);
  await workspace.ensureLayout();
  db = openDatabase(join(root, 'mediadesk.db'));
  runMigrations(db);
  accounts = new AccountsService(db, workspace);
  projects = new ProjectsService(db, workspace);
  const radar = new RadarService(db, {} as unknown as DeepseekTools);
  frameworks = new FrameworksService(db, projects, accounts, fakeModels(), radar);
});

afterAll(async () => {
  db.close();
  await rm(root, { recursive: true, force: true });
});

describe('8 套内置文案框架', () => {
  test('幂等种入 8 套且第二次不重复', () => {
    const first = frameworks.ensureBuiltins();
    const second = frameworks.ensureBuiltins();
    expect(first.seeded).toBe(8);
    expect(second.seeded).toBe(0);
    expect(frameworks.list()).toHaveLength(8);
  });

  test('每套槽位占比合计 100、必填事实 ≥2、适用平台 ≥1', () => {
    for (const framework of BUILTIN_FRAMEWORKS) {
      const total = framework.slots.reduce((sum, slot) => sum + slot.pct, 0);
      expect(total, framework.name).toBe(100);
      expect(framework.slots.length, framework.name).toBeGreaterThanOrEqual(3);
      expect(framework.slots.length, framework.name).toBeLessThanOrEqual(7);
      expect(framework.requiredFacts.length, framework.name).toBeGreaterThanOrEqual(2);
      expect(framework.platformFit.length, framework.name).toBeGreaterThanOrEqual(1);
      for (const slot of framework.slots) {
        expect(slot.formula.length, `${framework.name}/${slot.name}`).toBeGreaterThan(3);
        expect(slot.writingTips.length, `${framework.name}/${slot.name}`).toBeGreaterThan(0);
        expect(slot.exampleSnippet.length, `${framework.name}/${slot.name}`).toBeGreaterThan(0);
      }
    }
  });

  test('列表按分类/平台过滤，内置框架不可删除但可复制修改', () => {
    const pain = frameworks.list({ category: 'pain_reversal' });
    expect(pain.length).toBeGreaterThanOrEqual(1);
    expect(pain.every((item) => item.category === 'pain_reversal')).toBe(true);
    const wechat = frameworks.list({ platform: 'wechat' });
    expect(wechat.some((item) => item.category === 'long_article')).toBe(true);
    expect(() => frameworks.delete(BUILTIN_FRAMEWORKS[0]?.id ?? '')).toThrow(/内置框架不可删除/);
    const copy = frameworks.duplicate(BUILTIN_FRAMEWORKS[0]?.id ?? '');
    expect(copy.isBuiltin).toBe(false);
    expect(copy.name).toContain('副本');
    const updated = frameworks.update(copy.id, { name: '我改过的门店框架' });
    expect(updated.name).toBe('我改过的门店框架');
    frameworks.delete(updated.id);
    expect(() => frameworks.get(updated.id)).toThrow(/不存在/);
  });

  test('自定义框架创建时拒绝占比不为 100 的槽位', () => {
    expect(() =>
      frameworks.create({
        name: '错误框架',
        category: 'checklist',
        summary: '测试',
        platformFit: ['douyin'],
        targetDurationSec: 60,
        slots: [
          {
            stepNo: 1,
            name: 'a',
            pct: 50,
            roleTag: 'hook',
            formula: '{a}',
            writingTips: 'x',
            exampleSnippet: 'x',
          },
          {
            stepNo: 2,
            name: 'b',
            pct: 20,
            roleTag: 'method',
            formula: '{b}',
            writingTips: 'x',
            exampleSnippet: 'x',
          },
          {
            stepNo: 3,
            name: 'c',
            pct: 20,
            roleTag: 'cta',
            formula: '{c}',
            writingTips: 'x',
            exampleSnippet: 'x',
          },
        ],
        requiredFacts: [
          { key: 'a', label: 'A', placeholder: 'A', required: true },
          { key: 'b', label: 'B', placeholder: 'B', required: true },
        ],
        constraints: [],
      }),
    ).toThrow();
  });

  test('pct 归一化保持 5-60 且合计 100', () => {
    const normalized = normalizePct([10, 20, 30]);
    expect(normalized.reduce((sum, value) => sum + value, 0)).toBe(100);
    for (const value of normalized) {
      expect(value).toBeGreaterThanOrEqual(5);
      expect(value).toBeLessThanOrEqual(60);
    }
  });
});

describe('从 8 章拆解一键沉淀', () => {
  test('fillBlankTemplate + stages 转为框架并幂等', () => {
    const report = deepReportFixture();
    expect(DeepBreakdownReportSchema.safeParse(report).success).toBe(true);
    const referenceId = 'ref-breakdown-1';
    const now = nowIso();
    db.prepare(
      `INSERT INTO references_items
        (id, source, title, author, observed_at, content_text, platform, deep_breakdown_json,
         created_at, updated_at)
       VALUES (?, 'manual', ?, '测试作者', ?, '测试正文', 'douyin', ?, ?, ?)`,
    ).run(referenceId, '冬天门店没客流', now, JSON.stringify(report), now, now);
    const first = frameworks.fromBreakdown(referenceId);
    expect(first.sourceRefId).toBe(referenceId);
    expect(first.slots).toHaveLength(3);
    expect(first.slots.reduce((sum, slot) => sum + slot.pct, 0)).toBe(100);
    expect(first.slots[0]?.formula).toContain('{');
    expect(first.requiredFacts.length).toBeGreaterThanOrEqual(2);
    expect(first.category).toBe('store_local');
    const second = frameworks.fromBreakdown(referenceId);
    expect(second.id).toBe(first.id);
  });
});

describe('套框架 + 真实事实生成 3 版脚本', () => {
  test('生成 3 版、落盘主稿与 versions、回写项目框架与事实', async () => {
    const account = await accounts.create({
      name: '门店老板阿强',
      roleDesc: '社区火锅店老板',
      audience: '同城 3 公里内的家庭客',
      toneStyle: '直白、讲人话',
    });
    const project = await projects.create({
      title: '冬天门店引流',
      accountId: account.id,
      goal: '引流到店',
    });
    const framework = frameworks.get('builtin-pain-reversal-v1');
    const facts: Record<string, string> = {};
    for (const fact of framework.requiredFacts) {
      facts[fact.key] = `真实事实：${fact.label}（测试数据 30）`;
    }
    const result = await frameworks.generateFromFramework({
      projectId: project.id,
      frameworkId: framework.id,
      facts,
    });
    expect(result.versions).toHaveLength(3);
    expect(result.script).toContain('完整口播稿');
    const script = await projects.readScript(project.id);
    expect(script.content).toBe(result.script);
    expect(script.charCount).toBeGreaterThan(50);
    const versions = projects.listVersions(project.id);
    expect(versions).toHaveLength(3);
    const updated = projects.get(project.id);
    expect(updated.frameworkId).toBe(framework.id);
    expect(updated.factInputs).toEqual(facts);
    expect(frameworks.get(framework.id).usageCount).toBe(1);
  });

  test('必填事实缺失时拒绝调用模型', async () => {
    const project = await projects.create({ title: '缺事实项目' });
    await expect(
      frameworks.generateFromFramework({
        projectId: project.id,
        frameworkId: 'builtin-pain-reversal-v1',
        facts: {},
      }),
    ).rejects.toThrow(/必填真实事实/);
  });
});
