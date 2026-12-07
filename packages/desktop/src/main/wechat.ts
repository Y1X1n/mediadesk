import { readFile } from 'node:fs/promises';
import { basename, extname } from 'node:path';
import { safeStorage } from 'electron';
import {
  MdeskError,
  WECHAT_THEME_LABELS,
  parseSheet,
  resolveSheetPath,
} from '@mediadesk/core';
import {
  ConnectorStore,
  SafeStorageSecretStore,
  capabilityFor,
  createElectronSafeStorageBackend,
} from '@mediadesk/connectors';
import {
  WechatApiClient,
  assertNoScript,
  buildWechatCover,
  publishWechatArticle,
  readWechatArticle,
  type FetchLike,
  type WechatCoverUpload,
  type WechatPublishStep,
} from '@mediadesk/wechat';
import type {
  WechatArticlePreviewDto,
  WechatCredentialStatusDto,
  WechatPublishInput,
  WechatPublishProgressDto,
  WechatPublishResultDto,
} from '../shared/ipc.js';

const WECHAT_PLATFORM = 'wechat_mp';
const WECHAT_AUTH_KIND = 'appid_secret';
const WECHAT_FIELDS = ['app_id', 'app_secret'] as const;
type WechatField = (typeof WECHAT_FIELDS)[number];

export interface WechatDataOptions {
  root: string;
  appDir: string;
  now?: () => Date;
  fetchImpl?: FetchLike;
  secretStoreFactory?: () => SafeStorageSecretStore;
  connectorStoreFactory?: (secrets: SafeStorageSecretStore) => ConnectorStore;
  /** 发布进度仅经 main → IPC 事件发送；不含密钥。 */
  onProgress?: (event: WechatPublishProgressDto) => void;
}

interface CredentialInspection {
  platformAccountId: string | null;
  displayName: string | null;
  status: WechatCredentialStatusDto['status'];
  values: Partial<Record<WechatField, string>>;
  missing: WechatField[];
}

function envCredentialValues(): Partial<Record<WechatField, string>> {
  const capability = capabilityFor(WECHAT_PLATFORM);
  const values: Partial<Record<WechatField, string>> = {};
  for (const field of WECHAT_FIELDS) {
    const index = capability.credentialFields.indexOf(field);
    const envKey = index >= 0 ? capability.envKeys[index] : undefined;
    const value = envKey === undefined ? undefined : process.env[envKey];
    if (value !== undefined && value.length > 0) {
      values[field] = value;
    }
  }
  return values;
}

const STEP_LABELS: Record<WechatPublishStep, string> = {
  read: '读取文章',
  upload_image: '转存正文图片',
  upload_cover: '上传封面',
  draft: '推送草稿',
  publish: '提交发布',
  readback: '回读状态',
  done: '完成',
};

function credentialMissingError(): MdeskError {
  return new MdeskError('MD_WECHAT_CREDENTIAL_MISSING', '未配置公众号凭据（AppID/AppSecret），发布链路已禁用', {
    remediation: '在连接器设置填写公众号 AppID 与 AppSecret（密文），或配置 WECHAT_MP_APP_ID/WECHAT_MP_APP_SECRET',
    details: { reason: 'credential_missing' },
  });
}

/**
 * 桌面公众号发布数据层（V22-WX3）。
 * - 凭据只从连接器 safeStorage/环境变量读取，只留在 main 进程，绝不进入 IPC。
 * - 文章预览来自 CLI 画布生成的 wechat_article.json；本层不生成/改写正文。
 * - 发布进度通过 onProgress 回调（IPC 事件）上报；重复调用共享同一 in-flight Promise。
 */
export class WechatData {
  private readonly root: string;
  private readonly appDir: string;
  private readonly now: () => Date;
  private readonly fetchImpl: FetchLike;
  private readonly secretStoreFactory: () => SafeStorageSecretStore;
  private readonly connectorStoreFactory: (secrets: SafeStorageSecretStore) => ConnectorStore;
  private readonly onProgress: ((event: WechatPublishProgressDto) => void) | undefined;
  private secrets: SafeStorageSecretStore | undefined;
  private store: ConnectorStore | undefined;
  private readonly inFlight = new Map<string, Promise<WechatPublishResultDto>>();

  constructor(options: WechatDataOptions) {
    this.root = options.root;
    this.appDir = options.appDir;
    this.now = options.now ?? (() => new Date());
    this.fetchImpl = options.fetchImpl ?? (globalThis.fetch as FetchLike);
    this.secretStoreFactory =
      options.secretStoreFactory ??
      (() =>
        new SafeStorageSecretStore({
          appDir: this.appDir,
          backend: createElectronSafeStorageBackend(safeStorage),
          ...(options.now === undefined ? {} : { now: options.now }),
        }));
    this.connectorStoreFactory =
      options.connectorStoreFactory ??
      ((secrets) =>
        new ConnectorStore({
          appDir: this.appDir,
          secrets,
          ...(options.now === undefined ? {} : { now: options.now }),
        }));
    this.onProgress = options.onProgress;
  }

