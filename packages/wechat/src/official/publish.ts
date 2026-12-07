import { createHash } from 'node:crypto';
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

/** 文章内容指纹：标题/作者/摘要/正文/图片路径；用于已发布按内容判重（不重复提交）。 */
export function wechatContentHash(article: WechatArticle): string {
  return createHash('sha256')
    .update(
      [
        article.title,
        article.author,
        article.digest,
        article.html,
        ...article.images.map((image) => image.path),
      ].join('\n'),
      'utf8',
    )
    .digest('hex');
}

/** 发布编排步骤（桌面进度条/错误重试共用；不含密钥）。 */
export type WechatPublishStep =
  | 'read'
  | 'upload_image'
  | 'upload_cover'
  | 'draft'
  | 'publish'
  | 'readback'
  | 'done';

export interface WechatPublishProgress {
  step: WechatPublishStep;
  /** 图片转存进度（1 起）。 */
  index?: number;
  total?: number;
}

/** 封面原图（jpg/png ≤1MB）；由调用方从工作区读取，不经渲染进程传输。 */
export interface WechatCoverUpload {
  filename: string;
  bytes: Uint8Array;
  contentType?: string;
}

export interface PublishArticleOptions {
  root: string;
  accountId: string;
  sheetId?: string;
  client: WechatApiClient;
  /** 是否提交发布；false 时只保存草稿（未认证/无白名单场景）。 */
  publish?: boolean;
  /** 文章未绑定 cover_media_id 时上传永久封面素材。 */
  cover?: WechatCoverUpload;
  /** 步骤进度回调（仅本地；不含 token/secret）。 */
  onProgress?: (progress: WechatPublishProgress) => void;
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
  /** 命中已发布内容（按内容哈希判重，未重复提交）。 */
  alreadySubmitted: boolean;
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
  options.onProgress?.({ step: 'read' });

  // 服务端幂等：已成功发布且内容未变 → 直接返回既有结果，不重复提交。
  const contentHash = wechatContentHash(article);
  if (
    options.publish !== false &&
    article.status === 'ready' &&
    article.publish_id !== null &&
    article.publish_id !== undefined &&
    article.published_content_hash === contentHash
  ) {
    options.onProgress?.({ step: 'done' });
    return {
      articleId: article.article_id,
      draftMediaId: article.draft_media_id ?? '',
      coverMediaId: article.cover_media_id ?? null,
      imageUrls: article.image_media_ids ?? [],
      publishId: article.publish_id,
      status: 'ready',
      readback: {
        status: 0,
        statusLabel: '已发布',
        articleUrl: article.readback_url ?? null,
      },
      alreadySubmitted: true,
      articlePath,
    };
  }

