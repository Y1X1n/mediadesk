import { createHash } from 'node:crypto';
import { MdeskError } from '@mediadesk/core';
import {
  wechatError,
  WECHAT_CREDENTIAL_MISSING,
  WECHAT_IP_NOT_ALLOWED,
  WECHAT_LIMIT,
  WECHAT_AUTH_FAILED,
  WECHAT_API_FAILED,
  WECHAT_IMAGE,
  type WechatErrorCode,
} from '../errors.js';

/**
 * 微信公众号官方 API 适配器（V22-WX2 / Issue #47）。
 *
 * 依据 docs/DEV_SPEC_v2.2.md §6.2（ADR-0013）：
 * - 凭据：AppID（非密）+ AppSecret（调用方从 safeStorage 解密后注入，**本模块不落盘/不打印**）。
 * - 所有请求经注入 fetch（离线 fixture 可测），超时/错误统一映射。
 * - 无凭据 → 全链禁用（MD_WECHAT_CREDENTIAL_MISSING），不伪造。
 * - access_token 缓存于内存（提前 5 分钟过期），过期/401 后刷新一次。
 * - 发布仅认证主体；40164 = 出口 IP 不在白名单，给出可操作诊断。
 */

export const WECHAT_API_BASE = 'https://api.weixin.qq.com';

/** access_token 提前刷新余量：5 分钟（官方有效期一般 7200s）。 */
export const WECHAT_TOKEN_REFRESH_AHEAD_MS = 300_000;

/** 官方错误码 → 可操作诊断（中文）。 */
export const WECHAT_ERROR_HINTS: Record<number, { code: WechatErrorCode; hint: string }> = {
  40164: { code: WECHAT_IP_NOT_ALLOWED, hint: '出口 IP 不在公众号后台 IP 白名单；在「设置与开发→基本配置→IP 白名单」加入当前出口 IP，或改用仅草稿/手工' },
  40125: { code: WECHAT_AUTH_FAILED, hint: 'AppSecret 无效；在公众号后台重置 AppSecret 后重新填写（不重试）' },
  40013: { code: WECHAT_AUTH_FAILED, hint: 'AppID 非法；核对公众号 AppID' },
  45009: { code: WECHAT_LIMIT, hint: '接口调用超过当日/当月配额；稍后再试或降低频率' },
  53503: { code: WECHAT_AUTH_FAILED, hint: '该公众号未认证，无法调用发布接口；仅可保存草稿/手工发布' },
  53504: { code: WECHAT_AUTH_FAILED, hint: '该账号未获得发布权限（个人/未认证企业）；仅可保存草稿/手工发布' },
  53505: { code: WECHAT_API_FAILED, hint: '发布被拒绝（内容/资质）；检查内容合规与账号资质' },
};

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface WechatCredentials {
  appId: string;
  /** 由调用方从 safeStorage 解密注入；本模块绝不写盘/打日志。 */
  appSecret: string;
}

export interface WechatApiOptions {
  /** 未提供凭据 = 全链禁用（不发起任何请求）。 */
  credentials?: WechatCredentials | null;
  fetchImpl?: FetchLike;
  timeoutMs?: number;
  /** 注入时钟（token 过期/测试）。 */
  now?: () => Date;
  /** 仅测试/诊断：记录请求路径（不含 token/secret）。 */
  logger?: { debug(event: string, fields?: Record<string, unknown>): void };
}

export interface AccessTokenState {
  token: string;
  expiresAt: number;
}

export interface UploadImageResult {
  url: string;
}

export interface DraftResult {
  mediaId: string;
}

export interface PublishResult {
  publishId: string;
  /** 提交成功≠发布成功；需回读。 */
  status: 'submitted';
}

export type PublishStatus = 0 | 1 | 2 | 3 | 4 | 5 | 6;

export interface PublishReadback {
  publishId: string;
  status: PublishStatus;
  statusLabel: string;
  articleUrl: string | null;
  failReason: string | null;
}

/** 发布状态 0–6 语义（提交成功≠完成）。 */
export const PUBLISH_STATUS_LABELS: Record<PublishStatus, string> = {
  0: '发布成功',
  1: '发布中',
  2: '原创声明失败',
  3: '常规失败',
  4: '平台审核不通过',
  5: '发布成功后用户删除',
  6: '内容被系统封禁',
};

/** 内容长度限制（官方）。 */
export const WECHAT_LIMITS = {
  titleMax: 32,
  authorMax: 16,
  digestMax: 120,
  contentMaxChars: 20_000,
  contentMaxBytes: 1_000_000,
  imageMaxBytes: 1_000_000,
} as const;

function sha8(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex').slice(0, 8);
}

export class WechatApiClient {
  private readonly options: WechatApiOptions;
  private token: AccessTokenState | undefined;

