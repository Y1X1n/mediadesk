import { randomUUID } from 'node:crypto';
import { mkdir, readFile, stat } from 'node:fs/promises';
import { extname, join } from 'node:path';
import type { ProjectsService } from '../projects/service.js';
import type { Workspace } from '../storage/workspace.js';
import type { MediaService } from '../media/service.js';
import { MediaDeskError, nowIso } from '../infra/errors.js';
import { atomicWriteFile, atomicWriteJson } from '../infra/atomic-write.js';
import { createZip } from '../infra/zip.js';
import { z } from 'zod';
import { sanitizeHtml, stripMarkdown } from './html.js';
import { renderWechatMarkdown, type RenderedWechatArticle } from './markdown.js';

export interface WechatCredentials {
  appId: string;
  appSecret: string;
}

export interface RenderWechatInput {
  projectId: string;
  themeId: string;
  markdown?: string;
  title?: string;
  digest?: string;
}

export interface RenderWechatResult {
  title: string;
  digest: string;
  html: string;
  htmlBody: string;
  themeId: string;
  plainText: string;
}

const TitleVariantsSchema = z.object({
  titles: z.array(z.string().min(1)).min(6).max(6),
  digest: z.string().min(1),
});

export interface WechatTitleVariants {
  titles: string[];
  digest: string;
}

export interface WechatExportResult {
  htmlRelPath: string;
  zipRelPath: string;
  title: string;
}

const IMAGE_MIME_EXT: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
};

function timestampName(): string {
  const date = new Date();
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}_${pad(
    date.getHours(),
  )}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

function maskAppId(appId: string): string {
  if (appId.length <= 6) {
    return '****';
  }
  return `${appId.slice(0, 6)}****${appId.slice(-4)}`;
}

export class WechatService {
  private readonly fetchImpl: typeof fetch;
  private token: { accessToken: string; expiresAt: number } | null = null;

