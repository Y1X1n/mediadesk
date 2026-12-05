import { MdeskError } from '../../errors.js';
import { redactText } from '../../logger.js';
import type { Providers, TaskRouting } from '../../schema/providers.js';

const MODEL_ROUTE_PATTERN = /^([a-z][a-z0-9_]{2,31}):(.+)$/;

export const MODEL_ROUTE_INVALID = 'MD_MODEL_ROUTE_INVALID';

export interface ParsedModelRoute {
  channel: string;
  modelId: string;
  raw: string;
}

export type TaskRouteField = 'primary' | 'fallback';

export interface ResolvedTaskRoute extends ParsedModelRoute {
  task: keyof TaskRouting;
  field: TaskRouteField;
  authChannel: Providers['auth_channels'][string];
}

function routeError(message: string, details: Record<string, unknown>): MdeskError {
  return new MdeskError(MODEL_ROUTE_INVALID, message, {
    exitCode: 5,
    remediation: '检查 providers.json 的 auth_channels 与 task_routing',
    details,
  });
}

/** 解析 `channel:model_id`；格式、空模型或被引用的通道不存在均拒绝。 */
export function parseModelRoute(value: string): ParsedModelRoute {
  const match = MODEL_ROUTE_PATTERN.exec(value);
  const channel = match?.[1];
  const modelId = match?.[2];
  if (channel === undefined || modelId === undefined || modelId.trim().length === 0) {
    throw routeError('模型路由必须为 channel:model_id', { route: redactText(value) });
  }
  if (modelId !== modelId.trim()) {
    throw routeError('模型 ID 不能包含首尾空白', { route: redactText(value), channel });
  }
  return { channel, modelId, raw: value };
}

/** 按 task_routing 解析任务的主/备路由，并校验通道存在。 */
export function resolveTaskRoute(
  providers: Providers,
  task: keyof TaskRouting,
  field: TaskRouteField = 'primary',
): ResolvedTaskRoute {
  const route = providers.task_routing[task];
  if (route === undefined) {
    throw routeError(`providers.json 未配置 task_routing.${task}`, { task, field });
  }
  const value = route[field];
  if (value === undefined) {
    throw routeError(`providers.json 缺少 task_routing.${task}.${field}`, { task, field });
  }
  const parsed = parseModelRoute(value);
  const authChannel = providers.auth_channels[parsed.channel];
  if (authChannel === undefined) {
    throw routeError(`模型路由引用了不存在的通道 ${parsed.channel}`, {
      task,
      field,
      channel: parsed.channel,
    });
  }
  return { ...parsed, task, field, authChannel };
}