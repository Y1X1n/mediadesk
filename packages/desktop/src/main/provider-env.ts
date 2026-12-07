import type { Providers } from '@mediadesk/core';

/**
 * 引导页保存的 API Key 接入真实模型通道。
 *
 * 命名约定（均存 safeStorage，明文绝不落盘/日志/IPC）：
 * - `provider.api_key`：全局 key，作用于所有通道的 `api_key_env`；
 * - `provider.<api_key_env 小写>`：按通道覆盖（优先级更高），例如
 *   `provider.deepseek_api_key` 对应 `DEEPSEEK_API_KEY`。
 *
 * 返回的 env 仅用于 main 进程内构造 LlmClient / DeepseekToolsClient；
 * 调用方不得把它写入日志、诊断包或 IPC 返回值。
 */
export const PROVIDER_GLOBAL_KEY = 'provider.api_key';

/** safeStorage 读取最小接口（SecureStore.get 兼容）。 */
export interface SecretReader {
  get(name: string): Promise<string | undefined>;
}

/** 收集 providers 中所有会用到 key 的环境变量名（模型通道 / ASR 云 / DeepSeek 工具）。 */
export function collectApiKeyEnvNames(providers: Providers): string[] {
  const names = new Set<string>();
  for (const channel of Object.values(providers.auth_channels)) {
    if (channel.api_key_env !== undefined) {
      names.add(channel.api_key_env);
    }
  }
  if (providers.asr?.cloud !== undefined) {
    names.add(providers.asr.cloud.api_key_env);
  }
  if (providers.deepseek_tools !== undefined) {
    names.add(providers.deepseek_tools.api_key_env);
  }
  return [...names];
}

/**
 * 构造「凭据覆盖 env」：先读按通道 key（`provider.<env 小写>`），再回退全局 `provider.api_key`。
 * 环境变量已有非空值时仍以 safeStorage 覆盖（用户显式保存优先，便于引导页即时生效）。
 */
export async function buildProviderEnv(
  secure: SecretReader,
  providers: Providers,
  baseEnv: NodeJS.ProcessEnv = process.env,
): Promise<NodeJS.ProcessEnv> {
  const env: NodeJS.ProcessEnv = { ...baseEnv };
  const globalKey = await secure.get(PROVIDER_GLOBAL_KEY);
  for (const envName of collectApiKeyEnvNames(providers)) {
    const perChannel = await secure.get(`provider.${envName.toLowerCase()}`);
    const value = perChannel ?? globalKey;
    if (value !== undefined && value.length > 0) {
      env[envName] = value;
    }
  }
  return env;
}
