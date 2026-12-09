import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  timeout: 90_000,
  expect: { timeout: 20_000 },
  outputDir: '../../sandbox/e2e-desktop-results',
  reporter: [['list']],
  use: {
    trace: 'retain-on-failure',
  },
});
