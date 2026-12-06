import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { MdeskError } from './errors.js';
import { parseCapabilitiesFile } from './schema/capabilities.js';

export type CapabilityName = 'video_render' | 'jianying_export';

export interface Capabilities {
  video_render: boolean;
  jianying_export: boolean;
}

export const DEFAULT_CAPABILITIES: Capabilities = {
  video_render: false,
  jianying_export: false,
};

export const CAPABILITY_ENV = 'MEDIADESK_VIDEO_ENABLED';
export const CAPABILITIES_RELATIVE_PATH = 'config/capabilities.json';

export const CAPABILITY_LABELS: Record<CapabilityName, string> = {
  video_render: '视频生成',
  jianying_export: '剪映草稿导出',
};

export interface CapabilitiesFile {
  schema_version: 1;
  features: Partial<Record<CapabilityName, boolean>>;
}

/** 宽松读取：非法文件按默认关闭处理（不阻断文本链路），由 parseCapabilitiesFile 严格校验。 */
function readCapabilitiesFile(value: unknown): CapabilitiesFile | undefined {
  try {
    const parsed = parseCapabilitiesFile(value);
    return { schema_version: 1, features: parsed.features };
  } catch {
    return undefined;
  }
}

/**
 * 解析能力开关：默认全部关闭；`MEDIADESK_VIDEO_ENABLED=1` 同时开启视频渲染与剪映导出。
 * 环境变量是唯一的显式开启方式（配置文件只能显式开启，不能覆盖环境变量的关闭）。
 */
export function resolveCapabilities(
  file: CapabilitiesFile | undefined,
  env: NodeJS.ProcessEnv = process.env,
): Capabilities {
  const features = file?.features ?? {};
  const envOn = env[CAPABILITY_ENV] === '1';
  const pick = (name: CapabilityName): boolean => envOn || features[name] === true;
  return {
    video_render: pick('video_render'),
    jianying_export: pick('jianying_export'),
  };
}

/** 读取工作区 `config/capabilities.json`；缺失/非法按默认关闭处理（不阻断文本链路）。 */
export async function loadCapabilities(
  root: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<Capabilities> {
  let raw: unknown;
  try {
    raw = JSON.parse(await readFile(join(root, CAPABILITIES_RELATIVE_PATH), 'utf8')) as unknown;
  } catch {
    return resolveCapabilities(undefined, env);
  }
  return resolveCapabilities(readCapabilitiesFile(raw), env);
}

export function assertCapability(capabilities: Capabilities, name: CapabilityName): void {
  if (capabilities[name]) {
    return;
  }
  throw new MdeskError(
    'MD_CAPABILITY_DISABLED',
    `${CAPABILITY_LABELS[name]}能力已禁用；如需开启请设 ${CAPABILITY_ENV}=1`,
    {
      remediation: 'v3.0 不生成视频、不拆分视频；恢复需配置 + ADR-0017 复审 + 真实验收，不得仅改开关上线',
      details: { capability: name, enabled: false, env: CAPABILITY_ENV },
    },
  );
}
