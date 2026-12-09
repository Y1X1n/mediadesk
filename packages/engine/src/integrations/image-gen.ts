import { MediaDeskError, NoProviderConfiguredError } from '../infra/errors.js';
import { safeFetch } from '../infra/ssrf.js';
import { logger } from '../infra/logger.js';
import type { ImageApi, ImageModel } from '@earendil-works/pi-ai';
import type { CustomProviderConfig, ModelRegistry } from '../pi/models.js';
import type { MediaAsset, MediaService } from '../media/service.js';
import type { ProjectsService } from '../projects/service.js';

export interface ImageGenerationDeps {
  models: ModelRegistry;
  media: MediaService;
  projects: ProjectsService;
}

const SIZE_BY_RATIO: Record<string, string> = {
  '3:4': '1024x1536',
  '4:3': '1536x1024',
  '16:9': '1536x1024',
  '9:16': '1024x1536',
  '2.35:1': '1536x1024',
  '1:1': '1024x1024',
};

function extensionFor(mimeType: string): string {
  return mimeType.includes('png') ? 'png' : 'jpg';
}

interface ImagesApiResponse {
  data?: Array<{ b64_json?: string; url?: string }>;
  images?: Array<{ b64_json?: string; url?: string }>;
  image?: string;
}

export class ImageGenerationService {
  constructor(private readonly deps: ImageGenerationDeps) {}

  async suggestPrompt(projectId: string): Promise<string> {
    const script = await this.deps.projects.readScript(projectId);
    const project = this.deps.projects.get(projectId);
    if (script.content.trim().length === 0) {
      throw new MediaDeskError('ERR_INVALID_ARGUMENT', '当前主稿为空，无法根据脚本建议画面。');
    }
    const model = await this.deps.models.resolveWithFallback('utility');
    const message = await this.deps.models.models.completeSimple(
      model,
      {
        systemPrompt:
          '你是短视频封面视觉策划。根据给定脚本，输出一句中文画面提示词，描述主体、场景、光线与构图，不要解释，不要引号，不超过 80 字。',
        messages: [
          {
            role: 'user',
            content: `项目：${project.title}\n脚本节选：\n${script.content.slice(0, 1200)}`,
            timestamp: Date.now(),
          },
        ],
      },
      { maxTokens: 200, signal: AbortSignal.timeout(60_000) },
    );
    const text = message.content
      .filter((block) => block.type === 'text')
      .map((block) => (block.type === 'text' ? block.text : ''))
      .join('')
      .trim();
    if (text.length === 0 || message.stopReason === 'error') {
      throw new MediaDeskError(
        'ERR_PROVIDER_REQUEST',
        message.errorMessage ?? '封面提示词生成失败，请重试。',
      );
    }
    const cleaned = text.replace(/^["“]|["”]$/g, '').trim();
    return cleaned.slice(0, 200);
  }

  async generate(input: {
    projectId: string;
    prompt: string;
    aspectRatio: string;
    kind: 'cover' | 'image';
  }): Promise<{ asset: MediaAsset; prompt: string }> {
    const prompt =
      input.prompt.trim().length > 0
        ? input.prompt.trim()
        : await this.suggestPrompt(input.projectId);
    const custom = this.customImageProvider();
    let bytes: Uint8Array;
    let mimeType: string;
    if (custom !== null) {
      const result = await this.generateViaCustom(custom, prompt, input.aspectRatio);
      bytes = result.bytes;
      mimeType = result.mimeType;
    } else {
      const result = await this.generateViaPiAi(prompt, input.aspectRatio);
      bytes = result.bytes;
      mimeType = result.mimeType;
    }
    if (bytes.byteLength === 0) {
      throw new MediaDeskError('ERR_PROVIDER_REQUEST', '生图接口返回了空图片。');
    }
    const asset = await this.deps.media.addGeneratedImage(input.projectId, bytes, mimeType, {
      kind: input.kind,
      prompt,
      ratio: input.aspectRatio,
    });
    logger.info('图片生成完成', {
      assetId: asset.id,
      kind: input.kind,
      ratio: input.aspectRatio,
      bytes: bytes.byteLength,
    });
    return { asset, prompt };
  }

  private customImageProvider(): CustomProviderConfig | null {
    const selection = this.deps.models.getConfig().image;
    if (selection === null) {
      return null;
    }
    return (
      this.deps.models
        .getCustomProviders()
        .find((provider) => provider.id === selection.provider) ?? null
    );
  }

