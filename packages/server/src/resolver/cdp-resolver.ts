import { MediaDeskError } from '../infra/errors.js';
import type { TranscriptService } from './transcript.js';
import type { ChromiumCdpDriver } from '../browser/cdp-driver.js';
import { collectCreator } from '../benchmark/collectors.js';
import { buildItemScript, normalizeCdpItem, type CdpItemRaw } from './cdp-parse.js';
import {
  canonicalizeItemUrl,
  extractBilibiliId,
  numberOrNull,
  platformOfHost,
  type ParsedShareInput,
  type ResolvedContentItem,
  type ResolvedCreatorProfile,
  type ResolverLike,
  type ResolverPlatform,
} from './share.js';

/**
 * 解析门面：Layer 1 口令清洗 → Layer 2 官方直解 → Layer 3 专用 Chromium 真实 DOM。
 * 抖音/小红书/公众号优先走 CDP；B 站/YouTube 先走官方 API，失败再 CDP。
 * 任何登录页/验证码都会原样抛 NeedsHumanActionError，绝不绕过。
 */
export class CdpResolverService implements ResolverLike {
  private transcript: TranscriptService | null = null;

  constructor(
    private readonly base: ResolverLike,
    private readonly getCdp: () => ChromiumCdpDriver,
  ) {}

  setTranscriptService(service: TranscriptService): void {
    this.transcript = service;
  }

  parseShareText(rawInput: string): ParsedShareInput {
    return this.base.parseShareText(rawInput);
  }

  async resolve(
    rawInput: string,
    options: { extractTranscript?: boolean } = {},
  ): Promise<ResolvedContentItem> {
    const parsed = this.base.parseShareText(rawInput);
    if (parsed.url === null) {
      return this.base.resolve(rawInput, options);
    }
    let platform = parsed.platform;
    try {
      const host = new URL(parsed.url).hostname;
      const fromHost = platformOfHost(host);
      if (fromHost !== 'web') {
        platform = fromHost;
      }
    } catch {
      // 保留口令阶段识别的平台。
    }

    if (platform === 'bilibili' || platform === 'youtube') {
      try {
        const official = await this.base.resolve(rawInput, options);
        if (
          official.status === 'ok' &&
          (official.metrics.likes !== null || official.author.length > 0)
        ) {
          return this.enrichTranscript(official, options);
        }
      } catch (error) {
        if (error instanceof MediaDeskError && error.code === 'ERR_NEEDS_HUMAN_ACTION') {
          throw error;
        }
      }
    }

    try {
      const item = await this.resolveViaCdp(parsed, platform, options);
      return this.enrichTranscript(item, options);
    } catch (error) {
      if (error instanceof MediaDeskError && error.code === 'ERR_NEEDS_HUMAN_ACTION') {
        throw error;
      }
      const fallback = await this.base.resolve(rawInput, options);
      fallback.missingHints = [
        `专用 Chromium 真实渲染失败：${error instanceof Error ? error.message : String(error)}`,
        ...fallback.missingHints,
      ];
      return fallback;
    }
  }

  /**
   * v6.1 自研博主解析：B站优先官方公开接口，抖音/小红书/YouTube 统一复用
   * benchmark 专用 Chromium 采集器（sourceLayer: chromium），绝不回退第三方解析。
   */
  async resolveCreator(rawInput: string): Promise<ResolvedCreatorProfile> {
    const parsed = this.base.parseShareText(rawInput);
    if (parsed.url === null) {
      return this.base.resolveCreator(rawInput);
    }
    const finalUrl = parsed.url;
    let platform: ResolverPlatform = parsed.platform;
    try {
      const host = new URL(finalUrl).hostname;
      const fromHost = platformOfHost(host);
      if (fromHost !== 'web') {
        platform = fromHost;
      }
    } catch {
      // 保留口令阶段识别的平台。
    }

    if (platform === 'bilibili') {
      const official = await this.base.resolveCreator(rawInput);
      if (official.status === 'ok') {
        return official;
      }
    }

    const collected = await collectCreator({
      platform,
      profileUrl: finalUrl,
      cdp: this.getCdp(),
    });
    return {
      platform: (collected.profile.platform === 'xiaohongshu'
        ? 'xiaohongshu'
        : collected.profile.platform) as ResolverPlatform,
      kind: 'creator',
      canonicalUrl: collected.profile.profileUrl,
      uid: collected.profile.uid,
      name: collected.profile.name,
      avatarUrl: collected.profile.avatarUrl,
      bio: collected.profile.bio,
      ipLocation: collected.profile.ipLocation,
      tags: [],
      metrics: {
        followers: collected.profile.followers,
        totalLikes: collected.profile.totalLikes,
        totalWorks: collected.profile.totalWorks,
      },
      status: 'ok',
      missingHints: [],
      sourceLayer: 'chromium',
    };
  }

  private async enrichTranscript(
    item: ResolvedContentItem,
    options: { extractTranscript?: boolean },
  ): Promise<ResolvedContentItem> {
    if (options.extractTranscript !== true || item.transcript !== null) {
      return item;
    }
    if (this.transcript === null) {
      item.missingHints = [
        ...item.missingHints,
        '逐字稿服务尚未初始化：请到设置页配置 yt-dlp 与 ASR 后重试。',
      ];
      return item;
    }
    try {
      const extracted = await this.transcript.extract(item.canonicalUrl);
      item.transcript = extracted.text;
      item.transcriptSource = extracted.source;
      item.missingHints = item.missingHints.filter((hint) => !hint.includes('逐字稿'));
      return item;
    } catch (error) {
      item.missingHints = [
        ...item.missingHints,
        `逐字稿提取失败：${error instanceof Error ? error.message : String(error)}`,
      ];
      return item;
    }
  }

  private async resolveViaCdp(
    parsed: ParsedShareInput,
    platform: ResolverPlatform,
    options: { extractTranscript?: boolean },
  ): Promise<ResolvedContentItem> {
    if (parsed.url === null) {
      throw new MediaDeskError('ERR_INVALID_ARGUMENT', '口令中没有可识别 URL。');
    }
    const cdp = this.getCdp();
    return cdp.withTab(
      parsed.url,
      async (tab) => {
        await cdp.detectHumanGate(tab, platform);
        // 用 waitForValue 等真实数据节点，替代裸 waitMs 硬赌 SPA 水合。
        await tab.waitForValue<boolean>(
          `(() => {
            const ready = document.readyState === 'complete';
            const text = document.body ? document.body.innerText.trim().length : 0;
            return ready && text > 120;
          })()`,
          { timeoutMs: 15_000, intervalMs: 500, accept: (value) => value === true },
        );
        const raw = await tab.evaluate<CdpItemRaw>(buildItemScript(platform));
        const canonicalUrl = canonicalizeItemUrl(
          platform,
          raw.pageUrl || parsed.url || '',
          parsed.hintTitle,
        );
        void options;
        return normalizeCdpItem(raw, platform, canonicalUrl, parsed.hintTitle);
      },
      { rateLimitKey: platform, initialWaitMs: 800, timeoutMs: 45_000 },
    );
  }
}

/** B站博主主页 uid 提取（供外部诊断使用）。 */
export function bilibiliMidOf(url: string): string | null {
  return /space\.bilibili\.com\/(\d+)/.exec(url)?.[1] ?? null;
}

export { numberOrNull, extractBilibiliId };
