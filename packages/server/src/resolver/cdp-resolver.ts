import { MediaDeskError } from '../infra/errors.js';
import type { TranscriptService } from './transcript.js';
import type { ChromiumCdpDriver } from '../browser/cdp-driver.js';
import { buildItemScript, normalizeCdpItem, type CdpItemRaw } from './cdp-parse.js';
import {
  canonicalizeItemUrl,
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

  async resolveCreator(rawInput: string): Promise<ResolvedCreatorProfile> {
    return this.base.resolveCreator(rawInput);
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
        await tab.waitFor('document.readyState === "complete"', 15_000);
        await new Promise((resolve) => setTimeout(resolve, 1200));
        const raw = await tab.evaluate<CdpItemRaw>(buildItemScript(platform));
        const canonicalUrl = canonicalizeItemUrl(
          platform,
          raw.pageUrl || parsed.url || '',
          parsed.hintTitle,
        );
        void options;
        return normalizeCdpItem(raw, platform, canonicalUrl, parsed.hintTitle);
      },
      { rateLimitKey: platform, waitMs: 1000, timeoutMs: 45_000 },
    );
  }
}
