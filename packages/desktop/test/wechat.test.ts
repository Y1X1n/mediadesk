import { describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { initAccount, parseSheet, parseWechatArticle, type WechatArticle } from '@mediadesk/core';
import {
  ConnectorStore,
  SafeStorageSecretStore,
  type SafeStorageBackend,
} from '@mediadesk/connectors';
import { WechatData } from '../src/main/wechat.js';
import type { WechatPublishProgressDto } from '../src/shared/ipc.js';

const ACCOUNT = 'acc_wx3';
const SHEET = '20261207_120000_abcd';
const NOW = () => new Date('2026-12-07T00:00:00.000Z');

function fakeBackend(): SafeStorageBackend {
  return {
    async isAvailable() {
      return true;
    },
    async encrypt(value) {
      const buf = Buffer.from(value, 'utf8');
      for (let index = 0; index < buf.length; index += 1) {
        buf[index] = (buf[index] as number) ^ 0x33;
      }
      return buf.toString('base64');
    },
    async decrypt(ciphertext) {
      const raw = Buffer.from(ciphertext, 'base64');
      for (let index = 0; index < raw.length; index += 1) {
        raw[index] = (raw[index] as number) ^ 0x33;
      }
      return raw.toString('utf8');
    },
  };
}

function article(overrides: Partial<WechatArticle> = {}): WechatArticle {
  return parseWechatArticle({
    schema_version: 1,
    article_id: 'wa_12345678',
    account_id: ACCOUNT,
    sheet_id: SHEET,
    title: '三小时卖出三十份',
    author: '店主',
    digest: '真实经营复盘',
    html: '<p>正文 <img src="prep/images/a.png" /></p>',
    theme: 'minimal',
    title_candidates: [
      { title: '一', style: 'curiosity' },
      { title: '二', style: 'result' },
      { title: '三', style: 'conflict' },
      { title: '四', style: 'howto' },
      { title: '五', style: 'question' },
      { title: '六', style: 'list' },
    ],
    images: [
      {
        name: 'a.png',
        path: 'prep/images/a.png',
        mime: 'image/png',
        bytes: 68,
        external: false,
      },
    ],
    cover_media_id: null,
    status: 'draft',
    created_at: '2026-12-07T00:00:00.000Z',
    updated_at: '2026-12-07T00:00:00.000Z',
    ...overrides,
  });
}

async function seed(root: string, value: WechatArticle = article()): Promise<void> {
  await initAccount({ root, id: ACCOUNT, mode: 1, name: '公众号', role: '店主', audience: '读者' });
  const sheetDir = join(root, 'workspaces', ACCOUNT, 'sheets', SHEET);
  await mkdir(join(sheetDir, 'prep', 'images'), { recursive: true });
  await writeFile(
    join(sheetDir, 'sheet.json'),
    JSON.stringify(
      parseSheet({
        schema_version: 1,
        sheet_id: SHEET,
        account_id: ACCOUNT,
        status: '3_prepped',
        created_at: '2026-12-07T00:00:00.000Z',
        updated_at: '2026-12-07T00:00:00.000Z',
        step1_brief: { core_story: '真实经营复盘' },
        step3_prep: {
          generated_images: [{ id: 'img_cover', role: 'cover', path: 'prep/images/cover.png' }],
        },
      }),
    ),
    'utf8',
  );
  await writeFile(join(sheetDir, 'wechat_article.json'), JSON.stringify(value), 'utf8');
  await writeFile(join(sheetDir, 'prep', 'images', 'a.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  await writeFile(join(sheetDir, 'prep', 'images', 'cover.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
}

interface Harness {
  data: WechatData;
  events: WechatPublishProgressDto[];
  calls: string[];
}

async function harness(
  root: string,
  options: { withCredentials?: boolean; fetchImpl?: (url: string) => Promise<Response> } = {},
): Promise<Harness> {
  const appDir = join(root, '.app');
  const secrets = new SafeStorageSecretStore({ appDir, backend: fakeBackend(), now: NOW });
  const store = new ConnectorStore({ appDir, now: NOW, secrets });
  if (options.withCredentials === true) {
    await store.create({
      platform: 'wechat_mp',
      displayName: '认证公众号',
      authKind: 'appid_secret',
      accountId: ACCOUNT,
      credential: { fields: { app_id: 'wx_app', app_secret: 'secret-value' } },
    });
  }
  const events: WechatPublishProgressDto[] = [];
  const calls: string[] = [];
  const fetchImpl = async (url: string): Promise<Response> => {
    calls.push(new URL(url).pathname);
    if (options.fetchImpl !== undefined) {
      return options.fetchImpl(url);
    }
    return new Response(JSON.stringify({ errcode: 1, errmsg: 'unexpected' }), { status: 200 });
  };
  const data = new WechatData({
    root,
    appDir,
    now: NOW,
    fetchImpl,
    secretStoreFactory: () => secrets,
    connectorStoreFactory: () => store,
    onProgress: (event) => events.push(event),
  });
  return { data, events, calls };
}

function json(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
}

function successFetch(): (url: string) => Promise<Response> {
  return async (url) => {
    if (url.includes('/cgi-bin/token')) return json({ access_token: 'tok', expires_in: 7200 });
    if (url.includes('/cgi-bin/media/uploadimg')) return json({ url: 'https://mmbiz/a.png' });
    if (url.includes('/cgi-bin/material/add_material')) return json({ media_id: 'thumb-1' });
    if (url.includes('/cgi-bin/draft/add')) return json({ media_id: 'draft-1' });
    if (url.includes('/cgi-bin/freepublish/submit')) return json({ publish_id: 'pub-1' });
    if (url.includes('/cgi-bin/freepublish/get')) {
      return json({
        publish_id: 'pub-1',
        publish_status: 0,
        article_detail: { item: [{ article_url: 'https://mp.weixin.qq.com/s/wx3' }] },
      });
    }
    return json({ errcode: 1, errmsg: 'unexpected' });
  };
}

describe('桌面公众号发布数据层（WX3）', () => {
  it('无凭据：状态禁用说明，发布拒绝且零请求', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-wx3-'));
    try {
      await seed(root);
      const { data, calls } = await harness(root);
      const status = await data.status(ACCOUNT);
      expect(status.configured).toBe(false);
      expect(status.status).toBe('missing');
      expect(status.missing).toEqual(['app_id', 'app_secret']);
      expect(status.message).toContain('发布按钮已禁用');

      const error = await data
        .publish({ accountId: ACCOUNT, sheetId: SHEET, action: 'draft' })
        .catch((caught: unknown) => caught);
      expect(error).toMatchObject({ code: 'MD_WECHAT_CREDENTIAL_MISSING' });
      expect(calls).toHaveLength(0);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('预览：正文/2.35:1 封面；跨账号与缺失文章隔离', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-wx3-'));
    try {
      await seed(root);
      const { data } = await harness(root, { withCredentials: true });
      const preview = await data.read({ accountId: ACCOUNT, sheetId: SHEET });
      expect(preview.title).toBe('三小时卖出三十份');
      expect(preview.coverWidth).toBe(940);
      expect(preview.coverHeight).toBe(400);
      expect(preview.coverRatio).toBeCloseTo(2.35, 2);
      expect(preview.coverSvg).toContain('三小时卖出三十份');
      expect(preview.html).toContain('正文');
      expect(preview.images).toEqual({ total: 1, local: 1, external: 0 });

      await expect(
        data.read({ accountId: 'acc_other', sheetId: SHEET }),
      ).rejects.toMatchObject({ code: 'MD_WECHAT_ARTICLE_INVALID' });
      await expect(
        data.read({ accountId: ACCOUNT, sheetId: '20260101_000000_abce' }),
      ).rejects.toMatchObject({ code: 'MD_WECHAT_ARTICLE_INVALID' });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('发布：图片 N/N、封面/草稿回读，进度事件与重复点击幂等', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-wx3-'));
    try {
      await seed(root);
      const { data, events, calls } = await harness(root, { withCredentials: true, fetchImpl: successFetch() });
      const result = await data.publish({ accountId: ACCOUNT, sheetId: SHEET, action: 'publish' });
      expect(result.images).toEqual({ uploaded: 1, total: 1, external: 0 });
      expect(result.coverUploaded).toBe(true);
      expect(result.draftPushed).toBe(true);
      expect(result.published).toBe(true);
      expect(result.readback?.status).toBe(0);
      expect(result.readback?.articleUrl).toBe('https://mp.weixin.qq.com/s/wx3');
      expect(events.map((event) => event.step)).toEqual(
        expect.arrayContaining(['read', 'upload_image', 'upload_cover', 'draft', 'publish', 'readback', 'done']),
      );
      const uploadEvent = events.find((event) => event.step === 'upload_image');
      expect(uploadEvent).toMatchObject({ index: 1, total: 1, label: '转存正文图片' });

      const stored = parseWechatArticle(
        JSON.parse(await readFile(join(root, 'workspaces', ACCOUNT, 'sheets', SHEET, 'wechat_article.json'), 'utf8')) as unknown,
      );
      expect(stored.draft_media_id).toBe('draft-1');
      expect(stored.cover_media_id).toBe('thumb-1');
      expect(stored.publish_id).toBe('pub-1');

      const callsAfterFirst = calls.length;
      const again = await data.publish({ accountId: ACCOUNT, sheetId: SHEET, action: 'publish' });
      expect(again.alreadySubmitted).toBe(true);
      expect(calls.length).toBe(callsAfterFirst);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('已有 cover_media_id 复用；缺失封面发布明确拒绝', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-wx3-'));
    try {
      await seed(root, article({ cover_media_id: 'thumb-existing' }));
      const { data, calls } = await harness(root, { withCredentials: true, fetchImpl: successFetch() });
      const result = await data.publish({ accountId: ACCOUNT, sheetId: SHEET, action: 'draft' });
      expect(result.coverUploaded).toBe(true);
      expect(calls).not.toContain('/cgi-bin/material/add_material');

      const sheetPath = join(root, 'workspaces', ACCOUNT, 'sheets', SHEET, 'sheet.json');
      const sheet = JSON.parse(await readFile(sheetPath, 'utf8')) as { step3_prep?: Record<string, unknown> };
      if (sheet.step3_prep !== undefined) {
        delete sheet.step3_prep['generated_images'];
      }
      await writeFile(sheetPath, JSON.stringify(sheet), 'utf8');
      await writeFile(
        join(root, 'workspaces', ACCOUNT, 'sheets', SHEET, 'wechat_article.json'),
        JSON.stringify(article({ cover_media_id: null })),
        'utf8',
      );
      const noCover = await data
        .publish({ accountId: ACCOUNT, sheetId: SHEET, action: 'publish' })
        .catch((caught: unknown) => caught);
      expect(noCover).toMatchObject({ code: 'MD_WECHAT_IMAGE', message: expect.stringContaining('封面') });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('并发重复点击共享同一 in-flight 请求（只推送一次草稿）', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-wx3-'));
    try {
      await seed(root);
      const { data, calls } = await harness(root, { withCredentials: true, fetchImpl: successFetch() });
      const [first, second] = await Promise.all([
        data.publish({ accountId: ACCOUNT, sheetId: SHEET, action: 'draft' }),
        data.publish({ accountId: ACCOUNT, sheetId: SHEET, action: 'draft' }),
      ]);
      expect(first).toEqual(second);
      expect(calls.filter((path) => path === '/cgi-bin/draft/add')).toHaveLength(1);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('40164 映射可操作提示，修复后可重试成功', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-wx3-'));
    try {
      await seed(root);
      let fail = true;
      const { data } = await harness(root, {
        withCredentials: true,
        fetchImpl: async (url) => {
          if (fail) {
            return json({ errcode: 40164, errmsg: 'invalid ip 1.2.3.4' });
          }
          return successFetch()(url);
        },
      });
      const error = await data
        .publish({ accountId: ACCOUNT, sheetId: SHEET, action: 'draft' })
        .catch((caught: unknown) => caught);
      expect(error).toMatchObject({ code: 'MD_WECHAT_IP_NOT_ALLOWED' });
      expect(error.remediation).toContain('IP 白名单');
      fail = false;
      const result = await data.publish({ accountId: ACCOUNT, sheetId: SHEET, action: 'draft' });
      expect(result.draftPushed).toBe(true);
      expect(result.published).toBe(false);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
