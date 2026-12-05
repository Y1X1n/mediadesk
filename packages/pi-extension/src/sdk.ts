import { resolvePiAgentDir } from '@mediadesk/core';
import {
  createAgentSession,
  DefaultResourceLoader,
  SessionManager,
  SettingsManager,
  type AgentSession,
} from '@earendil-works/pi-coding-agent';
import { mediaDeskExtension } from './extension.js';

export interface CreateMediaDeskSessionOptions {
  /** 工作区根（cwd）；必须由调用方显式提供。 */
  root: string;
  /** 测试隔离用；默认 ~/.mediadesk/pi-agent（PI_CODING_AGENT_DIR 可覆盖）。 */
  agentDir?: string;
}

/**
 * 嵌入式会话（ADR-0001 / DEV_SPEC §3.3）。
 *
 * 与 §3.3 的偏差（pi 1.8.0 实际 API）：
 * - `noTools` 取值是 `"all" | "builtin"`，用 `"builtin"` 关闭 bash/read/write/edit 但保留扩展工具。
 * - `noExtensions: true` 阻止发现项目 `.pi/extensions` 与宿主机扩展目录，只加载内联扩展，
 *   落实 "不加载项目 .pi 扩展" 的隔离要求。
 * - `agentDir` 同时传给 createAgentSession，避免默认读取 `~/.pi/agent/auth.json`；
 *   设置使用内存实例，避免复用外部设置。
 */
export async function createMediaDeskSession(
  options: CreateMediaDeskSessionOptions,
): Promise<AgentSession> {
  const agentDir = options.agentDir ?? resolvePiAgentDir();
  const settingsManager = SettingsManager.inMemory();
  const loader = new DefaultResourceLoader({
    cwd: options.root,
    agentDir,
    settingsManager,
    extensionFactories: [mediaDeskExtension],
    additionalExtensionPaths: [],
    noExtensions: true,
  });
  await loader.reload();

  const { session } = await createAgentSession({
    cwd: options.root,
    agentDir,
    settingsManager,
    resourceLoader: loader,
    sessionManager: SessionManager.inMemory(options.root),
    noTools: 'builtin',
  });
  return session;
}