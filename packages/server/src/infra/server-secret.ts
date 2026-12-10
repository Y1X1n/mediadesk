import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { MediaDeskError } from './errors.js';
import { ensurePrivateDir, writeFileSecure } from './secret-vault.js';

export interface ServerSecret {
  version: 1;
  webToken: string;
}

const FILE_MODE = 0o600;

/**
 * 本地服务访问口令：首次启动随机生成 32 字节，存放于 0600 的 server-secret.json。
 * 启动器读取该口令，通过 ?token= 换取 HttpOnly 会话 Cookie。
 */
export async function loadOrCreateServerSecret(dir: string): Promise<ServerSecret> {
  await ensurePrivateDir(dir);
  const filePath = join(dir, 'server-secret.json');
  try {
    const raw = await readFile(filePath, 'utf8');
    const parsed: unknown = JSON.parse(raw);
    if (
      typeof parsed === 'object' &&
      parsed !== null &&
      (parsed as ServerSecret).version === 1 &&
      typeof (parsed as ServerSecret).webToken === 'string' &&
      (parsed as ServerSecret).webToken.length >= 32
    ) {
      return parsed as ServerSecret;
    }
    throw new MediaDeskError('ERR_IO', 'server-secret.json 格式无效，请删除后重启以重新生成。');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw error;
    }
  }
  const secret: ServerSecret = {
    version: 1,
    webToken: randomBytes(32).toString('base64url'),
  };
  await writeFileSecure(
    filePath,
    Buffer.from(`${JSON.stringify(secret, null, 2)}\n`, 'utf8'),
    FILE_MODE,
  );
  return secret;
}

export function serverSecretPath(dir: string): string {
  return join(dir, 'server-secret.json');
}
