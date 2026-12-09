import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from '@playwright/test';
import { createEngine } from '@mediadesk/engine';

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
const evidenceDir = join(repoRoot, 'docs', 'evidence', 'v5.0', 'final');
await mkdir(evidenceDir, { recursive: true });

const seedEngine = createEngine({
  workspaceRoot,
  credentialPersistence: { load: async () => null, save: async () => undefined },
});
await seedEngine.init();
await seedEngine.projects.create({ title: '打包验收项目' });
seedEngine.cards.createDeck({
  title: '打包验收贴图',
  themeId: 'ink_orange',
  slides: [
    {
      kind: 'cover',
      kicker: 'PACKAGED',
      heading: '离屏 PNG 验收',
      body: 'Electron packaged build',
      bullets: [],
      highlightBox: '',
      footnote: '',
    },
  ],
});
seedEngine.close();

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
  const info = await page.evaluate(async () => window.mediadesk.settings.info());
  const keySave = await page.evaluate(async () =>
    window.mediadesk.settings.saveKey({ providerId: 'deepseek', key: 'sk-packaged-smoke-only' }),
  );
  const title = await page.title();
  const shellVisible = await page
    .locator('[data-testid="shell-sidebar"]')
    .isVisible()
    .catch(() => false);

  await page.locator('[data-testid="nav-cards"]').click();
  await page.locator('.creator-item').first().click();
  await page.locator('[data-testid="cards-export"]').click();
  await page.locator('.toast.is-success').last().waitFor({ timeout: 60_000 });
  await page.waitForTimeout(500);
  const cardsDir = join(workspaceRoot, 'cards');
  const folders = await readdir(cardsDir);
  const fileNames = await readdir(join(cardsDir, folders[0] ?? ''));
  const pngName = fileNames.find((name) => /^P\d+\.png$/.test(name)) ?? 'P01.png';
  const png = await readFile(join(cardsDir, folders[0] ?? '', pngName));
  const pngWidth = png.readUInt32BE(16);
  const pngHeight = png.readUInt32BE(20);
  const pngSignature = png.subarray(0, 8).toString('hex');

  const report = {
    executablePath,
    title,
    shellVisible,
    workspaceRoot,
    sqlite: info.ok ? info.data.engine.sqlite : false,
    schemaVersion: info.ok ? info.data.engine.schemaVersion : null,
    encryptionAvailable: info.ok ? info.data.encryption.available : null,
    keySaved: keySave.ok,
    maskedKey: keySave.ok ? keySave.data.maskedKey : null,
    png: { bytes: png.byteLength, width: pngWidth, height: pngHeight, signature: pngSignature },
  };
  await writeFile(
    join(evidenceDir, 'packaged-launch.json'),
    `${JSON.stringify(report, null, 2)}\n`,
  );
  await page.screenshot({ path: join(evidenceDir, '18-packaged-app.png') });
  console.log(JSON.stringify(report));
  if (
    !shellVisible ||
    !info.ok ||
    info.data.engine.sqlite !== true ||
    !keySave.ok ||
    pngSignature !== '89504e470d0a1a0a' ||
    pngWidth !== 1080 ||
    pngHeight !== 1440
  ) {
    process.exitCode = 1;
  }
} finally {
  await app.close();
  await rm(workspaceRoot, { recursive: true, force: true });
  await rm(userDataDir, { recursive: true, force: true });
}
