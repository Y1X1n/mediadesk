import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['packages/*/test/**/*.test.ts'],
    exclude: ['**/node_modules/**', '**/dist/**'],
    testTimeout: 30_000,
    hookTimeout: 30_000,
    coverage: {
      provider: 'v8',
      all: true,
      include: ['packages/*/src/**/*.ts'],
      exclude: ['**/*.d.ts'],
      reportsDirectory: './coverage',
      reporter: ['text', 'json-summary', 'lcov'],
      thresholds: {
        lines: 80,
        branches: 75,
        'packages/core/src/fs/path-guard.ts': { lines: 100, branches: 100 },
        'packages/core/src/state/transitions.ts': { lines: 100, branches: 100 },
      },
    },
  },
});