import { homedir } from 'node:os';
import { resolve, join } from 'node:path';

export const ROOT_ENV = 'MEDIADESK_ROOT';
export const APP_DIR_NAME = '.mediadesk';
export const WORKSPACE_DIR_NAME = 'workspace';

export type RootSource = 'flag' | 'env' | 'default';

export interface ResolvedRoot {
  /** 绝对路径；存在性/可写性由后续命令检查。 */
  root: string;
  source: RootSource;
}

export interface ResolveRootOptions {
  /** --root 参数值 */
  root?: string | undefined;
  env?: NodeJS.ProcessEnv;
  homeDir?: string;
}

export interface ResolveAppStateOptions {
  env?: NodeJS.ProcessEnv;
  homeDir?: string;
}

/** 展开以 ~ 开头的路径；其余原样返回（不做路径安全校验，归 I2 path-guard）。 */
export function expandHomePath(input: string, homeDir: string = homedir()): string {
  if (input === '~') {
    return homeDir;
  }
  if (input.startsWith('~/') || input.startsWith('~\\')) {
    return join(homeDir, input.slice(2));
  }
  return input;
}

/** 默认工作区根：~/.mediadesk/workspace */
export function defaultWorkspaceRoot(homeDir: string = homedir()): string {
  return join(homeDir, APP_DIR_NAME, WORKSPACE_DIR_NAME);
}

/**
 * 根解析优先级：--root > MEDIADESK_ROOT > ~/.mediadesk/workspace。
 */
export function resolveWorkspaceRoot(options: ResolveRootOptions = {}): ResolvedRoot {
  const homeDir = options.homeDir ?? homedir();
  const env = options.env ?? process.env;
  const flagRoot = options.root?.trim();
  if (flagRoot) {
    return { root: resolve(expandHomePath(flagRoot, homeDir)), source: 'flag' };
  }
  const envRoot = env[ROOT_ENV]?.trim();
  if (envRoot) {
    return { root: resolve(expandHomePath(envRoot, homeDir)), source: 'env' };
  }
  return { root: defaultWorkspaceRoot(homeDir), source: 'default' };
}

/** 应用级状态目录（日志/预算/pi 凭证），固定 ~/.mediadesk，不在工作区内。 */
export function resolveAppStateDir(options: ResolveAppStateOptions = {}): string {
  const homeDir = options.homeDir ?? homedir();
  return join(homeDir, APP_DIR_NAME);
}

/** pi agent 凭证目录：~/.mediadesk/pi-agent（可由 PI_CODING_AGENT_DIR 覆盖，见 ADR-0001）。 */
export function resolvePiAgentDir(options: ResolveAppStateOptions = {}): string {
  const env = options.env ?? process.env;
  const fromEnv = env['PI_CODING_AGENT_DIR']?.trim();
  if (fromEnv) {
    return resolve(expandHomePath(fromEnv, options.homeDir ?? homedir()));
  }
  return join(resolveAppStateDir(options), 'pi-agent');
}