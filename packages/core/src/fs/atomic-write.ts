import { open, rename, unlink } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { MdeskError } from '../errors.js';

export interface AtomicWriteOptions {
  /** 文件权限，默认 0o600（凭证/用户数据）。 */
  mode?: number;
  /** Windows 重命名重试次数（EPERM/EEXIST），默认 3。 */
  renameRetries?: number;
  /** 重试间隔毫秒，默认 15。 */
  retryDelayMs?: number;
}

const RETRYABLE_RENAME_CODES = new Set(['EPERM', 'EACCES', 'EEXIST', 'EBUSY']);

function toAtomicError(target: string, error: unknown): MdeskError {
  return new MdeskError('MD_IO_ATOMIC', '原子写失败', {
    cause: error,
    remediation: '检查目标目录权限与占用（同步盘/杀毒软件）后重试',
    details: { file: basename(target), dir: basename(dirname(target)) },
  });
}

async function renameWithRetry(source: string, target: string, options: AtomicWriteOptions): Promise<void> {
  const retries = options.renameRetries ?? 3;
  const delayMs = options.retryDelayMs ?? 15;
  for (let attempt = 0; ; attempt += 1) {
    try {
      await rename(source, target);
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code ?? '';
      if (!RETRYABLE_RENAME_CODES.has(code) || attempt >= retries) {
        throw error;
      }
      await new Promise((resolveDelay) => setTimeout(resolveDelay, delayMs));
    }
  }
}

async function fsyncDirectory(directory: string): Promise<void> {
  try {
    const handle = await open(directory, 'r');
    try {
      await handle.sync();
    } finally {
      await handle.close();
    }
  } catch {
    // Windows 等平台可能不支持目录 fsync；尽力而为。
  }
}

/**
 * 同目录临时文件 → fsync → rename；失败清理临时文件并抛 MD_IO_ATOMIC。
 * 目标父目录必须已存在（账号/制片单目录由命令层创建）。
 */
export async function atomicWriteFile(
  targetPath: string,
  data: string | Uint8Array,
  options: AtomicWriteOptions = {},
): Promise<void> {
  const directory = dirname(targetPath);
  const tempPath = join(
    directory,
    `.${basename(targetPath)}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`,
  );
  let created = false;
  try {
    const handle = await open(tempPath, 'wx', options.mode ?? 0o600);
    created = true;
    try {
      await handle.writeFile(data);
      await handle.sync();
    } finally {
      await handle.close();
    }
    await renameWithRetry(tempPath, targetPath, options);
    await fsyncDirectory(directory);
  } catch (error) {
    if (created) {
      try {
        await unlink(tempPath);
      } catch {
        // 清理失败也不掩盖原始错误。
      }
    }
    throw toAtomicError(targetPath, error);
  }
}

export async function atomicWriteJson(
  targetPath: string,
  value: unknown,
  options: AtomicWriteOptions = {},
): Promise<void> {
  await atomicWriteFile(targetPath, `${JSON.stringify(value)}\n`, options);
}