  private selectionModelId(): string {
    return this.deps.models.getConfig().image?.id ?? 'image-1';
  }

  private async generateViaPiAi(
    prompt: string,
    aspectRatio: string,
  ): Promise<{ bytes: Uint8Array; mimeType: string }> {
    let model: ImageModel<ImageApi>;
    try {
      model = await this.deps.models.resolveImageModel();
    } catch (error) {
      if (error instanceof NoProviderConfiguredError) {
        throw new NoProviderConfiguredError(
          '尚未配置封面与配图模型。请在设置页配置生图模型，或添加 OpenAI 兼容生图端点。',
        );
      }
      throw error;
    }
    const result = await this.deps.models.models.generateImages(
      model,
      { input: [{ type: 'text', text: prompt }] },
      { aspectRatio, signal: AbortSignal.timeout(180_000) },
    );
    if (result.stopReason === 'error' || result.stopReason === 'aborted') {
      throw new MediaDeskError(
        'ERR_PROVIDER_REQUEST',
        result.errorMessage ?? '生图请求失败，请检查模型配置。',
      );
    }
    const image = result.output.find((block) => block.type === 'image');
    if (image === undefined || image.type !== 'image') {
      throw new MediaDeskError('ERR_PROVIDER_REQUEST', '生图接口没有返回图片。');
    }
    return {
      bytes: new Uint8Array(Buffer.from(image.data, 'base64')),
      mimeType: image.mimeType,
    };
  }

  private async generateViaCustom(
    provider: CustomProviderConfig,
    prompt: string,
    aspectRatio: string,
  ): Promise<{ bytes: Uint8Array; mimeType: string }> {
    const key = await this.deps.models.getProviderKey(provider.id);
    if (key === undefined || key.trim().length === 0) {
      throw new MediaDeskError(
        'ERR_PROVIDER_AUTH',
        `生图端点「${provider.name}」尚未配置 API Key。`,
      );
    }
    const url = `${provider.baseUrl.replace(/\/+$/, '')}/v1/images/generations`;
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${key}`,
      },
      body: JSON.stringify({
        model: this.selectionModelId(),
        prompt,
        n: 1,
        size: SIZE_BY_RATIO[aspectRatio] ?? '1024x1024',
        response_format: 'b64_json',
      }),
      signal: AbortSignal.timeout(180_000),
    });
    const text = await response.text();
    if (text.trim().length === 0) {
      throw new MediaDeskError('ERR_PROVIDER_REQUEST', '生图端点返回空响应体。');
    }
    if (!response.ok) {
      throw new MediaDeskError(
        response.status === 401 || response.status === 403
          ? 'ERR_PROVIDER_AUTH'
          : 'ERR_PROVIDER_REQUEST',
        `生图端点请求失败：HTTP ${response.status}`,
        text.slice(0, 400),
      );
    }
    let parsed: ImagesApiResponse;
    try {
      parsed = JSON.parse(text) as ImagesApiResponse;
    } catch {
      throw new MediaDeskError('ERR_PROVIDER_REQUEST', '生图端点返回了非 JSON 响应。');
    }
    const first = parsed.data?.[0] ?? parsed.images?.[0];
    if (first?.b64_json !== undefined) {
      return {
        bytes: new Uint8Array(Buffer.from(first.b64_json, 'base64')),
        mimeType: 'image/png',
      };
    }
    const remoteUrl = first?.url ?? parsed.image;
    if (typeof remoteUrl !== 'string' || remoteUrl.length === 0) {
      throw new MediaDeskError('ERR_PROVIDER_REQUEST', '生图端点未返回图片数据或 URL。');
    }
    const imageResponse = await safeFetch(remoteUrl, {}, { maxBytes: 20 * 1024 * 1024 });
    if (!imageResponse.ok) {
      throw new MediaDeskError(
        'ERR_PROVIDER_REQUEST',
        `下载生成图片失败：HTTP ${imageResponse.status}`,
      );
    }
    const buffer = new Uint8Array(await imageResponse.arrayBuffer());
    const contentType = imageResponse.headers.get('content-type') ?? 'image/png';
    return { bytes: buffer, mimeType: contentType.includes('png') ? 'image/png' : 'image/jpeg' };
  }
}

export { extensionFor };
