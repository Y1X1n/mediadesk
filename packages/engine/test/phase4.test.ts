import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { fauxAssistantMessage, fauxProvider } from '@earendil-works/pi-ai/providers/faux';
import {
  createEngine,
  sanitizeHtml,
  renderWechatMarkdown,
  WechatService,
  type MediaDeskEngine,
} from '../src/index.js';
import { createZip } from '../src/infra/zip.js';

let root: string;
let engine: MediaDeskEngine;
let faux: ReturnType<typeof fauxProvider>;

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'mediadesk-p4-'));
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

function setFauxResponses(texts: string[]): void {
  faux.setResponses(texts.map((text) => fauxAssistantMessage(text)));
}

describe('公众号排版与 XSS 净化', () => {
  test('5 套主题均输出内联样式且标题摘要可用', () => {
    const markdown =
      '# 冬季门店引流\n\n第一段 **重点** 内容。\n\n> 引用一句\n\n- 清单一\n- 清单二\n\n```ts\nconst x = 1;\n```';
    for (const themeId of ['ink', 'magazine', 'warm_gray', 'tech_notes', 'classic']) {
      const rendered = renderWechatMarkdown(markdown, themeId, () => null);
      expect(rendered.title).toBe('冬季门店引流');
      expect(rendered.digest.length).toBeGreaterThan(0);
      expect(rendered.htmlBody).toContain('style=');
      expect(rendered.htmlBody).toContain('冬季门店引流');
      expect(rendered.htmlBody).toContain('<blockquote');
    }
  });

  test('XSS 过滤掉 script/svg/iframe/onerror/javascript/srcdoc', () => {
    const dirty = [
      '<p onclick="alert(1)">hello</p>',
      '<script>alert(2)</script>',
      '<svg><circle onload="alert(3)"/></svg>',
      '<iframe srcdoc="<script>alert(4)</script>"></iframe>',
      '<a href="javascript:alert(5)">link</a>',
      '<img src="x" onerror="alert(6)" />',
    ].join('');
    const clean = sanitizeHtml(dirty);
    expect(clean).not.toContain('<script');
    expect(clean).not.toContain('<svg');
    expect(clean).not.toContain('<iframe');
    expect(clean).not.toContain('onclick');
    expect(clean).not.toContain('onerror');
    expect(clean).not.toContain('onload');
    expect(clean).not.toContain('javascript:');
    expect(clean).not.toContain('srcdoc');
    expect(clean).toContain('hello');
  });

  test('ZIP 出口为合法 PK 头', () => {
    const bytes = createZip([
      { name: 'a.txt', data: 'hello' },
      { name: 'b.json', data: '{"ok":true}' },
    ]);
    expect(Buffer.from(bytes.slice(0, 2)).toString('utf8')).toBe('PK');
    expect(bytes.byteLength).toBeGreaterThan(60);
  });

  test('项目主稿渲染时本地图片内联为 data URL', async () => {
    const project = await engine.projects.create({ title: '公众号测试项目' });
    await engine.projects.saveScript(project.id, {
      content: '# 标题\n\n![封面](media/cover.png)\n\n正文内容。',
      origin: 'human',
      forceSnapshot: true,
    });
    const mediaDir = engine.workspace.resolveProjectPath(project.folderRelPath, 'media');
    const { mkdir } = await import('node:fs/promises');
    await mkdir(mediaDir, { recursive: true });
    await writeFile(join(mediaDir, 'cover.png'), Buffer.from('fake-png-bytes'));
    const rendered = await engine.renderWechat({ projectId: project.id, themeId: 'ink' });
    expect(rendered.html).toContain('data:image/png;base64,');
    expect(rendered.html).not.toContain('media/cover.png');
  });
});

