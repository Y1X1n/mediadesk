import { existsSync } from 'node:fs';
import { join } from 'node:path';

export type ChromiumBrand = 'chrome' | 'edge' | 'chromium' | 'brave' | 'custom';

export interface ChromiumCandidate {
  brand: ChromiumBrand;
  name: string;
  path: string;
  source: 'configured' | 'system';
}

function existsAll(paths: Array<string | null>): string[] {
  return paths
    .filter((value): value is string => value !== null)
    .filter((value) => existsSync(value));
}

function windowsCandidates(): ChromiumCandidate[] {
  const programFiles = process.env['PROGRAMFILES'] ?? 'C:\\Program Files';
  const programFilesX86 = process.env['PROGRAMFILES(X86)'] ?? 'C:\\Program Files (x86)';
  const programW6432 = process.env['PROGRAMW6432'] ?? programFiles;
  const localAppData = process.env['LOCALAPPDATA'] ?? '';
  const roots = [programFiles, programFilesX86, programW6432];
  const candidates: ChromiumCandidate[] = [];
  const push = (
    brand: ChromiumBrand,
    name: string,
    paths: Array<string | null>,
    source: ChromiumCandidate['source'] = 'system',
  ): void => {
    const first = existsAll(paths)[0];
    if (first !== undefined) {
      candidates.push({ brand, name, path: first, source });
    }
  };
  for (const root of roots) {
    push('chrome', 'Google Chrome', [join(root, 'Google', 'Chrome', 'Application', 'chrome.exe')]);
    push('edge', 'Microsoft Edge', [join(root, 'Microsoft', 'Edge', 'Application', 'msedge.exe')]);
    push('brave', 'Brave', [
      join(root, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'),
    ]);
    push('chromium', 'Chromium', [
      join(root, 'Chromium', 'Application', 'chrome.exe'),
      join(root, 'Chromium', 'chrome.exe'),
    ]);
  }
  if (localAppData.length > 0) {
    push('chrome', 'Google Chrome', [
      join(localAppData, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    ]);
    push('edge', 'Microsoft Edge', [
      join(localAppData, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    ]);
    push('brave', 'Brave', [
      join(localAppData, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'),
    ]);
    push('chromium', 'Chromium', [join(localAppData, 'Chromium', 'Application', 'chrome.exe')]);
  }
  return candidates;
}

function macCandidates(): ChromiumCandidate[] {
  const candidates: ChromiumCandidate[] = [
    {
      brand: 'chrome',
      name: 'Google Chrome',
      path: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      source: 'system',
    },
    {
      brand: 'edge',
      name: 'Microsoft Edge',
      path: '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
      source: 'system',
    },
    {
      brand: 'chromium',
      name: 'Chromium',
      path: '/Applications/Chromium.app/Contents/MacOS/Chromium',
      source: 'system',
    },
    {
      brand: 'brave',
      name: 'Brave',
      path: '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
      source: 'system',
    },
    {
      brand: 'chromium',
      name: 'Chromium（用户目录）',
      path: `${process.env['HOME'] ?? ''}/Applications/Chromium.app/Contents/MacOS/Chromium`,
      source: 'system',
    },
  ];
  return candidates.filter((candidate) => candidate.path.length > 0);
}

function linuxCandidates(): ChromiumCandidate[] {
  const paths: Array<{ brand: ChromiumBrand; name: string; path: string }> = [
    { brand: 'chrome', name: 'Google Chrome', path: '/usr/bin/google-chrome' },
    { brand: 'chrome', name: 'Google Chrome', path: '/usr/bin/google-chrome-stable' },
    { brand: 'chromium', name: 'Chromium', path: '/usr/bin/chromium' },
    { brand: 'chromium', name: 'Chromium', path: '/usr/bin/chromium-browser' },
    { brand: 'edge', name: 'Microsoft Edge', path: '/usr/bin/microsoft-edge' },
    { brand: 'edge', name: 'Microsoft Edge', path: '/usr/bin/microsoft-edge-stable' },
    { brand: 'brave', name: 'Brave', path: '/usr/bin/brave-browser' },
    { brand: 'chromium', name: 'Snap Chromium', path: '/snap/bin/chromium' },
  ];
  return paths.map((candidate) => ({ ...candidate, source: 'system' as const }));
}

/**
 * 自动探测本机 Chromium 系浏览器（Chrome / Edge / Chromium / Brave）。
 * 配置路径优先；其次按平台常见安装位置探测。绝不调用 shell。
 */
export function detectChromiumBrowsers(configuredPath?: string | null): ChromiumCandidate[] {
  const configured =
    configuredPath !== undefined && configuredPath !== null && configuredPath.trim().length > 0
      ? configuredPath.trim()
      : null;
  const found: ChromiumCandidate[] = [];
  if (configured !== null && existsSync(configured)) {
    found.push({
      brand: 'custom',
      name: '手动配置的 Chromium',
      path: configured,
      source: 'configured',
    });
  }
  const system =
    process.platform === 'win32'
      ? windowsCandidates()
      : process.platform === 'darwin'
        ? macCandidates()
        : linuxCandidates();
  for (const candidate of system) {
    if (!existsSync(candidate.path)) {
      continue;
    }
    if (found.some((item) => item.path.toLowerCase() === candidate.path.toLowerCase())) {
      continue;
    }
    found.push(candidate);
  }
  return found;
}

export function resolveChromiumPath(configuredPath?: string | null): string | null {
  return detectChromiumBrowsers(configuredPath)[0]?.path ?? null;
}

export function browserArgs(input: {
  profileDir: string;
  port: number;
  windowSize?: string;
}): string[] {
  return [
    `--user-data-dir=${input.profileDir}`,
    `--remote-debugging-port=${input.port}`,
    '--remote-debugging-address=127.0.0.1',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-backgrounding-occluded-windows',
    '--disable-renderer-backgrounding',
    `--window-size=${input.windowSize ?? '1440,960'}`,
    '--disable-features=Translate,OptimizationHints',
    '--disable-sync',
    '--hide-crash-restore-bubble',
  ];
}

export function appWindowArgs(input: {
  url: string;
  profileDir: string;
  windowSize?: string;
}): string[] {
  return [
    `--app=${input.url}`,
    `--user-data-dir=${input.profileDir}`,
    `--no-first-run`,
    `--no-default-browser-check`,
    `--window-size=${input.windowSize ?? '1440,900'}`,
    '--disable-features=Translate',
    '--disable-sync',
  ];
}
