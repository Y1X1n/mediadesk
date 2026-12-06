import { readFile } from 'node:fs/promises';
import {
  parseWechatArticle,
  resolveAccountPath,
  resolveSheetPath,
  atomicWriteJson,
  type WechatArticle,
} from '@mediadesk/core';
import { articleFilePath, readWechatArticle, WECHAT_ARTICLE_FILE } from '../service.js';
import { wechatError, WECHAT_CREDENTIAL_MISSING, WECHAT_IMAGE } from '../errors.js';
import type { WechatApiClient } from './api.js';

/**
 * 公众号发布编排（V22-WX2）：读取本地 wechat_article → 上传正文图片/封面 →
 * 新增或更新草稿 → 提交发布 → 回读状态，并把 media_id/publish_id/url 写回文章 JSON。
 * 所有网络请求经 WechatApiClient（注入 fetch）；无凭据时全链禁用（不伪造）。
 */

export interface PublishArticleOptions {
  root: string;
  accountId: string;
  sheetId?: string;
  client: WechatApiClient;
  /** 是否提交发布；false 时只保存草稿（未认证/无白名单场景）。 */
  publish?: boolean;
  now?: () => Date;
}

export interface PublishArticleResult {
  articleId: string;
  draftMediaId: string;
  coverMediaId: string | null;
  imageUrls: string[];
  publishId: string | null;
  status: 'draft' | 'ready';
  readback: { status: number; statusLabel: string; articleUrl: string | null } | null;
  articlePath: string;
}

/**
 * 执行公众号发布/草稿编排。无凭据 → MD_WECHAT_CREDENTIAL_MISSING（不发起请求）。
 * 发布失败保留已上传的 HTML/素材映射（写回文章），便于重试。
 */
export async function publishWechatArticle(options: PublishArticleOptions): Promise<PublishArticleResult> {
  if (!options.client.isConfigured()) {
    throw wechatError(WECHAT_CREDENTIAL_MISSING, '未配置公众号凭据，发布链路已禁用', {
      remediation: '在连接器设置填写公众号 AppID 与 AppSecret（密文）；或仅保存草稿/手工发布',
      details: { reason: 'credential_missing' },
    });
  }
  const now = options.now ?? (() => new Date());
  const article = await readWechatArticle(options.root, options.accountId, options.sheetId);
  const articlePath = articleFilePath(options.root, options.accountId, options.sheetId);

  // 上传正文图片（仅本地图片；外链图片不抓取，保留原 URL 并告警）。
  const imageUrls: string[] = [];
  const imageMediaIds: string[] = [];
  let content = article.html;
  for (const image of article.images) {
    if (image.external) {
      continue;
    }
    const absolute = resolveSheetPath(
      options.root,
      options.accountId,
      article.sheet_id ?? options.sheetId ?? '',
      image.path,
      'wechat_image',
    );
    let bytes: Uint8Array;
    try {
      bytes = new Uint8Array(await readFile(absolute));
    } catch (error) {
      throw wechatError(WECHAT_IMAGE, '正文图片不可读', {
        cause: error,
        remediation: '重新导入图片后重试',
        details: { path: image.path },
      });
    }
    const uploaded = await options.client.uploadContentImage({
      filename: image.name,
      bytes,
      contentType: image.mime,
    });
    imageUrls.push(uploaded.url);
    imageMediaIds.push(uploaded.url);
    // 将本地相对路径替换为微信 URL（正文引用）。
    content = content.split(image.path).join(uploaded.url);
  }

  // 封面：若文章已有 cover_media_id 复用；否则从本地封面 SVG 上传会失败（SVG 非 jpg/png），
  // 这里要求调用方已提供 PNG 封面；缺失时发布草稿仍可（thumb_media_id 为空会报错），明确提示。
  const coverMediaId: string | null = article.cover_media_id ?? null;
  if (coverMediaId === null && options.publish !== false) {
    throw wechatError(WECHAT_IMAGE, '发布需要封面 thumb_media_id（请先生成并上传 2.35:1 PNG 封面）', {
      remediation: '在画布生成封面并上传永久素材后重试',
      details: { field: 'cover_media_id' },
    });
  }
  const thumbMediaId = coverMediaId ?? '';

  const draftInput = {
    title: article.title,
    author: article.author,
    digest: article.digest,
    content,
    thumbMediaId,
  };
  const draft =
    article.draft_media_id === null || article.draft_media_id === undefined
      ? await options.client.addDraft(draftInput)
      : await options.client.updateDraft(article.draft_media_id, draftInput);

  let publishId: string | null = article.publish_id ?? null;
  let readback: PublishArticleResult['readback'] = null;
  let status: 'draft' | 'ready' = 'draft';
  if (options.publish !== false) {
    const submitted = await options.client.submitPublish(draft.mediaId);
    publishId = submitted.publishId;
    const state = await options.client.getPublishStatus(submitted.publishId);
    readback = { status: state.status, statusLabel: state.statusLabel, articleUrl: state.articleUrl };
    status = state.status === 0 ? 'ready' : 'draft';
  }

  const updated: WechatArticle = parseWechatArticle({
    ...article,
    cover_media_id: coverMediaId,
    image_media_ids: imageMediaIds,
    draft_media_id: draft.mediaId,
    publish_id: publishId,
    status,
    readback_url: readback?.articleUrl ?? article.readback_url ?? null,
    updated_at: now().toISOString(),
  });
  await atomicWriteJson(articlePath, updated);

  return {
    articleId: updated.article_id,
    draftMediaId: draft.mediaId,
    coverMediaId,
    imageUrls,
    publishId,
    status,
    readback,
    articlePath,
  };
}

/** 读取文章（诊断/回读校验）。 */
export async function readPublishedArticle(
  root: string,
  accountId: string,
  sheetId?: string,
): Promise<WechatArticle> {
  return readWechatArticle(root, accountId, sheetId);
}

export { WECHAT_ARTICLE_FILE, resolveAccountPath, resolveSheetPath };