describe('公众号官方 API 推草稿', () => {
  test('正文图片文件名带扩展名，401/42001 token 自动刷新重试', async () => {
    const project = await engine.projects.create({ title: '推送测试项目' });
    await engine.projects.saveScript(project.id, {
      content: '# 推送标题\n\n![alt 文本](media/pic.png)\n\n正文。',
      origin: 'human',
      forceSnapshot: true,
    });
    const mediaDir = engine.workspace.resolveProjectPath(project.folderRelPath, 'media');
    const { mkdir } = await import('node:fs/promises');
    await mkdir(mediaDir, { recursive: true });
    await writeFile(join(mediaDir, 'pic.png'), Buffer.from('fake-image-bytes'));

    let tokenCalls = 0;
    let uploadName = '';
    let draftCalls = 0;
    const fetchImpl = async (
      input: string | URL | Request,
      init?: RequestInit,
    ): Promise<Response> => {
      const url = String(input);
      if (url.includes('/cgi-bin/token')) {
        tokenCalls += 1;
        return new Response(
          JSON.stringify({ access_token: `token-${tokenCalls}`, expires_in: 7200 }),
          {
            status: 200,
          },
        );
      }
      if (url.includes('/media/uploadimg')) {
        const form = init?.body;
        if (form instanceof FormData) {
          const file = form.get('media');
          if (file instanceof Blob) {
            uploadName = (file as File).name;
          }
        }
        return new Response(JSON.stringify({ url: 'https://mmbiz.example/uploaded.png' }), {
          status: 200,
        });
      }
      if (url.includes('/draft/add')) {
        draftCalls += 1;
        if (draftCalls === 1) {
          return new Response(JSON.stringify({ errcode: 42001, errmsg: 'access_token expired' }), {
            status: 200,
          });
        }
        return new Response(JSON.stringify({ media_id: 'draft-media-1' }), { status: 200 });
      }
      return new Response('not found', { status: 404 });
    };
    const wechat = new WechatService(
      engine.projects,
      engine.workspace,
      engine.media,
      async () => ({ appId: 'wx-test-app', appSecret: 'secret-value' }),
      { fetchImpl },
    );
    const result = await wechat.pushDraft({ projectId: project.id, themeId: 'ink' });
    expect(result.mediaId).toBe('draft-media-1');
    expect(uploadName.endsWith('.png')).toBe(true);
    expect(uploadName.startsWith('alt')).toBe(false);
    expect(tokenCalls).toBe(2);
    expect(draftCalls).toBe(2);
  });
});

describe('多平台导出包与复盘回写', () => {
  test('导出包 manifest 校验和有效、ZIP 为 PK、落发布记录', async () => {
    const project = await engine.projects.create({ title: '多平台导出项目' });
    await engine.projects.saveScript(project.id, {
      content: '# 多平台测试\n\n这是一段口播稿。',
      origin: 'human',
      forceSnapshot: true,
    });
    setFauxResponses([
      JSON.stringify({
        title: '冬季门店引流：三个动作',
        summary: '这条视频讲清楚冬季门店没客流的三个具体动作。',
        tags: ['门店经营', '冬季引流', '餐饮'],
        coverSuggestion: '火锅店门口暖光，老板正面中景',
        notes: '发布时置顶第一条评论',
      }),
    ]);
    const result = await engine.exportPlatformPack(project.id, 'douyin');
    expect(result.exportRelPath.startsWith('exports/douyin_')).toBe(true);
    const manifest = JSON.parse(
      await readFile(
        engine.workspace.resolveProjectPath(
          engine.projects.get(project.id).folderRelPath,
          join(result.exportRelPath, 'manifest.json'),
        ),
        'utf8',
      ),
    ) as { files: Array<{ name: string; sha256: string; bytes: number }>; checksum: string };
    expect(manifest.files.length).toBeGreaterThanOrEqual(2);
    expect(manifest.files.every((file) => file.sha256.length === 64)).toBe(true);
    expect(manifest.checksum.length).toBe(64);
    const zipInfo = await stat(
      engine.workspace.resolveProjectPath(
        engine.projects.get(project.id).folderRelPath,
        result.zipRelPath,
      ),
    );
    expect(zipInfo.size).toBeGreaterThan(0);
    const records = engine.listPublishRecords(project.id);
    expect(records).toHaveLength(1);
    expect(records[0]?.status).toBe('exported');
  });

  test('复盘分析经用户确认后回写账号 learned_notes 与 profile.md', async () => {
    const account = await engine.accounts.create({ name: '复盘账号', roleDesc: '门店老板' });
    const project = await engine.projects.create({
      title: '复盘项目',
      accountId: account.id,
    });
    await engine.projects.saveScript(project.id, {
      content: '这是一条已经发布的口播稿。',
      origin: 'human',
      forceSnapshot: true,
    });
    const record = engine.createPublishRecord({
      projectId: project.id,
      platform: 'douyin',
      status: 'published',
      publishedUrl: 'https://example.com/video/1',
      metrics: { views: 12000, likes: 800, comments: 65, shares: 30, followersGained: 120 },
    });
    setFauxResponses([
      JSON.stringify({
        summary: '钩子有效，但中段节奏偏慢。',
        insights: ['前三秒痛点钩子带来完播', '中段信息密度不足'],
        rules: ['开头直接点出具体场景', '中段每 10 秒给一个新信息'],
      }),
    ]);
    const analysis = await engine.analyzePublishReview(record.id);
    expect(analysis.rules).toHaveLength(2);
    expect(engine.accounts.get(account.id).learnedNotes).not.toContain('开头直接点出具体场景');

    const confirmed = await engine.confirmPublishReview(record.id, analysis.rules);
    expect(confirmed.accountUpdated).toBe(true);
    const updatedAccount = engine.accounts.get(account.id);
    expect(updatedAccount.learnedNotes).toContain('开头直接点出具体场景');
    const profile = await readFile(
      join(root, 'accounts', updatedAccount.slug, 'profile.md'),
      'utf8',
    );
    expect(profile).toContain('中段每 10 秒给一个新信息');
  });
});