  // 上传正文图片（仅本地图片；外链图片不抓取，保留原 URL 并告警）。
  // 已转存映射（article.image_uploads）复用：失败重试不重复上传。
  const imageUrls: string[] = [];
  const imageMediaIds: string[] = [];
  const uploads = new Map<string, string>(
    (article.image_uploads ?? []).map((entry) => [entry.path, entry.url]),
  );
  const localImageTotal = article.images.filter((image) => !image.external).length;
  let uploadedImages = 0;
  let content = article.html;
  for (const image of article.images) {
    if (image.external) {
      continue;
    }
    uploadedImages += 1;
    options.onProgress?.({ step: 'upload_image', index: uploadedImages, total: localImageTotal });
    const cached = uploads.get(image.path);
    if (cached !== undefined) {
      imageUrls.push(cached);
      imageMediaIds.push(cached);
      content = content.split(image.path).join(cached);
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
    uploads.set(image.path, uploaded.url);
    // 将本地相对路径替换为微信 URL（正文引用）。
    content = content.split(image.path).join(uploaded.url);
    // 每张成功转存后立即写回映射：后续图片/发布失败时保留已上传，重试不重复转存。
    await atomicWriteJson(
      articlePath,
      parseWechatArticle({
        ...article,
        image_media_ids: imageMediaIds,
        image_uploads: [...uploads.entries()].map(([path, url]) => ({ path, url })),
        updated_at: now().toISOString(),
      }),
    );
  }

  // 封面：已有 cover_media_id 复用；否则上传调用方提供的 jpg/png 封面（2.35:1 裁切）。
  let coverMediaId: string | null = article.cover_media_id ?? null;
  if (coverMediaId === null && options.cover !== undefined) {
    options.onProgress?.({ step: 'upload_cover' });
    const uploadedCover = await options.client.uploadCoverMaterial(options.cover);
    coverMediaId = uploadedCover.mediaId;
  }
  if (coverMediaId === null && options.publish !== false) {
    throw wechatError(WECHAT_IMAGE, '发布需要封面 thumb_media_id（请先生成并上传 2.35:1 PNG 封面）', {
      remediation: '在画布生成封面并上传永久素材后重试',
      details: { field: 'cover_media_id' },
    });
  }
  const thumbMediaId = coverMediaId ?? '';

  options.onProgress?.({ step: 'draft' });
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

  // 内容已变更（与上次发布指纹不同）视为新稿：清空旧 publish_id，允许重新提交；
  // 同内容重试（回读失败）才复用 publish_id，避免重复提交。
  const contentChanged =
    article.published_content_hash !== null &&
    article.published_content_hash !== undefined &&
    article.published_content_hash !== contentHash;
  let publishId: string | null = contentChanged ? null : (article.publish_id ?? null);
  let readback: PublishArticleResult['readback'] = null;
  let status: 'draft' | 'ready' = 'draft';
  if (options.publish !== false) {
    // 已提交但未回读成功（上次失败）时复用 publish_id，不重复提交。
    if (publishId === null) {
      options.onProgress?.({ step: 'publish' });
      const submitted = await options.client.submitPublish(draft.mediaId);
      publishId = submitted.publishId;
      // 先落 publish_id，再回读；回读失败时重试也不会再次提交。
      const provisional: WechatArticle = parseWechatArticle({
        ...article,
        cover_media_id: coverMediaId,
        image_media_ids: imageMediaIds,
        image_uploads: [...uploads.entries()].map(([path, url]) => ({ path, url })),
        draft_media_id: draft.mediaId,
        publish_id: publishId,
        status: 'draft',
        updated_at: now().toISOString(),
      });
      await atomicWriteJson(articlePath, provisional);
    }
    options.onProgress?.({ step: 'readback' });
    const state = await options.client.getPublishStatus(publishId);
    readback = { status: state.status, statusLabel: state.statusLabel, articleUrl: state.articleUrl };
    status = state.status === 0 ? 'ready' : 'draft';
  }

  const updated: WechatArticle = parseWechatArticle({
    ...article,
    cover_media_id: coverMediaId,
    image_media_ids: imageMediaIds,
    image_uploads: [...uploads.entries()].map(([path, url]) => ({ path, url })),
    draft_media_id: draft.mediaId,
    publish_id: publishId,
    status,
    // 仅发布成功（回读 status=0）才记录内容指纹；失败/部分发布不写，便于重试。
    published_content_hash: status === 'ready' ? contentHash : (article.published_content_hash ?? null),
    readback_url: readback?.articleUrl ?? article.readback_url ?? null,
    // 成功清空上次失败原因；失败由调用方写入（本函数抛错前保留旧值）。
    last_error: status === 'ready' ? null : (article.last_error ?? null),
    updated_at: now().toISOString(),
  });
  await atomicWriteJson(articlePath, updated);
  options.onProgress?.({ step: 'done' });

  return {
    articleId: updated.article_id,
    draftMediaId: draft.mediaId,
    coverMediaId,
    imageUrls,
    publishId,
    status,
    readback,
    alreadySubmitted: false,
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