  constructor(options: WechatApiOptions) {
    this.options = options;
  }

  /** 是否已配置凭据（只读判断，不返回值）。 */
  isConfigured(): boolean {
    return (
      this.options.credentials !== undefined &&
      this.options.credentials !== null &&
      this.options.credentials.appId.trim() !== '' &&
      this.options.credentials.appSecret.trim() !== ''
    );
  }

  private assertConfigured(): WechatCredentials {
    if (!this.isConfigured()) {
      throw wechatError(WECHAT_CREDENTIAL_MISSING, '未配置公众号凭据（AppID/AppSecret），发布链路已禁用', {
        remediation: '在连接器设置填写公众号 AppID 与 AppSecret（密文），或仅保存草稿/手工发布',
        details: { reason: 'credential_missing' },
      });
    }
    return this.options.credentials as WechatCredentials;
  }

  private nowMs(): number {
    return (this.options.now?.() ?? new Date()).getTime();
  }

  private async callJson(
    path: string,
    init: { method?: 'GET' | 'POST'; body?: string | Uint8Array; headers?: Record<string, string> },
  ): Promise<Record<string, unknown>> {
    const timeoutMs = this.options.timeoutMs ?? 30_000;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error('timeout')), timeoutMs);
    const fetchImpl = this.options.fetchImpl ?? (globalThis.fetch as FetchLike);
    try {
      const response = await fetchImpl(`${WECHAT_API_BASE}${path}`, {
        method: init.method ?? 'GET',
        headers: init.headers ?? {},
        signal: controller.signal,
        ...(init.body === undefined ? {} : { body: init.body as NonNullable<RequestInit['body']> }),
      });
      const text = await response.text();
      let body: Record<string, unknown>;
      try {
        body = (text.trim() === '' ? {} : (JSON.parse(text) as Record<string, unknown>)) as Record<
          string,
          unknown
        >;
      } catch {
        throw wechatError(WECHAT_API_FAILED, '公众号接口返回非 JSON', {
          details: { path: path.split('?')[0], status: response.status },
        });
      }
      const errcode = body['errcode'];
      if (typeof errcode === 'number' && errcode !== 0) {
        this.throwApiError(errcode, body['errmsg'], path);
      }
      return body;
    } catch (error) {
      if (error instanceof MdeskError) {
        throw error;
      }
      throw wechatError(WECHAT_API_FAILED, '公众号接口请求失败', {
        cause: error,
        remediation: '检查网络与出口 IP 后重试；认证错误不会自动重试',
        details: { path: path.split('?')[0] },
      });
    } finally {
      clearTimeout(timer);
    }
  }

  private throwApiError(errcode: number, errmsg: unknown, path: string): never {
    const mapped = WECHAT_ERROR_HINTS[errcode];
    const message = typeof errmsg === 'string' && errmsg.trim() !== '' ? errmsg.trim() : `errcode ${String(errcode)}`;
    const code = mapped?.code ?? WECHAT_API_FAILED;
    throw wechatError(code, `公众号接口错误 ${String(errcode)}: ${message}`, {
      remediation: mapped?.hint ?? '检查请求参数与账号资质后重试',
      details: { errcode, errmsg: message, path: path.split('?')[0] },
    });
  }

  /** 获取 access_token（内存缓存；过期或强制时刷新）。token 只存内存，不写日志/文件。 */
  async getAccessToken(options: { force?: boolean } = {}): Promise<string> {
    const credentials = this.assertConfigured();
    if (!options.force && this.token !== undefined && this.token.expiresAt > this.nowMs()) {
      return this.token.token;
    }
    const path = `/cgi-bin/token?grant_type=client_credential&appid=${encodeURIComponent(
      credentials.appId,
    )}&secret=${encodeURIComponent(credentials.appSecret)}`;
    const body = await this.callJson(path, { method: 'GET' });
    const token = body['access_token'];
    const expiresIn = body['expires_in'];
    if (typeof token !== 'string' || token === '') {
      throw wechatError(WECHAT_AUTH_FAILED, '公众号未返回 access_token', {
        remediation: '核对 AppID/AppSecret；认证错误不重试',
        details: { reason: 'token_missing' },
      });
    }
    // 提前 5 分钟过期，避免临界；短有效期不后延，立即过期并下次刷新。
    const ttlMs =
      (typeof expiresIn === 'number' && expiresIn > 0 ? expiresIn : 7200) * 1000 -
      WECHAT_TOKEN_REFRESH_AHEAD_MS;
    this.token = { token, expiresAt: this.nowMs() + Math.max(ttlMs, 0) };
    this.options.logger?.debug('wechat.token', { token_hash: sha8(token) });
    return token;
  }

  /** 上传正文图片（jpg/png ≤1MB）→ 微信 URL。 */
  async uploadContentImage(input: {
    filename: string;
    bytes: Uint8Array;
    contentType?: string;
  }): Promise<UploadImageResult> {
    this.assertConfigured();
    if (input.bytes.byteLength > WECHAT_LIMITS.imageMaxBytes) {
      throw wechatError(WECHAT_IMAGE, '图片超过 1MB', {
        remediation: '压缩图片到 1MB 以内后重试',
        details: { bytes: input.bytes.byteLength, max: WECHAT_LIMITS.imageMaxBytes },
      });
    }
    const lower = input.filename.toLowerCase();
    if (!/\.(jpe?g|png)$/.test(lower)) {
      throw wechatError(WECHAT_IMAGE, '仅支持 jpg/png 图片', {
        details: { filename: input.filename },
      });
    }
    const token = await this.getAccessToken();
    const boundary = `----mediadesk-wx-${sha8(input.filename + String(input.bytes.byteLength))}`;
    const head = Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="media"; filename="${input.filename}"\r\nContent-Type: ${input.contentType ?? (lower.endsWith('.png') ? 'image/png' : 'image/jpeg')}\r\n\r\n`,
      'utf8',
    );
    const tail = Buffer.from(`\r\n--${boundary}--\r\n`, 'utf8');
    const body = new Uint8Array(Buffer.concat([head, Buffer.from(input.bytes), tail]));
    const result = await this.callJson(`/cgi-bin/media/uploadimg?access_token=${token}`, {
      method: 'POST',
      body,
      headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
    });
    const url = result['url'];
    if (typeof url !== 'string' || url === '') {
      throw wechatError(WECHAT_IMAGE, '图片上传未返回 URL', { details: { filename: input.filename } });
    }
    return { url };
  }

  /** 上传永久封面素材（thumb_media_id）。 */
  async uploadCoverMaterial(input: {
    filename: string;
    bytes: Uint8Array;
    contentType?: string;
  }): Promise<{ mediaId: string; url: string }> {
    this.assertConfigured();
    const lower = input.filename.toLowerCase();
    if (!/\.(jpe?g|png)$/.test(lower)) {
      throw wechatError(WECHAT_IMAGE, '封面仅支持 jpg/png', { details: { filename: input.filename } });
    }
    const token = await this.getAccessToken();
    const boundary = `----mediadesk-wx-cover-${sha8(input.filename)}`;
    const head = Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="media"; filename="${input.filename}"\r\nContent-Type: ${input.contentType ?? (lower.endsWith('.png') ? 'image/png' : 'image/jpeg')}\r\n\r\n`,
      'utf8',
    );
    const tail = Buffer.from(`\r\n--${boundary}--\r\n`, 'utf8');
    const body = new Uint8Array(Buffer.concat([head, Buffer.from(input.bytes), tail]));
    const result = await this.callJson(
      `/cgi-bin/material/add_material?access_token=${token}&type=image`,
      { method: 'POST', body, headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } },
    );
    const mediaId = result['media_id'];
    if (typeof mediaId !== 'string' || mediaId === '') {
      throw wechatError(WECHAT_IMAGE, '封面上传未返回 media_id', { details: { filename: input.filename } });
    }
    return { mediaId, url: typeof result['url'] === 'string' ? result['url'] : '' };
  }

  /** 校验草稿字段（title/author/digest/正文长度）。 */
  validateDraft(input: {
    title: string;
    author: string;
    digest: string;
    content: string;
  }): void {
    const chars = Array.from(input.content).length;
    if (Array.from(input.title).length > WECHAT_LIMITS.titleMax) {
      throw wechatError(WECHAT_LIMIT, `标题超过 ${String(WECHAT_LIMITS.titleMax)} 字`, {
        details: { field: 'title', max: WECHAT_LIMITS.titleMax },
      });
    }
    if (Array.from(input.author).length > WECHAT_LIMITS.authorMax) {
      throw wechatError(WECHAT_LIMIT, `作者超过 ${String(WECHAT_LIMITS.authorMax)} 字`, {
        details: { field: 'author', max: WECHAT_LIMITS.authorMax },
      });
    }
    if (Array.from(input.digest).length > WECHAT_LIMITS.digestMax) {
      throw wechatError(WECHAT_LIMIT, `摘要超过 ${String(WECHAT_LIMITS.digestMax)} 字`, {
        details: { field: 'digest', max: WECHAT_LIMITS.digestMax },
      });
    }
    if (chars > WECHAT_LIMITS.contentMaxChars) {
      throw wechatError(WECHAT_LIMIT, `正文超过 ${String(WECHAT_LIMITS.contentMaxChars)} 字符`, {
        details: { field: 'content', chars },
      });
    }
    if (Buffer.byteLength(input.content, 'utf8') > WECHAT_LIMITS.contentMaxBytes) {
      throw wechatError(WECHAT_LIMIT, '正文超过 1MB', { details: { field: 'content' } });
    }
  }

  /** 新增草稿 → media_id。 */
  async addDraft(input: {
    title: string;
    author: string;
    digest: string;
    content: string;
    thumbMediaId: string;
    /** 2.35:1 居中裁剪百分比（cover_info.crop_percent_list）。 */
    cropPercent?: { left: number; right: number; top: number; bottom: number };
    contentSourceUrl?: string;
  }): Promise<DraftResult> {
    this.assertConfigured();
    this.validateDraft(input);
    const token = await this.getAccessToken();
    const articles = {
      articles: [
        {
          title: input.title,
          author: input.author,
          digest: input.digest,
          content: input.content,
          thumb_media_id: input.thumbMediaId,
          need_open_comment: 0,
          only_fans_can_comment: 0,
          ...(input.contentSourceUrl === undefined ? {} : { content_source_url: input.contentSourceUrl }),
          ...(input.cropPercent === undefined
            ? {}
            : {
                cover_info: {
                  crop_percent_list: [
                    {
                      ratio: '2.35_1',
                      crop_percent: `0.000000,${String(input.cropPercent.top)},0.000000,${String(input.cropPercent.bottom)}`,
                    },
                  ],
                },
              }),
        },
      ],
    };
    const result = await this.callJson(`/cgi-bin/draft/add?access_token=${token}`, {
      method: 'POST',
      body: JSON.stringify(articles),
      headers: { 'content-type': 'application/json' },
    });
    const mediaId = result['media_id'];
    if (typeof mediaId !== 'string' || mediaId === '') {
      throw wechatError(WECHAT_API_FAILED, '草稿新增未返回 media_id', { details: { reason: 'draft_missing' } });
    }
    return { mediaId };
  }

  /** 更新已有草稿（同 media_id）。 */
  async updateDraft(
    mediaId: string,
    input: Parameters<WechatApiClient['addDraft']>[0],
  ): Promise<DraftResult> {
    this.assertConfigured();
    this.validateDraft(input);
    const token = await this.getAccessToken();
    const result = await this.callJson(`/cgi-bin/draft/update?access_token=${token}`, {
      method: 'POST',
      body: JSON.stringify({
        media_id: mediaId,
        index: 0,
        articles: {
          title: input.title,
          author: input.author,
          digest: input.digest,
          content: input.content,
          thumb_media_id: input.thumbMediaId,
        },
      }),
      headers: { 'content-type': 'application/json' },
    });
    void result;
    return { mediaId };
  }

  /** 提交发布（仅认证主体）→ publish_id；提交成功≠完成。 */
  async submitPublish(mediaId: string): Promise<PublishResult> {
    this.assertConfigured();
    const token = await this.getAccessToken();
    const result = await this.callJson(`/cgi-bin/freepublish/submit?access_token=${token}`, {
      method: 'POST',
      body: JSON.stringify({ media_id: mediaId }),
      headers: { 'content-type': 'application/json' },
    });
    const publishId = result['publish_id'];
    if (typeof publishId !== 'string' || publishId === '') {
      throw wechatError(WECHAT_API_FAILED, '发布提交未返回 publish_id', { details: { reason: 'publish_missing' } });
    }
    return { publishId, status: 'submitted' };
  }

  /** 回读发布状态（0–6）。 */
  async getPublishStatus(publishId: string): Promise<PublishReadback> {
    this.assertConfigured();
    const token = await this.getAccessToken();
    const result = await this.callJson(
      `/cgi-bin/freepublish/get?access_token=${token}`,
      { method: 'POST', body: JSON.stringify({ publish_id: publishId }), headers: { 'content-type': 'application/json' } },
    );
    const rawStatus = result['publish_status'];
    const status = (typeof rawStatus === 'number' && rawStatus >= 0 && rawStatus <= 6 ? rawStatus : 3) as PublishStatus;
    const detail = result['article_detail'];
    let articleUrl: string | null = null;
    if (typeof detail === 'object' && detail !== null) {
      const items = (detail as { item?: unknown }).item;
      if (Array.isArray(items) && items.length > 0) {
        const first = items[0] as { article_url?: unknown };
        if (typeof first.article_url === 'string' && first.article_url !== '') {
          articleUrl = first.article_url;
        }
      }
    }
    let failReason: string | null = null;
    const failIdx = result['fail_idx'];
    if (Array.isArray(failIdx) && failIdx.length > 0) {
      failReason = `第 ${failIdx.map((value) => String(value)).join('、')} 篇未通过`;
    } else if (typeof result['errmsg'] === 'string' && status !== 0) {
      failReason = result['errmsg'];
    }
    return {
      publishId,
      status,
      statusLabel: PUBLISH_STATUS_LABELS[status],
      articleUrl,
      failReason,
    };
  }
}
