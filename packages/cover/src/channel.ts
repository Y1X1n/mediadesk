import type { Providers } from '@mediadesk/core';
import { IMAGE_CHANNEL_DISABLED, IMAGE_GENERATION_FAILED, coverError } from './errors.js';

export type CoverSource = 'template' | 'generated';

export interface ImageChannelConfig {
  enabled: boolean;
  baseUrl: string;
  apiKeyEnv: string;
  model: string;
  timeoutMs: number;
}

export interface ImageChannelResolution {
  available: boolean;
  /** 不可用原因：disabled / missing_key / missing_route。 */
  reason?: 'disabled' | 'missing_key' | 'missing_route';
  config?: ImageChannelConfig;
}

export interface ImageChannelOptions {
  /** 额外开关；默认由 providers.task_routing.image_generation 是否存在决定。 */
  enabled?: boolean;
  baseUrl?: string;
  apiKeyEnv?: string;
  model?: string;
  timeoutMs?: number;
  env?: NodeJS.ProcessEnv;
}

/**
 * 从 providers 解析图像通道：仅 OpenAI 兼容 API key 通道可用；DeepSeek 工具不提供图像。
 * 缺路由/关闭/无 key → available=false，调用方必须回退本地模板。
 */
export function resolveImageChannel(
  providers: Providers,
  options: ImageChannelOptions = {},
): ImageChannelResolution {
  const route = providers.task_routing.image_generation;
  if (route === undefined && options.enabled !== true) {
    return { available: false, reason: 'missing_route' };
  }
  if (options.enabled === false) {
    return { available: false, reason: 'disabled' };
  }
  const env = options.env ?? process.env;
  const routeChannel = route?.primary.split(':')[0] ?? '';
  const channel = providers.auth_channels[routeChannel];
  const apiKeyEnv = options.apiKeyEnv ?? (channel?.type === 'api_key' ? channel.api_key_env : undefined);
  const baseUrl = options.baseUrl ?? channel?.base_url;
  const model = options.model ?? route?.primary.split(':').slice(1).join(':');
  if (apiKeyEnv === undefined || baseUrl === undefined || model === undefined || model === '') {
    return { available: false, reason: 'missing_route' };
  }
  const key = env[apiKeyEnv];
  if (typeof key !== 'string' || key.trim() === '') {
    return { available: false, reason: 'missing_key' };
  }
  return {
    available: true,
    config: {
      enabled: true,
      baseUrl,
      apiKeyEnv,
      model,
      timeoutMs: options.timeoutMs ?? 120_000,
    },
  };
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface GenerateImageOptions {
  channel: ImageChannelResolution;
  prompt: string;
  /** 期望像素尺寸（通道返回尺寸可能不同，调用方需缩放/裁剪）。 */
  width: number;
  height: number;
  env?: NodeJS.ProcessEnv;
  fetchImpl?: FetchLike;
  timeoutMs?: number;
}

export interface GeneratedImage {
  /** data:image/...;base64 或远程 URL（不落盘）。 */
  dataUrl: string;
  model: string;
  bytes: number;
}

interface OpenAiImageResponse {
  data?: Array<{ b64_json?: string; url?: string }>;
}

/**
 * 调用 OpenAI 兼容图像端点（POST {baseUrl}/images/generations）。
 * 未配置通道 → MD_IMAGE_CHANNEL_DISABLED；请求失败 → MD_IMAGE_GENERATION_FAILED（不伪造图片）。
 */
export async function generateCoverImage(options: GenerateImageOptions): Promise<GeneratedImage> {
  if (!options.channel.available || options.channel.config === undefined) {
    throw coverError(IMAGE_CHANNEL_DISABLED, '图像生成通道不可用', {
      remediation: '配置 task_routing.image_generation（OpenAI 兼容）或在 providers 中启用；否则使用本地封面模板',
      details: { reason: options.channel.reason ?? 'disabled', fallback: 'template' },
    });
  }
  const config = options.channel.config;
  const env = options.env ?? process.env;
  const key = env[config.apiKeyEnv];
  if (typeof key !== 'string' || key.trim() === '') {
    throw coverError(IMAGE_CHANNEL_DISABLED, '图像通道缺少 API key', {
      remediation: `设置环境变量 ${config.apiKeyEnv}；否则使用本地封面模板`,
      details: { api_key_env: config.apiKeyEnv, fallback: 'template' },
    });
  }
  const fetchImpl = options.fetchImpl ?? (globalThis.fetch as FetchLike);
  const controller = new AbortController();
  const timeoutMs = options.timeoutMs ?? config.timeoutMs;
  const timer = setTimeout(() => controller.abort(new Error('timeout')), timeoutMs);
  try {
    const response = await fetchImpl(`${config.baseUrl.replace(/\/+$/, '')}/images/generations`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${key}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        model: config.model,
        prompt: options.prompt,
        n: 1,
        size: `${options.width}x${options.height}`,
        response_format: 'b64_json',
      }),
      signal: controller.signal,
    });
    if (!response.ok) {
      throw coverError(IMAGE_GENERATION_FAILED, '图像生成请求失败', {
        remediation: '检查图像通道配置；失败时自动回退本地模板',
        details: { status: response.status, fallback: 'template' },
      });
    }
    const payload = (await response.json()) as OpenAiImageResponse;
    const first = payload.data?.[0];
    const dataUrl =
      first?.b64_json !== undefined
        ? `data:image/png;base64,${first.b64_json}`
        : first?.url !== undefined
          ? first.url
          : undefined;
    if (dataUrl === undefined) {
      throw coverError(IMAGE_GENERATION_FAILED, '图像响应缺少图片数据', {
        details: { fallback: 'template' },
      });
    }
    return { dataUrl, model: config.model, bytes: dataUrl.length };
  } catch (error) {
    if (error instanceof Error && (error as { code?: unknown }).code !== undefined) {
      throw error;
    }
    throw coverError(IMAGE_GENERATION_FAILED, '图像生成失败', {
      cause: error,
      remediation: '失败时自动回退本地模板',
      details: { fallback: 'template' },
    });
  } finally {
    clearTimeout(timer);
  }
}
