import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: 'http://127.0.0.1:8891',
    viewport: { width: 1440, height: 900 },
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  webServer: [
    {
      command: 'node packages/server/dist/main.js',
      url: 'http://127.0.0.1:8891/api/health',
      reuseExistingServer: false,
      timeout: 60_000,
      env: {
        MEDIADESK_HOME: 'e2e/.tmp-home',
        MEDIADESK_WORKSPACE: 'e2e/.tmp-workspace',
        MEDIADESK_PORT: '8891',
        MEDIADESK_ALLOW_BROWSER_LAUNCH: '0',
      },
    },
    {
      command: 'node e2e/searxng-stub.mjs',
      url: 'http://127.0.0.1:8892/search?q=ping&format=json',
      reuseExistingServer: false,
      timeout: 20_000,
    },
  ],
});
