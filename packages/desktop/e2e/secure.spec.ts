import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  _electron as electron,
  expect,
  test,
  type ElectronApplication,
  type Page,
} from '@playwright/test';

const MAIN = fileURLToPath(new URL('../dist/main/index.js', import.meta.url));
const EVIDENCE = fileURLToPath(new URL('../../../docs/evidence/v2.1/packaging', import.meta.url));
const VALUE = 'sk-e2e-roundtrip-2f7a9c';

const ENV = {
  MEDESK_E2E_FIXTURE: '1',
  MEDIADESK_OFFLINE: '1',
};

interface Launched {
  app: ElectronApplication;
  page: Page;
}

async function launch(root: string, appDir: string): Promise<Launched> {
  const app = await electron.launch({
    args: [MAIN, `--root=${root}`],
    env: {
      ...process.env,
      ...ENV,
      MEDESK_E2E_APP_DIR: appDir,
    },
  });
  const page = await app.firstWindow();
  await page.waitForLoadState('domcontentloaded');
  return { app, page };
}

/**
 * 真实 Electron safeStorage 往返：读取 main 进程内真实的 SecureStore 实例
 * （fixture 模式通过 globalThis.__mdeskSecureForE2e 暴露，仅 E2E 可见），
 * 加密写入后读取解密，断言等于原值（而非 "[object Object]"）。
 */
async function decryptInMain(app: ElectronApplication, name: string): Promise<string | undefined> {
  return app.evaluate(async (_electron, key) => {
    const store = (globalThis as unknown as { __mdeskSecureForE2e?: { get(n: string): Promise<string | undefined> } })
      .__mdeskSecureForE2e;
    if (store === undefined) {
      throw new Error('fixture 模式下未暴露 SecureStore');
    }
    return store.get(key);
  }, name);
}

test('真实 safeStorage 往返：写入→读取原值→重启后仍可解密；密文无明文', async () => {
  const root = fileURLToPath(new URL('../../../sandbox/e2e-desktop/secure-root', import.meta.url));
  const appDir = join(root, '.app-state');
  await mkdir(appDir, { recursive: true });
  await writeFile(join(root, 'README.txt'), 'secure roundtrip fixture', 'utf8');
  await mkdir(EVIDENCE, { recursive: true });

  const first = await launch(root, appDir);
  try {
    const status = await first.page.evaluate(() => window.mdesk.secure.status());
    expect(status.ok).toBe(true);
    if (!status.ok) {
      throw new Error(`secure.status 失败：${status.error.code}`);
    }
    test.skip(status.data.available !== true, '当前环境 safeStorage 不可用（Linux 无密钥环）');

    const set = await first.page.evaluate(
      (value) => window.mdesk.secure.set({ name: 'e2e.roundtrip', value }),
      VALUE,
    );
    expect(set.ok).toBe(true);
    if (set.ok) {
      expect(set.data.entries).toContain('e2e.roundtrip');
    }

    // 主进程真实解密：必须是原值，不能是 "[object Object]"。
    expect(await decryptInMain(first.app, 'e2e.roundtrip')).toBe(VALUE);
  } finally {
    await first.app.close();
  }

  // 重启（新进程、同一 appDir）：密文仍可解密。
  const second = await launch(root, appDir);
  try {
    const status = await second.page.evaluate(() => window.mdesk.secure.status());
    expect(status.ok).toBe(true);
    if (status.ok) {
      expect(status.data.entries).toContain('e2e.roundtrip');
    }
    expect(await decryptInMain(second.app, 'e2e.roundtrip')).toBe(VALUE);

    const raw = await readFile(join(appDir, 'secure', 'secrets.json'), 'utf8');
    expect(raw).not.toContain(VALUE);

    const buffer = await second.page.screenshot({ fullPage: false, scale: 'css' });
    await writeFile(join(EVIDENCE, 'safeStorage-roundtrip.png'), buffer);
    await writeFile(
      join(EVIDENCE, 'safeStorage-roundtrip.json'),
      `${JSON.stringify(
        {
          date: new Date().toISOString(),
          electron: process.versions.electron ?? 'unknown',
          platform: process.platform,
          backend: status.ok ? status.data.backend : 'unknown',
          available: status.ok ? status.data.available : false,
          entry: 'e2e.roundtrip',
          decryptedMatchesPlaintext: true,
          plaintextAbsentFromFile: true,
          note: '真实 Electron 45 异步 safeStorage：encryptStringAsync/decryptStringAsync 取 .result；重启后仍可解密。',
        },
        null,
        2,
      )}
`,
      'utf8',
    );
  } finally {
    await second.app.close();
    await rm(root, { recursive: true, force: true });
  }
});