  private secretStore(): SafeStorageSecretStore {
    if (this.secrets === undefined) {
      this.secrets = this.secretStoreFactory();
    }
    return this.secrets;
  }

  private connectorStore(): ConnectorStore {
    if (this.store === undefined) {
      this.store = this.connectorStoreFactory(this.secretStore());
    }
    return this.store;
  }

  /** 检查公众号凭据配置；只返回是否存在/缺失字段，不返回值。 */
  private async inspectCredentials(accountId: string): Promise<CredentialInspection> {
    const accounts = await this.connectorStore().list(accountId);
    const candidates = accounts.filter(
      (account) =>
        account.platform === WECHAT_PLATFORM &&
        account.auth_kind === WECHAT_AUTH_KIND &&
        account.status !== 'disabled',
    );
    const account = candidates.find((entry) => entry.status === 'connected') ?? candidates[0];
    const record =
      account === undefined
        ? undefined
        : await this.connectorStore().credentialRecord(account.platform_account_id);
    const storedFields = new Set(record?.fields ?? []);
    const envValues = envCredentialValues();
    const values: Partial<Record<WechatField, string>> = {};
    const missing: WechatField[] = [];
    for (const field of WECHAT_FIELDS) {
      let value: string | undefined;
      if (
        record !== undefined &&
        account !== undefined &&
        account.credential_ref !== null &&
        account.credential_ref !== undefined &&
        storedFields.has(field) &&
        (await this.secretStore().has(`${account.credential_ref}:${field}`))
      ) {
        value = await this.secretStore().get(`${account.credential_ref}:${field}`);
      }
      if (value === undefined || value.length === 0) {
        value = envValues[field];
      }
      if (value === undefined) {
        missing.push(field);
      } else {
        values[field] = value;
      }
    }
    return {
      platformAccountId: account?.platform_account_id ?? null,
      displayName: account?.display_name ?? null,
      status: missing.length > 0 ? 'missing' : (account?.status ?? 'unverified'),
      values,
      missing,
    };
  }

  async status(accountId: string): Promise<WechatCredentialStatusDto> {
    const inspection = await this.inspectCredentials(accountId);
    const configured = inspection.missing.length === 0;
    return {
      configured,
      platformAccountId: inspection.platformAccountId,
      displayName: inspection.displayName,
      status: inspection.status,
      missing: inspection.missing,
      message: configured
        ? inspection.status === 'connected'
          ? '公众号凭据已配置并验证，可保存草稿或提交发布'
          : '公众号凭据已保存但账号未验证：仅可保存草稿/手工发布'
        : `缺少凭据字段：${inspection.missing.join(', ')}；发布按钮已禁用`,
    };
  }

  private async credentialsFor(accountId: string): Promise<{ appId: string; appSecret: string }> {
    const inspection = await this.inspectCredentials(accountId);
    if (inspection.missing.length > 0) {
      throw credentialMissingError();
    }
    const appId = inspection.values.app_id;
    const appSecret = inspection.values.app_secret;
    if (appId === undefined || appSecret === undefined) {
      throw credentialMissingError();
    }
    return { appId, appSecret };
  }

  async read(input: { accountId: string; sheetId: string }): Promise<WechatArticlePreviewDto> {
    const article = await readWechatArticle(this.root, input.accountId, input.sheetId);
    assertNoScript(article.html);
    const cover = buildWechatCover({
      title: article.title,
      author: article.author,
      theme: article.theme,
    });
    const local = article.images.filter((image) => !image.external).length;
    return {
      accountId: input.accountId,
      sheetId: input.sheetId,
      articleId: article.article_id,
      title: article.title,
      author: article.author,
      digest: article.digest,
      theme: article.theme,
      themeLabel: WECHAT_THEME_LABELS[article.theme],
      html: article.html,
      coverSvg: cover.svg,
      coverWidth: cover.width,
      coverHeight: cover.height,
      coverRatio: cover.ratio,
      titleCandidates: article.title_candidates.map((candidate) => candidate.title),
      images: { total: article.images.length, local, external: article.images.length - local },
      status: article.status,
      draftMediaId: article.draft_media_id ?? null,
      coverMediaId: article.cover_media_id ?? null,
      publishId: article.publish_id ?? null,
      readbackUrl: article.readback_url ?? null,
    };
  }

