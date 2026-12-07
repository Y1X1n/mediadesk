import { mkdir, readFile, stat } from 'node:fs/promises';
import { dirname } from 'node:path';
import { atomicWriteJson, parseProviders, resolveWorkspacePath } from '@mediadesk/core';

/** 引导页「一键初始化模型配置」：写入不含任何密钥的最小可用模板。 */
export const PROVIDERS_RELATIVE_PATH = 'config/providers.json';
export const PROVIDERS_EXAMPLE_RELATIVE_PATH = 'config/providers.example.json';

export interface ProvidersBootstrapResult {
  path: string;
  /** true=本次写入模板；false=已存在，未覆盖。 */
  created: boolean;
}

/** 最小可用模板：DeepSeek 文本通道 + deepseek_tools；key 只走 safeStorage/环境变量。 */
export const MINIMAL_PROVIDERS_TEMPLATE = {
  schema_version: 3,
  auth_channels: {
    deepseek: {
      type: 'api_key',
      base_url: 'https://api.deepseek.com',
      api_key_env: 'DEEPSEEK_API_KEY',
    },
  },
  task_routing: {
    deconstruct_and_writer: { primary: 'deepseek:deepseek-chat' },
    deai_qa_agent: { primary: 'deepseek:deepseek-chat' },
  },
  budget_guard: {
    daily_api_limit_cny: 50,
    max_images_per_sheet: 4,
  },
  deepseek_tools: {
    enabled: true,
    base_url: 'https://api.deepseek.com',
    api_key_env: 'DEEPSEEK_API_KEY',
  },
} as const;

async function existsFile(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile();
  } catch {
    return false;
  }
}

/**
 * 若 config/providers.json 不存在，写入最小可用模板（经 parseProviders 校验）。
 * - 已存在时不覆盖（保留用户配置）。
 * - 模板不含任何密钥；key 由引导页写入 safeStorage。
 */
export async function bootstrapProvidersConfig(root: string): Promise<ProvidersBootstrapResult> {
  const target = resolveWorkspacePath(root, PROVIDERS_RELATIVE_PATH, 'providers');
  if (await existsFile(target)) {
    return { path: PROVIDERS_RELATIVE_PATH, created: false };
  }
  // 校验模板合法（避免写入不可用配置）。
  const validated = parseProviders(MINIMAL_PROVIDERS_TEMPLATE as unknown);
  await mkdir(dirname(target), { recursive: true });
  await atomicWriteJson(target, validated);
  return { path: PROVIDERS_RELATIVE_PATH, created: true };
}

/** providers.json 是否已存在（供引导页提示「还需初始化模型配置」）。 */
export async function providersConfigExists(root: string): Promise<boolean> {
  return existsFile(resolveWorkspacePath(root, PROVIDERS_RELATIVE_PATH, 'providers'));
}

/** 读取示例模板（若存在）供参考；不存在返回 null（不伪造）。 */
export async function readProvidersExample(root: string): Promise<unknown | null> {
  try {
    return JSON.parse(
      await readFile(resolveWorkspacePath(root, PROVIDERS_EXAMPLE_RELATIVE_PATH, 'providers'), 'utf8'),
    ) as unknown;
  } catch {
    return null;
  }
}
