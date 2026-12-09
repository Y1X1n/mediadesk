import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, externalizeDepsPlugin } from 'electron-vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const rootDir = fileURLToPath(new URL('.', import.meta.url));

const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self'",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "frame-src 'self'",
].join('; ');

function cspPlugin(isDev: boolean) {
  return {
    name: 'mediadesk-csp',
    transformIndexHtml(html: string): string {
      if (isDev) {
        return html;
      }
      return html.replace(
        '</head>',
        `    <meta http-equiv="Content-Security-Policy" content="${CSP}">\n  </head>`,
      );
    },
  };
}

export default defineConfig(({ command }) => {
  const isDev = command === 'serve';
  return {
    main: {
      // 将 @mediadesk/engine 打入主进程 bundle，确保安装包内无 workspace symlink 依赖；
      // pi-ai 等纯 JS 依赖保持 external，由 electron-builder 的 node_modules 提供。
      plugins: [externalizeDepsPlugin({ exclude: ['@mediadesk/engine'] })],
      build: {
        outDir: resolve(rootDir, 'dist/main'),
        emptyOutDir: true,
        rollupOptions: {
          input: resolve(rootDir, 'src/main/index.ts'),
          output: {
            format: 'es',
            entryFileNames: 'index.js',
          },
        },
      },
    },
    preload: {
      plugins: [externalizeDepsPlugin()],
      build: {
        outDir: resolve(rootDir, 'dist/preload'),
        emptyOutDir: true,
        rollupOptions: {
          input: resolve(rootDir, 'src/preload/index.ts'),
          output: {
            format: 'cjs',
            entryFileNames: 'index.cjs',
          },
        },
      },
    },
    renderer: {
      root: resolve(rootDir, 'src/renderer'),
      plugins: [react(), tailwindcss(), cspPlugin(isDev)],
      build: {
        outDir: resolve(rootDir, 'dist/renderer'),
        emptyOutDir: true,
        rollupOptions: {
          input: resolve(rootDir, 'src/renderer/index.html'),
        },
      },
    },
  };
});
