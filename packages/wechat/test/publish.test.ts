import { describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { initAccount, parseWechatArticle, type WechatArticle } from '@mediadesk/core';
import {
  publishWechatArticle,
  wechatContentHash,
  WechatApiClient,
  type FetchLike,
} from '../src/index.js';

const ACCOUNT = 'acc_wx';
const SHEET = '20261207_000000_abcd';
const NOW = () => new Date('2026-12-07T00:00:00.000Z');

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
}

function article(overrides: Partial<WechatArticle> = {}): WechatArticle {
  return parseWechatArticle({
    schema_version: 1,
    article_id: 'wa_11112222',
    account_id: ACCOUNT,
    sheet_id: SHEET,
    title: '标题',
    author: '作者',
    digest: '摘要',
    html: '<p>正文 <img src="img/a.png" /></p>',
    theme: 'minimal',
    title_candidates: (
      ['curiosity', 'result', 'conflict', 'howto', 'question', 'list'] as const
    ).map((style, index) => ({ title: `候选${String(index)}`, style })),
    images: [
      { name: 'a.png', path: 'img/a.png', mime: 'image/png', bytes: 100, external: false },
    ],
    cover_media_id: 'thumb-existing',
    status: 'draft',
    created_at: '2026-12-07T00:00:00.000Z',
    updated_at: '2026-12-07T00:00:00.000Z',
    ...overrides,
  });
}

