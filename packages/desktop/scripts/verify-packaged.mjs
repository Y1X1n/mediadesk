import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from '@playwright/test';

const repoRoot = fileURLToPath(new URL('../../..', import.meta.url));
const executablePath = join(
  repoRoot,
  'packages',
  'desktop',
  'release',
  'win-unpacked',
  'MediaDesk.exe',
);
const workspaceRoot = await mkdtemp(join(tmpdir(), 'mediadesk-packaged-ws-'));
const userDataDir = await mkdtemp(join(tmpdir(), 'mediadesk-packaged-ud-'));
const evidenceDir = join(repoRoot, 'docs', 'evidence', 'v4.0', 'phase4');
await mkdir(evidenceDir, { recursive: true });
await writeFile(join(evidenceDir, 'packaged-launch.json'), '{}\n');

const app = await electron.launch({
  executablePath,
  args: [],
  env: {
    ...process.env,
    MEDIADESK_WORKSPACE: workspaceRoot,
    MEDIADESK_USER_DATA: userDataDir,
  },
});
try {
  const page = await app.firstWindow();
  await page.waitForLoadState('domcontentloaded');
  await page.waitForTimeout(1200);
  const info = await page.evaluate(async () => {
    const result = await window.mediadesk.settings.info();
    return result;
  });
  const title = await page.title();
  const shellVisible = await page
    .locator('[data-testid="shell-sidebar"]')
    .isVisible()
    .catch(() => false);
  const report = {
    executablePath,
    title,
    shellVisible,
    workspaceRoot,
    sqlite: info.ok ? info.data.engine.sqlite : false,
    schemaVersion: info.ok ? info.data.engine.schemaVersion : null,
    encryptionAvailable: info.ok ? info.data.encryption.available : null,
  };
  await writeFile(
    join(evidenceDir, 'packaged-launch.json'),
    `${JSON.stringify(report, null, 2)}\n`,
  );
  await page.screenshot({ path: join(evidenceDir, 'packaged-app.png') });
  console.log(JSON.stringify(report));
  if (!shellVisible || !info.ok || info.data.engine.sqlite !== true) {
    process.exitCode = 1;
  }
} finally {
  await app.close();
  await rm(workspaceRoot, { recursive: true, force: true });
  await rm(userDataDir, { recursive: true, force: true });
}
