import { mkdir, stat } from 'node:fs/promises';
import { join } from 'node:path';

/**
 * 首次启动自动准备目录：装完即可用，不必先在终端建工作区。
 *
 * 只做「目录创建 + 空工作区骨架」：
 * - 工作区根、`workspaces/`、`config/`、`templates/`。
 * - providers.json 模板由 #144 的 bootstrap 负责（此处不写，避免重复写同一文件）。
 *
 * 幂等：已存在的目录不重复创建，不覆盖任何用户文件。
 */
export interface WorkspaceSkeletonResult {
  root: string;
  created: string[];
}

async function ensureDir(path: string, created: string[], label: string): Promise<void> {
  const existing = await stat(path).catch(() => undefined);
  if (existing?.isDirectory() === true) {
    return;
  }
  await mkdir(path, { recursive: true });
  created.push(label);
}

export async function prepareWorkspaceSkeleton(root: string): Promise<WorkspaceSkeletonResult> {
  const created: string[] = [];
  await ensureDir(root, created, '.');
  await ensureDir(join(root, 'workspaces'), created, 'workspaces');
  await ensureDir(join(root, 'config'), created, 'config');
  await ensureDir(join(root, 'templates'), created, 'templates');
  return { root, created };
}