async function seed(root: string, value: WechatArticle = article()): Promise<string> {
  await initAccount({ root, id: ACCOUNT, mode: 1, name: '公众号', role: '店主', audience: '读者' });
  const sheetDir = join(root, 'workspaces', ACCOUNT, 'sheets', SHEET);
  await mkdir(join(sheetDir, 'img'), { recursive: true });
  await writeFile(join(sheetDir, 'wechat_article.json'), `${JSON.stringify(value)}\n`, 'utf8');
  await writeFile(join(sheetDir, 'img', 'a.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  return join(sheetDir, 'wechat_article.json');
}

function client(handler: (url: string) => Response | Promise<Response>, configured = true) {
  const fetchImpl: FetchLike = async (url) => handler(url);
  return new WechatApiClient({
    credentials: configured ? { appId: 'wx_app', appSecret: 'secret' } : null,
    fetchImpl,
    now: NOW,
  });
}

describe('公众号发布编排（WX2）', () => {
  it('无凭据 → 全链禁用（MD_WECHAT_CREDENTIAL_MISSING），不写回', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-wx-'));
    try {
      const path = await seed(root);
      const before = await readFile(path, 'utf8');
      const error = await publishWechatArticle({
        root,
        accountId: ACCOUNT,
        sheetId: SHEET,
        client: client(() => jsonResponse({}), false),
      }).catch((caught: unknown) => caught);
      expect(error).toMatchObject({ code: 'MD_WECHAT_CREDENTIAL_MISSING' });
      expect(await readFile(path, 'utf8')).toBe(before);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('上传图片→draft→publish→回读；写回 media_id/publish_id/url', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-wx-'));
    try {
      const path = await seed(root);
      const api = client((url) => {
        if (url.includes('/cgi-bin/token')) return jsonResponse({ access_token: 'tok', expires_in: 7200 });
        if (url.includes('/cgi-bin/media/uploadimg')) return jsonResponse({ url: 'https://mmbiz/qpic/a.png' });
        if (url.includes('/cgi-bin/draft/add')) return jsonResponse({ media_id: 'draft-1' });
        if (url.includes('/cgi-bin/freepublish/submit')) return jsonResponse({ publish_id: 'pub-1' });
        if (url.includes('/cgi-bin/freepublish/get')) {
          return jsonResponse({
            publish_id: 'pub-1',
            publish_status: 0,
            article_detail: { item: [{ article_url: 'https://mp.weixin.qq.com/s/x' }] },
          });
        }
        return jsonResponse({ errcode: 1, errmsg: 'unexpected' });
      });
      const result = await publishWechatArticle({ root, accountId: ACCOUNT, sheetId: SHEET, client: api });
      expect(result.draftMediaId).toBe('draft-1');
      expect(result.publishId).toBe('pub-1');
      expect(result.readback?.status).toBe(0);
      expect(result.readback?.articleUrl).toBe('https://mp.weixin.qq.com/s/x');
      expect(result.imageUrls).toEqual(['https://mmbiz/qpic/a.png']);

      const stored = parseWechatArticle(JSON.parse(await readFile(path, 'utf8')) as unknown);
      expect(stored.draft_media_id).toBe('draft-1');
      expect(stored.publish_id).toBe('pub-1');
      expect(stored.readback_url).toBe('https://mp.weixin.qq.com/s/x');
      expect(stored.status).toBe('ready');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('无 cover_media_id：上传 jpg/png 永久封面后发布，进度步骤可观测', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-wx-'));
    try {
      const path = await seed(root, article({ cover_media_id: null }));
      const steps: string[] = [];
      const api = client((url) => {
        if (url.includes('/cgi-bin/token')) return jsonResponse({ access_token: 'tok', expires_in: 7200 });
        if (url.includes('/cgi-bin/media/uploadimg')) return jsonResponse({ url: 'https://mmbiz/a.png' });
        if (url.includes('/cgi-bin/material/add_material')) {
          return jsonResponse({ media_id: 'thumb-uploaded', url: 'https://mmbiz/cover.png' });
        }
        if (url.includes('/cgi-bin/draft/add')) return jsonResponse({ media_id: 'draft-2' });
        if (url.includes('/cgi-bin/freepublish/submit')) return jsonResponse({ publish_id: 'pub-2' });
        if (url.includes('/cgi-bin/freepublish/get')) {
          return jsonResponse({ publish_id: 'pub-2', publish_status: 0 });
        }
        return jsonResponse({ errcode: 1, errmsg: 'unexpected' });
      });
      const result = await publishWechatArticle({
        root,
        accountId: ACCOUNT,
        sheetId: SHEET,
        client: api,
        cover: { filename: 'cover.png', bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47]), contentType: 'image/png' },
        onProgress: (progress) => {
          steps.push(progress.step === 'upload_image' ? `upload_image:${String(progress.index)}/${String(progress.total)}` : progress.step);
        },
      });
      expect(result.coverMediaId).toBe('thumb-uploaded');
      expect(steps).toContain('upload_image:1/1');
      expect(steps).toContain('upload_cover');
      expect(steps.slice(-3)).toEqual(['publish', 'readback', 'done']);
      const stored = parseWechatArticle(JSON.parse(await readFile(path, 'utf8')) as unknown);
      expect(stored.cover_media_id).toBe('thumb-uploaded');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('仅草稿（publish=false）：不调用发布/回读；已有 draft 走更新', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-wx-'));
    try {
      await seed(root, article({ draft_media_id: 'draft-old' }));
      const calls: string[] = [];
      const api = client((url) => {
        calls.push(new URL(url).pathname);
        if (url.includes('/cgi-bin/token')) return jsonResponse({ access_token: 'tok', expires_in: 7200 });
        if (url.includes('/cgi-bin/media/uploadimg')) return jsonResponse({ url: 'https://mmbiz/a.png' });
        if (url.includes('/cgi-bin/draft/update')) return jsonResponse({ errcode: 0 });
        return jsonResponse({ errcode: 1, errmsg: 'unexpected' });
      });
      const result = await publishWechatArticle({
        root,
        accountId: ACCOUNT,
        sheetId: SHEET,
        client: api,
        publish: false,
      });
      expect(result.draftMediaId).toBe('draft-old');
      expect(result.publishId).toBeNull();
      expect(result.readback).toBeNull();
      expect(calls).toContain('/cgi-bin/draft/update');
      expect(calls).not.toContain('/cgi-bin/freepublish/submit');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('图片转存失败：已上传映射写回，重试复用不重复上传', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-wx-'));
    try {
      const path = await seed(
        root,
        article({
          images: [
            { name: 'a.png', path: 'img/a.png', mime: 'image/png', bytes: 100, external: false },
            { name: 'b.png', path: 'img/b.png', mime: 'image/png', bytes: 100, external: false },
          ],
          html: '<p><img src="img/a.png" /><img src="img/b.png" /></p>',
        }),
      );
      await writeFile(join(root, 'workspaces', ACCOUNT, 'sheets', SHEET, 'img', 'b.png'), Buffer.from([0x89, 0x50]));
      let uploads = 0;
      let failSecond = true;
      const api = client((url) => {
        if (url.includes('/cgi-bin/token')) return jsonResponse({ access_token: 'tok', expires_in: 7200 });
        if (url.includes('/cgi-bin/media/uploadimg')) {
          uploads += 1;
          if (uploads === 2 && failSecond) return jsonResponse({ errcode: 45009, errmsg: 'rate limit' });
          return jsonResponse({ url: `https://mmbiz/${String(uploads)}.png` });
        }
        if (url.includes('/cgi-bin/draft/add')) return jsonResponse({ media_id: 'draft-1' });
        if (url.includes('/cgi-bin/freepublish/submit')) return jsonResponse({ publish_id: 'pub-1' });
        if (url.includes('/cgi-bin/freepublish/get')) return jsonResponse({ publish_id: 'pub-1', publish_status: 0 });
        return jsonResponse({ errcode: 1, errmsg: 'unexpected' });
      });
      const error = await publishWechatArticle({ root, accountId: ACCOUNT, sheetId: SHEET, client: api }).catch(
        (caught: unknown) => caught,
      );
      expect(error).toMatchObject({ code: 'MD_WECHAT_LIMIT' });
      const afterFail = parseWechatArticle(JSON.parse(await readFile(path, 'utf8')) as unknown);
      expect(afterFail.image_uploads).toEqual([{ path: 'img/a.png', url: 'https://mmbiz/1.png' }]);

      failSecond = false;
      const before = uploads;
      const retry = await publishWechatArticle({ root, accountId: ACCOUNT, sheetId: SHEET, client: api });
      expect(retry.draftMediaId).toBe('draft-1');
      expect(uploads - before).toBe(1);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('按内容哈希幂等：同内容已发布直接返回；内容变更后重新提交', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-wx-'));
    try {
      await seed(root);
      const calls: string[] = [];
      const api = client((url) => {
        const path = new URL(url).pathname;
        calls.push(path);
        if (url.includes('/cgi-bin/token')) return jsonResponse({ access_token: 'tok', expires_in: 7200 });
        if (url.includes('/cgi-bin/media/uploadimg')) return jsonResponse({ url: 'https://mmbiz/a.png' });
        if (url.includes('/cgi-bin/draft/add')) return jsonResponse({ media_id: 'draft-1' });
        if (url.includes('/cgi-bin/freepublish/submit')) return jsonResponse({ publish_id: 'pub-1' });
        if (url.includes('/cgi-bin/freepublish/get')) {
          return jsonResponse({ publish_id: 'pub-1', publish_status: 0 });
        }
        return jsonResponse({ errcode: 1, errmsg: 'unexpected' });
      });
      const first = await publishWechatArticle({ root, accountId: ACCOUNT, sheetId: SHEET, client: api });
      expect(first.alreadySubmitted).toBe(false);
      expect(first.status).toBe('ready');
      const submits = () => calls.filter((path) => path === '/cgi-bin/freepublish/submit').length;
      expect(submits()).toBe(1);

      const again = await publishWechatArticle({ root, accountId: ACCOUNT, sheetId: SHEET, client: api });
      expect(again.alreadySubmitted).toBe(true);
      expect(submits()).toBe(1);

      // 内容指纹不同 → 视为新稿，重新提交。
      expect(wechatContentHash(article({ title: '改后' }))).not.toBe(wechatContentHash(article()));
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
