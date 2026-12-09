import { homedir } from 'node:os';
import { join } from 'node:path';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { logger } from '@mediadesk/engine';

interface AppConfig {
  version: 1;
  workspaceRoot: string;
}

export function defaultWorkspaceRoot(): string {
  return join(homedir(), 'MediaDeskWorkspace');
}

export async function resolveWorkspaceRoot(userDataDir: string): Promise<string> {
  const fromEnv = process.env.MEDIADESK_WORKSPACE;
  if (fromEnv !== undefined && fromEnv.trim().length > 0) {
    return fromEnv;
  }
  const configPath = join(userDataDir, 'app-config.json');
  try {
    const raw = await readFile(configPath, 'utf8');
    const parsed: unknown = JSON.parse(raw);
    if (
      typeof parsed === 'object' &&
      parsed !== null &&
      typeof (parsed as AppConfig).workspaceRoot === 'string' &&
      (parsed as AppConfig).workspaceRoot.length > 0
    ) {
      return (parsed as AppConfig).workspaceRoot;
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      logger.warn('读取应用配置失败，使用默认工作区。', error);
    }
  }
  return defaultWorkspaceRoot();
}

export async function persistWorkspaceRoot(userDataDir: string, root: string): Promise<void> {
  const configPath = join(userDataDir, 'app-config.json');
  await mkdir(userDataDir, { recursive: true });
  const payload: AppConfig = { version: 1, workspaceRoot: root };
  const tmpPath = `${configPath}.tmp`;
  await writeFile(tmpPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  await rename(tmpPath, configPath);
}
