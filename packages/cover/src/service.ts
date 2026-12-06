import type { Providers } from '@mediadesk/core';
import {
  generateCoverImage,
  resolveImageChannel,
  type FetchLike,
  type ImageChannelOptions,
  type ImageChannelResolution,
} from './channel.js';
import { buildCoverPlan, type CoverPlan, type CoverRequest } from './template.js';

export interface CoverServiceOptions extends ImageChannelOptions {
  fetchImpl?: FetchLike;
  /** 是否允许调用图像通道；默认 true（通道不可用会自动回退）。 */
  allowGenerated?: boolean;
}

export interface CoverServiceResult {
  source: 'template' | 'generated';
  /** UI DTO 字段：封面来源。 */
  coverSource: 'template' | 'generated';
  plan: CoverPlan;
  /** 仅 generated 时存在。 */
  image?: { dataUrl: string; model: string; bytes: number };
  /** 回退原因（template 且曾尝试通道时存在）。 */
  fallbackReason?: 'disabled' | 'missing_key' | 'missing_route' | 'generation_failed';
  /** 脱敏状态：不包含 key/URL 查询串。 */
  channel: { available: boolean; reason?: string };
}

/**
 * 生成封面：图像通道可用且允许时优先生成；否则确定性回退本地 SVG 模板。
 * 两种路径都返回同一 CoverPlan（模板），保证调用方始终有可落盘 SVG。
 */
export async function createCover(
  providers: Providers,
  request: CoverRequest,
  options: CoverServiceOptions = {},
): Promise<CoverServiceResult> {
  const plan = buildCoverPlan(request);
  const channel = resolveImageChannel(providers, options);
  const base: CoverServiceResult = {
    source: 'template',
    coverSource: 'template',
    plan,
    channel: channel.available ? { available: true } : { available: false, reason: channel.reason ?? 'disabled' },
  };
  if (options.allowGenerated === false) {
    return { ...base, fallbackReason: 'disabled' };
  }
  if (!channel.available) {
    return { ...base, fallbackReason: channel.reason ?? 'disabled' };
  }
  const prompt =
    request.imagePrompt ??
    `Editorial cover illustration, no text, theme ${request.theme ?? 'ink'}, title: ${request.title}`;
  try {
    const image = await generateCoverImage({
      channel: channel as ImageChannelResolution,
      prompt,
      width: plan.width,
      height: plan.height,
      ...(options.env === undefined ? {} : { env: options.env }),
      ...(options.fetchImpl === undefined ? {} : { fetchImpl: options.fetchImpl }),
    });
    return {
      source: 'generated',
      coverSource: 'generated',
      plan,
      image,
      channel: { available: true },
    };
  } catch {
    return { ...base, fallbackReason: 'generation_failed' };
  }
}