  constructor(
    private readonly projects: ProjectsService,
    private readonly workspace: Workspace,
    private readonly media: MediaService,
    private readonly getCredentials: () => Promise<WechatCredentials | null>,
    options: { fetchImpl?: typeof fetch } = {},
  ) {
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  async render(input: RenderWechatInput): Promise<RenderWechatResult> {
    const project = this.projects.get(input.projectId);
    const markdown =
      input.markdown !== undefined
        ? input.markdown
        : (await this.projects.readScript(input.projectId)).content;
    if (markdown.trim().length === 0) {
      throw new MediaDeskError('ERR_INVALID_ARGUMENT', '当前主稿为空，无法排版。');
    }
    const cache = new Map<string, string | null>();
    const imagePattern = /!\[[^\]]*\]\(([^)\s]+)\)/g;
    const sources = [...markdown.matchAll(imagePattern)].map((match) => match[1] ?? '');
    for (const src of sources) {
      if (cache.has(src)) {
        continue;
      }
      cache.set(src, await this.loadImageAsDataUrl(project.folderRelPath, src));
    }
    const rendered: RenderedWechatArticle = renderWechatMarkdown(markdown, input.themeId, (src) => {
      if (cache.has(src)) {
        return cache.get(src) ?? null;
      }
      if (/^data:image\//i.test(src) || /^https?:\/\//i.test(src)) {
        return src;
      }
      return null;
    });
    const title = (input.title ?? rendered.title ?? project.title).trim();
    const digest = (input.digest ?? rendered.digest).trim();
    const htmlBody = sanitizeHtml(rendered.htmlBody);
    const html = `<!doctype html><html><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" /><title>${title.replace(/</g, '&lt;')}</title></head><body style="margin:0;padding:0;background:#ffffff;">${htmlBody}</body></html>`;
    return {
      title: title.length > 0 ? title : project.title,
      digest,
      html,
      htmlBody,
      themeId: rendered.themeId,
      plainText: stripMarkdown(markdown),
    };
  }

  private async loadImageAsDataUrl(folderRelPath: string, src: string): Promise<string | null> {
    if (/^data:image\//i.test(src) || /^https?:\/\//i.test(src)) {
      return src;
    }
    if (/^[a-z]+:/i.test(src) || src.startsWith('/') || src.includes('..')) {
      return null;
    }
    try {
      const absolute = this.workspace.resolveProjectPath(folderRelPath, src);
      const info = await stat(absolute);
      if (info.size > 10 * 1024 * 1024) {
        return null;
      }
      const bytes = await readFile(absolute);
      const extension = extname(src).toLowerCase();
      const mime =
        extension === '.png' ? 'image/png' : extension === '.webp' ? 'image/webp' : 'image/jpeg';
      return `data:${mime};base64,${bytes.toString('base64')}`;
    } catch {
      return null;
    }
  }

  async suggestTitles(
    projectId: string,
    models: import('../pi/models.js').ModelRegistry,
  ): Promise<WechatTitleVariants> {
    const project = this.projects.get(projectId);
    const script = await this.projects.readScript(projectId);
    if (script.content.trim().length === 0) {
      throw new MediaDeskError('ERR_INVALID_ARGUMENT', '当前主稿为空，无法生成标题。');
    }
    const model = await models.resolveWithFallback('utility');
    const message = await models.models.completeSimple(
      model,
      {
        systemPrompt:
          '你是公众号标题编辑。为给定文章生成 6 组不同风格的备选标题（悬念式、数字式、痛点式、反常识式、故事式、干货式），并给出 120 字内摘要。严格输出 JSON：{"titles":["..."],"digest":"..."}，只输出 JSON。',
        messages: [
          {
            role: 'user',
            content: `项目：${project.title}
主稿：
${script.content.slice(0, 3000)}`,
            timestamp: Date.now(),
          },
        ],
      },
      { maxTokens: 1200, signal: AbortSignal.timeout(60_000) },
    );
    if (message.stopReason === 'error' || message.stopReason === 'aborted') {
      throw new MediaDeskError(
        'ERR_PROVIDER_REQUEST',
        message.errorMessage ?? '标题生成失败，请检查模型配置。',
      );
    }
    const raw = message.content
      .filter((block) => block.type === 'text')
      .map((block) => (block.type === 'text' ? block.text : ''))
      .join('')
      .trim();
    const start = raw.indexOf('{');
    const end = raw.lastIndexOf('}');
    if (start === -1 || end <= start) {
      throw new MediaDeskError('ERR_PROVIDER_REQUEST', '标题生成结果不是合法 JSON。');
    }
    const parsed = TitleVariantsSchema.safeParse(JSON.parse(raw.slice(start, end + 1)));
    if (!parsed.success) {
      throw new MediaDeskError('ERR_PROVIDER_REQUEST', '标题生成结果结构不符合约定。');
    }
    return parsed.data;
  }

  async exportHtmlZip(input: RenderWechatInput): Promise<WechatExportResult> {
    const project = this.projects.get(input.projectId);
    const rendered = await this.render(input);
    const stamp = timestampName();
    const relDir = `exports/wechat_${stamp}`;
    const absoluteDir = this.workspace.resolveProjectPath(project.folderRelPath, relDir);
    await mkdir(absoluteDir, { recursive: true });
    await atomicWriteFile(join(absoluteDir, 'article.html'), rendered.html);
    const manifest = {
      title: rendered.title,
      digest: rendered.digest,
      themeId: rendered.themeId,
      generatedAt: nowIso(),
      format: 'wechat-html',
    };
    await atomicWriteJson(join(absoluteDir, 'manifest.json'), manifest);
    const zipBytes = createZip([
      { name: 'article.html', data: rendered.html },
      { name: 'manifest.json', data: `${JSON.stringify(manifest, null, 2)}\n` },
    ]);
    const zipRelPath = `exports/wechat_${stamp}.zip`;
    await atomicWriteFile(
      this.workspace.resolveProjectPath(project.folderRelPath, zipRelPath),
      zipBytes,
    );
    return {
      htmlRelPath: `${relDir}/article.html`,
      zipRelPath,
      title: rendered.title,
    };
  }

  async info(): Promise<{
    appIdMasked: string;
    appIdConfigured: boolean;
    secretConfigured: boolean;
  }> {
    const credentials = await this.getCredentials();
    return {
      appIdMasked: credentials === null ? '' : maskAppId(credentials.appId),
      appIdConfigured: credentials !== null && credentials.appId.trim().length > 0,
      secretConfigured: credentials !== null && credentials.appSecret.trim().length > 0,
    };
  }

  async syncAccessToken(): Promise<string | null> {
    const credentials = await this.getCredentials();
    if (
      credentials === null ||
      credentials.appId.trim().length === 0 ||
      credentials.appSecret.trim().length === 0
    ) {
      return null;
    }
    return this.accessToken();
  }

  private async accessToken(force = false): Promise<string> {
    if (!force && this.token !== null && this.token.expiresAt > Date.now() + 60_000) {
      return this.token.accessToken;
    }
    const credentials = await this.getCredentials();
    if (
      credentials === null ||
      credentials.appId.length === 0 ||
      credentials.appSecret.length === 0
    ) {
      throw new MediaDeskError(
        'ERR_PROVIDER_AUTH',
        '尚未配置公众号 AppID / AppSecret，请在设置页或发布页配置后再推送草稿。',
      );
    }
    const url = `https://api.weixin.qq.com/cgi-bin/token?grant_type=client_credential&appid=${encodeURIComponent(credentials.appId)}&secret=${encodeURIComponent(credentials.appSecret)}`;
    const response = await this.fetchImpl(url, { signal: AbortSignal.timeout(20_000) });
    const text = await response.text();
    if (text.trim().length === 0) {
      throw new MediaDeskError('ERR_PROVIDER_REQUEST', '公众号 token 接口返回空响应体。');
    }
    let parsed: { access_token?: string; expires_in?: number; errcode?: number; errmsg?: string };
    try {
      parsed = JSON.parse(text) as typeof parsed;
    } catch {
      throw new MediaDeskError('ERR_PROVIDER_REQUEST', '公众号 token 接口返回非 JSON 响应。');
    }
    if (typeof parsed.access_token !== 'string' || parsed.access_token.length === 0) {
      throw new MediaDeskError(
        'ERR_PROVIDER_AUTH',
        `公众号 token 获取失败：${parsed.errmsg ?? `errcode ${parsed.errcode ?? '未知'}`}`,
      );
    }
    this.token = {
      accessToken: parsed.access_token,
      expiresAt: Date.now() + Math.max(60, parsed.expires_in ?? 7200) * 1000,
    };
    return parsed.access_token;
  }

  private async uploadInlineImage(
    token: string,
    bytes: Uint8Array,
    mimeType: string,
  ): Promise<string> {
    const extension = IMAGE_MIME_EXT[mimeType] ?? 'png';
    const form = new FormData();
    // 修复旧版 bug：filename 必须带扩展名，不能使用 alt 文本。
    form.append(
      'media',
      new Blob([new Uint8Array(bytes)], { type: mimeType }),
      `inline-${randomUUID().slice(0, 8)}.${extension}`,
    );
    const response = await this.fetchImpl(
      `https://api.weixin.qq.com/cgi-bin/media/uploadimg?access_token=${encodeURIComponent(token)}`,
      { method: 'POST', body: form, signal: AbortSignal.timeout(60_000) },
    );
    const text = await response.text();
    let parsed: { url?: string; errcode?: number; errmsg?: string };
    try {
      parsed = JSON.parse(text) as typeof parsed;
    } catch {
      throw new MediaDeskError('ERR_PROVIDER_REQUEST', '公众号图片上传返回非 JSON 响应。');
    }
    if (typeof parsed.url !== 'string' || parsed.url.length === 0) {
      throw new MediaDeskError(
        'ERR_PROVIDER_REQUEST',
        `公众号图片上传失败：${parsed.errmsg ?? `errcode ${parsed.errcode ?? '未知'}`}`,
      );
    }
    return parsed.url;
  }

  private async uploadCoverMaterial(
    token: string,
    bytes: Uint8Array,
    mimeType: string,
  ): Promise<string> {
    const extension = IMAGE_MIME_EXT[mimeType] ?? 'jpg';
    const form = new FormData();
    form.append(
      'media',
      new Blob([new Uint8Array(bytes)], { type: mimeType }),
      `cover-${randomUUID().slice(0, 8)}.${extension}`,
    );
    const response = await this.fetchImpl(
      `https://api.weixin.qq.com/cgi-bin/material/add_material?access_token=${encodeURIComponent(token)}&type=image`,
      { method: 'POST', body: form, signal: AbortSignal.timeout(60_000) },
    );
    const text = await response.text();
    let parsed: { media_id?: string; errcode?: number; errmsg?: string };
    try {
      parsed = JSON.parse(text) as typeof parsed;
    } catch {
      throw new MediaDeskError('ERR_PROVIDER_REQUEST', '公众号封面上传返回非 JSON 响应。');
    }
    if (typeof parsed.media_id !== 'string' || parsed.media_id.length === 0) {
      throw new MediaDeskError(
        'ERR_PROVIDER_REQUEST',
        `公众号封面上传失败：${parsed.errmsg ?? `errcode ${parsed.errcode ?? '未知'}`}`,
      );
    }
    return parsed.media_id;
  }

  private static TOKEN_ERROR_CODES = new Set([40001, 40014, 42001, 42007, -1]);

  private async draftAdd(
    token: string,
    body: unknown,
  ): Promise<{ media_id?: string; errcode?: number; errmsg?: string }> {
    const response = await this.fetchImpl(
      `https://api.weixin.qq.com/cgi-bin/draft/add?access_token=${encodeURIComponent(token)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(60_000),
      },
    );
    const text = await response.text();
    if (text.trim().length === 0) {
      throw new MediaDeskError('ERR_PROVIDER_REQUEST', '公众号草稿接口返回空响应体。');
    }
    try {
      return JSON.parse(text) as { media_id?: string; errcode?: number; errmsg?: string };
    } catch {
      throw new MediaDeskError('ERR_PROVIDER_REQUEST', '公众号草稿接口返回非 JSON 响应。');
    }
  }

  async pushDraft(input: {
    projectId: string;
    themeId: string;
    title?: string;
    digest?: string;
    coverAssetId?: string;
  }): Promise<{ mediaId: string }> {
    const rendered = await this.render(input);
    let html = rendered.htmlBody;

    let token = await this.accessToken();
    const uploadImages = async (accessToken: string): Promise<{ html: string; token: string }> => {
      let current = accessToken;
      const imagePattern = /src="(data:(image\/[a-z+]+);base64,([A-Za-z0-9+/=]+))"/g;
      let mutated = html;
      for (const match of [...html.matchAll(imagePattern)]) {
        const mime = match[2] ?? 'image/png';
        const base64 = match[3] ?? '';
        try {
          current = await this.accessToken();
          const url = await this.uploadInlineImage(
            current,
            new Uint8Array(Buffer.from(base64, 'base64')),
            mime,
          );
          mutated = mutated.replace(match[1] ?? '', url);
        } catch (error) {
          if (error instanceof MediaDeskError) {
            throw error;
          }
          throw new MediaDeskError('ERR_PROVIDER_REQUEST', '公众号正文图片上传失败。');
        }
      }
      return { html: mutated, token: current };
    };
    const uploaded = await uploadImages(token);
    html = uploaded.html;
    token = uploaded.token;

    let thumbMediaId: string | undefined;
    const cover = await this.findCover(input.projectId, input.coverAssetId);
    if (cover !== null) {
      thumbMediaId = await this.uploadCoverMaterial(token, cover.bytes, cover.mimeType);
    }

    const payload = {
      articles: [
        {
          title: rendered.title.slice(0, 64),
          author: '',
          digest: rendered.digest.slice(0, 120),
          content: html,
          content_source_url: '',
          ...(thumbMediaId === undefined ? {} : { thumb_media_id: thumbMediaId }),
          need_open_comment: 0,
          only_fans_can_comment: 0,
        },
      ],
    };
    let result = await this.draftAdd(token, payload);
    if (result.errcode !== undefined && WechatService.TOKEN_ERROR_CODES.has(result.errcode)) {
      token = await this.accessToken(true);
      result = await this.draftAdd(token, payload);
    }
    if (typeof result.media_id !== 'string' || result.media_id.length === 0) {
      throw new MediaDeskError(
        'ERR_PROVIDER_REQUEST',
        `公众号草稿推送失败：${result.errmsg ?? `errcode ${result.errcode ?? '未知'}`}`,
      );
    }
    return { mediaId: result.media_id };
  }

  private async findCover(
    projectId: string,
    coverAssetId?: string,
  ): Promise<{ bytes: Uint8Array; mimeType: string } | null> {
    const assets = this.media.listAssets(projectId);
    const candidates = assets.filter((asset) => asset.kind === 'cover' || asset.kind === 'image');
    const asset =
      coverAssetId !== undefined && coverAssetId.length > 0
        ? candidates.find((item) => item.id === coverAssetId)
        : (candidates.find((item) => item.meta['isCover'] === true) ?? candidates[0]);
    if (asset === undefined) {
      return null;
    }
    try {
      const bytes = await readFile(this.media.assetAbsolutePath(asset));
      const extension = extname(asset.filename).toLowerCase();
      const mimeType =
        extension === '.png' ? 'image/png' : extension === '.webp' ? 'image/webp' : 'image/jpeg';
      return { bytes: new Uint8Array(bytes), mimeType };
    } catch {
      return null;
    }
  }
}
