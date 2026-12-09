import { z } from 'zod';
import { MediaDeskError } from '../infra/errors.js';
import type { ModelRegistry } from './models.js';

function extractJsonBlock(text: string): string {
  const trimmed = text.trim();
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  const candidate = fenced?.[1]?.trim() ?? trimmed;
  const objectStart = candidate.indexOf('{');
  const arrayStart = candidate.indexOf('[');
  const starts = [objectStart, arrayStart].filter((value) => value >= 0);
  if (starts.length === 0) {
    throw new MediaDeskError('ERR_AI_SCHEMA_INVALID', '模型未返回 JSON 文本。');
  }
  const start = Math.min(...starts);
  const objectEnd = candidate.lastIndexOf('}');
  const arrayEnd = candidate.lastIndexOf(']');
  const end = Math.max(objectEnd, arrayEnd);
  if (end <= start) {
    throw new MediaDeskError('ERR_AI_SCHEMA_INVALID', '模型返回的 JSON 不完整。');
  }
  return candidate.slice(start, end + 1);
}

function messageText(message: {
  content: ReadonlyArray<{ type: string; text?: string }>;
  stopReason: string;
  errorMessage?: string;
}): string {
  if (message.stopReason === 'error' || message.stopReason === 'aborted') {
    throw new MediaDeskError(
      message.stopReason === 'aborted' ? 'ERR_ABORTED' : 'ERR_PROVIDER_REQUEST',
      message.stopReason === 'aborted'
        ? '生成已停止。'
        : (message.errorMessage ?? '模型调用失败，请检查密钥与网络。'),
    );
  }
  return message.content
    .filter((block) => block.type === 'text')
    .map((block) => (typeof block.text === 'string' ? block.text : ''))
    .join('')
    .trim();
}

export interface CompleteStructuredJsonInput<T> {
  models: ModelRegistry;
  schema: z.ZodType<T>;
  systemPrompt: string;
  userPrompt: string;
  kind?: 'chat' | 'utility';
  signal?: AbortSignal;
  maxTokens?: number;
}

/** 统一结构化 JSON：提取 → Zod 校验 → 失败自动携带错误路径修复一次。 */
export async function completeStructuredJson<T>(input: CompleteStructuredJsonInput<T>): Promise<T> {
  const model = await input.models.resolveWithFallback(input.kind ?? 'chat');
  const first = await input.models.models.completeSimple(
    model,
    {
      systemPrompt: input.systemPrompt,
      messages: [{ role: 'user', content: input.userPrompt, timestamp: Date.now() }],
    },
    {
      maxTokens: input.maxTokens ?? 4000,
      signal: input.signal ?? AbortSignal.timeout(120_000),
    },
  );
  const firstText = messageText(first);
  let errors: string[];
  try {
    const parsed = input.schema.safeParse(JSON.parse(extractJsonBlock(firstText)));
    if (parsed.success) {
      return parsed.data;
    }
    errors = parsed.error.issues
      .slice(0, 10)
      .map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`);
  } catch (error) {
    errors = [error instanceof Error ? error.message : 'JSON 解析失败'];
  }

  const repair = await input.models.models.completeSimple(
    model,
    {
      systemPrompt: `${input.systemPrompt}\n\n你上一次输出未通过结构校验。请只输出修正后的纯 JSON，不要任何解释。`,
      messages: [
        {
          role: 'user',
          content: [
            input.userPrompt,
            '',
            '上一次输出：',
            firstText.slice(0, 12_000),
            '',
            `校验错误：${errors.join('；')}`,
            '请输出完整且符合结构的纯 JSON。',
          ].join('\n'),
          timestamp: Date.now(),
        },
      ],
    },
    {
      maxTokens: input.maxTokens ?? 4000,
      signal: input.signal ?? AbortSignal.timeout(120_000),
    },
  );
  const secondText = messageText(repair);
  try {
    const parsed = input.schema.safeParse(JSON.parse(extractJsonBlock(secondText)));
    if (parsed.success) {
      return parsed.data;
    }
    throw new MediaDeskError(
      'ERR_AI_SCHEMA_INVALID',
      'AI 输出未通过结构校验（已自动修复一次）。',
      parsed.error.issues
        .slice(0, 6)
        .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
        .join('；'),
    );
  } catch (error) {
    if (error instanceof MediaDeskError) {
      throw error;
    }
    throw new MediaDeskError(
      'ERR_AI_SCHEMA_INVALID',
      'AI 输出不是合法 JSON（已自动修复一次）。',
      error instanceof Error ? error.message : undefined,
    );
  }
}
