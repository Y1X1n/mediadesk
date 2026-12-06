import { assertCapability, loadCapabilities, type Capabilities } from '@mediadesk/core';

/**
 * 成片入口统一能力门：默认禁用，关闭时不进入 manifest/ffmpeg。
 * 返回解析后的能力（调用方可用于日志），不做任何 IO 之外的副作用。
 */
export async function requireVideoRender(
  root: string,
  env: NodeJS.ProcessEnv = process.env,
  override?: Capabilities,
): Promise<Capabilities> {
  const capabilities = override ?? (await loadCapabilities(root, env));
  assertCapability(capabilities, 'video_render');
  return capabilities;
}

/**
 * 剪映草稿导出入口统一能力门：默认禁用，关闭时不读母版、不拷贝、不写草稿。
 * 由剪映适配器（#27）在 exportDraft 前调用。
 */
export async function requireJianyingExport(
  root: string,
  env: NodeJS.ProcessEnv = process.env,
  override?: Capabilities,
): Promise<Capabilities> {
  const capabilities = override ?? (await loadCapabilities(root, env));
  assertCapability(capabilities, 'jianying_export');
  return capabilities;
}
