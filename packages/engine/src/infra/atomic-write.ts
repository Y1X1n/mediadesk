import { closeSync, mkdirSync, openSync, renameSync, unlinkSync, writeSync } from 'node:fs';
import { mkdir, open, rename, unlink } from 'node:fs/promises';
import { dirname } from 'node:path';
import { randomBytes } from 'node:crypto';

function temporaryPath(filePath: string): string {
  return `${filePath}.tmp-${randomBytes(6).toString('hex')}`;
}

export async function atomicWriteFile(filePath: string, data: string | Uint8Array): Promise<void> {
  await mkdir(dirname(filePath), { recursive: true });
  const tmpPath = temporaryPath(filePath);
  const handle = await open(tmpPath, 'w');
  try {
    await handle.writeFile(data);
    await handle.sync();
  } finally {
    await handle.close();
  }
  try {
    await rename(tmpPath, filePath);
  } catch (error) {
    await unlink(tmpPath).catch(() => undefined);
    throw error;
  }
}

export async function atomicWriteJson(filePath: string, value: unknown): Promise<void> {
  await atomicWriteFile(filePath, `${JSON.stringify(value, null, 2)}\n`);
}

export function atomicWriteFileSync(filePath: string, data: string | Uint8Array): void {
  mkdirSync(dirname(filePath), { recursive: true });
  const tmpPath = temporaryPath(filePath);
  const fd = openSync(tmpPath, 'w');
  try {
    if (typeof data === 'string') {
      writeSync(fd, data);
    } else {
      writeSync(fd, data);
    }
  } finally {
    closeSync(fd);
  }
  try {
    renameSync(tmpPath, filePath);
  } catch (error) {
    try {
      unlinkSync(tmpPath);
    } catch {
      // 临时文件可能已不存在，忽略清理失败。
    }
    throw error;
  }
}