  /** 从制片单筹备的封面图（需 jpg/png）读取上传素材；不经渲染进程。 */
  private async findCover(accountId: string, sheetId: string): Promise<WechatCoverUpload | undefined> {
    const sheetPath = resolveSheetPath(this.root, accountId, sheetId, 'sheet.json', 'sheet');
    const sheet = parseSheet(JSON.parse(await readFile(sheetPath, 'utf8')) as unknown);
    const image = (sheet.step3_prep?.generated_images ?? []).find((entry) => entry.role === 'cover');
    if (image === undefined) {
      return undefined;
    }
    const absolute = resolveSheetPath(this.root, accountId, sheetId, image.path, 'wechat_cover');
    const extension = extname(image.path).toLowerCase();
    if (!/\.(jpe?g|png)$/.test(extension)) {
      throw new MdeskError('MD_WECHAT_IMAGE', '封面需为 jpg/png（微信永久素材限制）', {
        remediation: '在筹备阶段生成 2.35:1 jpg/png 封面后重试',
        details: { path: image.path },
      });
    }
    const bytes = await readFile(absolute).catch((error: unknown) => {
      throw new MdeskError('MD_WECHAT_IMAGE', '封面文件不可读', {
        cause: error,
        remediation: '重新生成或导入封面后重试',
        details: { path: image.path },
      });
    });
    return {
      filename: basename(image.path),
      bytes: new Uint8Array(bytes),
      contentType: extension.endsWith('.png') ? 'image/png' : 'image/jpeg',
    };
  }

  async publish(input: WechatPublishInput): Promise<WechatPublishResultDto> {
    const key = `${input.accountId}:${input.sheetId}:${input.action}`;
    const running = this.inFlight.get(key);
    if (running !== undefined) {
      return running;
    }
    const task = this.runPublish(input).finally(() => {
      this.inFlight.delete(key);
    });
    this.inFlight.set(key, task);
    return task;
  }

  private async runPublish(input: WechatPublishInput): Promise<WechatPublishResultDto> {
    const credentials = await this.credentialsFor(input.accountId);
    const article = await readWechatArticle(this.root, input.accountId, input.sheetId);
    assertNoScript(article.html);
    const localTotal = article.images.filter((image) => !image.external).length;
    const externalTotal = article.images.length - localTotal;

    // 已发布成功且文章未被改写：直接返回既有结果，重复点击不再次提交。
    if (
      input.action === 'publish' &&
      article.status === 'ready' &&
      article.publish_id !== null &&
      article.publish_id !== undefined
    ) {
      return {
        articleId: article.article_id,
        draftMediaId: article.draft_media_id ?? null,
        coverMediaId: article.cover_media_id ?? null,
        publishId: article.publish_id,
        status: 'ready',
        readback:
          article.readback_url === null || article.readback_url === undefined
            ? null
            : { status: 0, statusLabel: '已发布', articleUrl: article.readback_url },
        images: { uploaded: article.image_media_ids?.length ?? 0, total: localTotal, external: externalTotal },
        coverUploaded: article.cover_media_id !== null && article.cover_media_id !== undefined,
        draftPushed: article.draft_media_id !== null && article.draft_media_id !== undefined,
        published: true,
        alreadySubmitted: true,
        articlePath: resolveSheetPath(this.root, input.accountId, input.sheetId, 'wechat_article.json', 'wechat_article'),
      };
    }

    const client = new WechatApiClient({
      credentials,
      fetchImpl: this.fetchImpl,
      now: this.now,
    });
    const cover =
      article.cover_media_id === null || article.cover_media_id === undefined
        ? await this.findCover(input.accountId, input.sheetId)
        : undefined;
    const result = await publishWechatArticle({
      root: this.root,
      accountId: input.accountId,
      sheetId: input.sheetId,
      client,
      publish: input.action === 'publish',
      ...(cover === undefined ? {} : { cover }),
      onProgress: (progress) => {
        this.onProgress?.({
          accountId: input.accountId,
          sheetId: input.sheetId,
          step: progress.step,
          label: STEP_LABELS[progress.step],
          ...(progress.index === undefined ? {} : { index: progress.index }),
          ...(progress.total === undefined ? {} : { total: progress.total }),
        });
      },
    });
    return {
      articleId: result.articleId,
      draftMediaId: result.draftMediaId,
      coverMediaId: result.coverMediaId,
      publishId: result.publishId,
      status: result.status,
      readback: result.readback,
      images: { uploaded: result.imageUrls.length, total: localTotal, external: externalTotal },
      coverUploaded: result.coverMediaId !== null,
      draftPushed: result.draftMediaId.length > 0,
      published: result.readback?.status === 0,
      alreadySubmitted: false,
      articlePath: result.articlePath,
    };
  }
}
