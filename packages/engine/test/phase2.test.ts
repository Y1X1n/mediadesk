import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { fauxAssistantMessage, fauxProvider } from '@earendil-works/pi-ai/providers/faux';
import {
  createEngine,
  scanDeaiText,
  type MediaDeskEngine,
  type CreationEvent,
} from '../src/index.js';

let root: string;
let engine: MediaDeskEngine;
let faux: ReturnType<typeof fauxProvider>;

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'mediadesk-p2-'));
  engine = createEngine({
    workspaceRoot: root,
    credentialPersistence: {
      load: async () => null,
      save: async () => undefined,
    },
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

describe('选题雷达导入', () => {
  test('CSV 空指标严格为 null、多行引号正文完整、二次导入幂等', async () => {
    const csv = [
      '标题,链接,作者,播放量,点赞,粉丝,发布时间,正文',
      '"第一条, 带逗号",https://example.com/a,作者A,1.2万,,5000,2026-01-01,"跨行',
      '正文第二行"',
      '第二条,https://example.com/b,作者B,,300,,,',
    ].join('\n');
    const csvPath = join(root, 'refs.csv');
    await writeFile(csvPath, csv, 'utf8');

    const first = await engine.radar.importCsvFile(csvPath);
    expect(first.total).toBe(2);
    expect(first.inserted).toBe(2);
    expect(first.failed).toHaveLength(0);

    const items = engine.radar.list();
    const itemA = items.find((item) => item.url === 'https://example.com/a');
    const itemB = items.find((item) => item.url === 'https://example.com/b');
    expect(itemA?.title).toBe('第一条, 带逗号');
    expect(itemA?.views).toBe(12_000);
    expect(itemA?.likes).toBeNull();
    expect(itemA?.fans).toBe(5000);
    expect(itemA?.contentText).toContain('跨行\n正文第二行');
    expect(itemB?.views).toBeNull();
    expect(itemB?.likes).toBe(300);
    expect(itemB?.fans).toBeNull();

    const second = await engine.radar.importCsvFile(csvPath);
    expect(second.inserted).toBe(0);
    expect(second.updated).toBe(2);
    expect(engine.radar.list()).toHaveLength(2);

    const lowFans = engine.radar.list({ lowFansHighLikes: true });
    expect(lowFans).toHaveLength(0);
  });

  test('JSON 导入接受 { items: [] } 且空指标为 null', async () => {
    const jsonPath = join(root, 'refs.json');
    await writeFile(
      jsonPath,
      JSON.stringify({
        items: [
          {
            title: 'JSON 参考',
            url: 'https://example.com/json',
            author: '作者C',
            views: '3.5万',
            likes: null,
            fans: '',
            content: '一段正文',
          },
        ],
      }),
      'utf8',
    );
    const stats = await engine.radar.importJsonFile(jsonPath);
    expect(stats.inserted).toBe(1);
    const item = engine.radar.list().find((entry) => entry.url === 'https://example.com/json');
    expect(item?.views).toBe(35_000);
    expect(item?.fans).toBeNull();
    expect(item?.likes).toBeNull();
  });
});

describe('去 AI 味扫描', () => {
  test('命中套话词与机械句式并给出风险等级', () => {
    const scan = scanDeaiText(
      '综上所述，我们不仅要赋能门店，更是要打造闭环，让我们一起来看看。首先看选址，其次看产品，最后看服务。',
    );
    expect(scan.termCount).toBeGreaterThan(0);
    expect(scan.patternCount).toBeGreaterThan(0);
    expect(scan.risk === 'medium' || scan.risk === 'high').toBe(true);
    expect(scan.hits.length).toBeGreaterThan(0);
  });
});

function setFauxResponses(texts: string[]): void {
  faux.setResponses(texts.map((text) => fauxAssistantMessage(text)));
}

describe('写作链路', () => {
  test('去 AI 味重写只保存新版本、绝不覆盖主稿', async () => {
    const project = await engine.projects.create({ title: '去AI味测试项目' });
    const original = '综上所述，我们不仅要赋能门店，更是要打造闭环，让我们一起来看看吧！';
    await engine.projects.saveScript(project.id, {
      content: original,
      origin: 'human',
      label: '人工保存',
      forceSnapshot: true,
    });
    setFauxResponses(['说句实在话，冬天店里没客人，不是天气的问题，是门口那三件事没做对。']);

    const result = await engine.writing.deaiRewrite(project.id);
    expect(result.text).toContain('说句实在话');
    expect(result.version.origin).toBe('deai');
    const main = await engine.projects.readScript(project.id);
    expect(main.content).toBe(original);
    const versions = engine.projects.listVersions(project.id);
    expect(versions.some((version) => version.relPath === result.version.relPath)).toBe(true);
  });

  test('3 版切入角流式生成并分别落盘为历史版本', async () => {
    const project = await engine.projects.create({ title: '三版生成测试' });
    setFauxResponses([
      '版本一正文：痛点反转开场。',
      '版本二正文：讲一个真实的小故事。',
      '版本三正文：三条能马上照做的清单。',
    ]);
    const events: CreationEvent[] = [];
    const versions = await engine.writing.generateVariants(
      { projectId: project.id, requestId: 'req-test' },
      (event) => events.push(event),
    );
    expect(versions).toHaveLength(3);
    expect(events.filter((event) => event.type === 'variant_delta').length).toBeGreaterThan(0);
    expect(events.filter((event) => event.type === 'variant_done')).toHaveLength(3);
    const done = events.find((event) => event.type === 'variants_done');
    expect(done !== undefined && done.type === 'variants_done' && done.aborted).toBe(false);
    const saved = engine.projects.listVersions(project.id);
    expect(saved).toHaveLength(3);
    expect(saved.every((version) => version.origin === 'ai')).toBe(true);
  });

  test('提词稿与拍摄清单写入项目文件夹', async () => {
    const project = await engine.projects.create({ title: '提词清单测试' });
    await engine.projects.saveScript(project.id, {
      content: '这是一段已经定稿的口播主稿。',
      origin: 'human',
      label: '人工保存',
      forceSnapshot: true,
    });
    setFauxResponses([
      JSON.stringify({
        teleprompter: '大家好。\n\n[停顿 0.5s]\n\n今天讲三件事。',
        shotList:
          '| 镜号 | 景别 | 画面内容 | 对应台词 | 道具/环境 | 预计时长 |\n| --- | --- | --- | --- | --- | --- |\n| 1 | 中景 | 人物正对镜头 | 大家好 | 店内 | 5s |',
      }),
    ]);
    const result = await engine.writing.generatePrepDocs(project.id);
    expect(result.teleprompter).toContain('[停顿 0.5s]');
    const teleprompter = await readFile(
      join(root, 'projects', project.folderRelPath, 'teleprompter.md'),
      'utf8',
    );
    const shotList = await readFile(
      join(root, 'projects', project.folderRelPath, 'shot_list.md'),
      'utf8',
    );
    expect(teleprompter).toContain('今天讲三件事');
    expect(shotList).toContain('| 镜号 |');
  });
});

describe('爆款拆解', () => {
  test('结构化拆解结果经 Zod 校验后落库', async () => {
    const reference = engine.radar.importText({
      title: '参考爆款',
      text: '开头三秒：冬天门店没客流，问题不在天气。中段讲三个动作，结尾引导到店。',
    });
    setFauxResponses([
      JSON.stringify({
        hook: '冬天门店没客流，问题不在天气',
        structure: [
          { label: '开头', summary: '直接点痛点', technique: '反问钩子' },
          { label: '中段', summary: '给三个动作', technique: '清单式' },
        ],
        emotionTurns: [{ moment: '中段', emotion: '焦虑转向希望' }],
        goldenLines: ['问题不在天气，在门口三件事'],
        conversionDesign: '结尾引导评论后到店',
        limitations: ['只适用于线下门店'],
        takeaways: ['前 3 秒直接点痛点', '用清单给出动作'],
      }),
    ]);
    const result = await engine.deconstruct.deconstruct(reference.id);
    expect(result.result.hook).toContain('问题不在天气');
    const stored = engine.radar.get(reference.id);
    expect(stored.deconstruct).not.toBeNull();
  });
});
