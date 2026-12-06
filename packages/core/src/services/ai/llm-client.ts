import { MdeskError } from '../../errors.js';
import { redactText } from '../../logger.js';
import type { Providers } from '../../schema/providers.js';
import { resolveTaskRoute, type ResolvedTaskRoute } from './model-route.js';

/**
 * 真实 LLM 引擎（OpenAI 兼容 Chat Completions 协议）。
 *
 * 适配任意 OpenAI 兼容端点：DeepSeek（https://api.deepseek.com）、
 * OpenAI、OpenRouter、自建 vLLM/Ollama 等。模型与通道由 providers.json
 * 的 `task_routing` 决定，不硬编码厂商。
 */

export const LLM_ENGINE_FAILED = 'MD_LLM_ENGINE_FAILED';
export const LLM_ENGINE_AUTH = 'MD_LLM_ENGINE_AUTH';
export const LLM_ENGINE_TIMEOUT = 'MD_LLM_ENGINE_TIMEOUT';
export const LLM_ENGINE_DISABLED = 'MD_LLM_ENGINE_DISABLED';

export type ChatMessage = { role: 'system' | 'user' | 'assistant'; content: string };

export interface ChatCompletionRequest {
  model: string;
  messages: ChatMessage[];
  temperature?: number;
  max_tokens?: number;
  response_format?: { type: 'json_object' };
}

export interface ChatCompletionResult {
  content: string;
  usage: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
  };
  model: string;
}

export interface LlmClientOptions {
  /** OpenAI 兼容 base_url，如 https://api.deepseek.com */
  baseUrl: string;
  /** API key；不得写入日志 */
  apiKey: string;
  /** 注入 fetch（测试用） */
  fetchImpl?: typeof fetch;
  /** 单次请求超时（毫秒） */
  timeoutMs?: number;
  /** 重试次数（429/5xx） */
  maxRetries?: number;
}

function llmError(code: string, message: string, details?: Record<string, unknown>, cause?: unknown): MdeskError {
  return new MdeskError(code, message, {
    remediation: '检查 providers.json 的 base_url、api_key_env 与模型名；确认网络可达',
    ...(details === undefined ? {} : { details }),
    ...(cause === undefined ? {} : { cause }),
  });
}

/** 从 auth_channels 取 base_url 与 api_key；支持 ${ENV} 占位。 */
export function resolveChannelCredentials(
  providers: Providers,
  route: ResolvedTaskRoute,
  env: NodeJS.ProcessEnv,
): { baseUrl: string; apiKey: string } {
  const channel = route.authChannel;
  const expand = (value: string): string => {
    const match = /^\$\{([A-Z][A-Z0-9_]*)\}$/.exec(value);
    return match === null ? value : (env[match[1] as string] ?? '');
  };
  const baseUrl = channel.base_url === undefined ? 'https://api.openai.com/v1' : expand(channel.base_url);
  if (baseUrl.length === 0) {
    throw llmError(LLM_ENGINE_DISABLED, `通道 ${route.channel} 的 base_url 环境变量未设置`, {
      channel: route.channel,
    });
  }
  let apiKey = '';
  if (channel.api_key_env !== undefined) {
    apiKey = env[channel.api_key_env] ?? '';
  }
  if (apiKey.length === 0) {
    throw llmError(LLM_ENGINE_DISABLED, `通道 ${route.channel} 缺少 API key（环境变量 ${channel.api_key_env ?? '未配置'}）`, {
      channel: route.channel,
      apiKeyEnv: channel.api_key_env ?? null,
    });
  }
  return { baseUrl: baseUrl.replace(/\/+$/, ''), apiKey };
}

export class LlmClient {
  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;

  constructor(options: LlmClientOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, '');
    this.apiKey = options.apiKey;
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch;
    this.timeoutMs = options.timeoutMs ?? 120_000;
    this.maxRetries = options.maxRetries ?? 1;
  }

  async complete(request: ChatCompletionRequest, signal?: AbortSignal): Promise<ChatCompletionResult> {
    let lastError: unknown;
    for (let attempt = 0; attempt <= this.maxRetries; attempt += 1) {
      if (signal?.aborted === true) {
        throw llmError(LLM_ENGINE_FAILED, '请求已取消');
      }
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.timeoutMs);
      const onAbort = (): void => controller.abort();
      signal?.addEventListener('abort', onAbort, { once: true });
      try {
        const response = await this.fetchImpl(`${this.baseUrl}/chat/completions`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${this.apiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(request),
          signal: controller.signal,
        });
        if (response.status === 401 || response.status === 403) {
          throw llmError(LLM_ENGINE_AUTH, `模型鉴权失败（HTTP ${response.status}）`, {
            status: response.status,
          });
        }
        if (response.status === 429 || response.status >= 500) {
          const text = await response.text().catch(() => '');
          lastError = llmError(LLM_ENGINE_FAILED, `模型服务暂时不可用（HTTP ${response.status}）`, {
            status: response.status,
            body: redactText(text).slice(0, 300),
          });
          if (attempt < this.maxRetries) {
            await new Promise((resolve) => setTimeout(resolve, 2000 * (attempt + 1)));
            continue;
          }
          throw lastError;
        }
        if (!response.ok) {
          const text = await response.text().catch(() => '');
          throw llmError(LLM_ENGINE_FAILED, `模型请求失败（HTTP ${response.status}）`, {
            status: response.status,
            body: redactText(text).slice(0, 300),
          });
        }
        const data = (await response.json()) as {
          choices?: Array<{ message?: { content?: string | null } }>;
          usage?: ChatCompletionResult['usage'];
          model?: string;
        };
        const content = data.choices?.[0]?.message?.content;
        if (typeof content !== 'string' || content.length === 0) {
          throw llmError(LLM_ENGINE_FAILED, '模型返回内容为空');
        }
        return { content, usage: data.usage ?? {}, model: data.model ?? request.model };
      } catch (error) {
        if (error instanceof MdeskError) {
          throw error;
        }
        if (controller.signal.aborted) {
          lastError = llmError(LLM_ENGINE_TIMEOUT, `模型请求超时（${this.timeoutMs}ms）`);
          if (attempt < this.maxRetries) {
            continue;
          }
          throw lastError;
        }
        lastError = llmError(LLM_ENGINE_FAILED, '模型请求异常', { cause: redactText(String(error)) }, error);
        if (attempt >= this.maxRetries) {
          throw lastError;
        }
      } finally {
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
      }
    }
    throw lastError ?? llmError(LLM_ENGINE_FAILED, '模型请求失败');
  }
}

/** 从 JSON 文本中稳健提取 JSON 对象（容忍 ```json 围栏与前后杂字）。 */
export function extractJsonObject<T>(text: string): T {
  const trimmed = text.trim();
  const fenced = /```(?:json)?\s*([\s\S]*?)```/.exec(trimmed);
  const candidate = fenced?.[1] ?? trimmed;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) {
    throw llmError(LLM_ENGINE_FAILED, '模型输出不是合法 JSON');
  }
  try {
    return JSON.parse(candidate.slice(start, end + 1)) as T;
  } catch (error) {
    throw llmError(LLM_ENGINE_FAILED, '模型输出 JSON 解析失败', { sample: candidate.slice(0, 200) }, error);
  }
}

export { resolveTaskRoute };
