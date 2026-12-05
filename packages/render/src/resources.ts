import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { access, mkdir, stat } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { atomicWriteJson, resolveAppStateDir } from '@mediadesk/core';
import {
  renderError,
  RENDER_FFMPEG_MISSING,
  RENDER_FFPROBE_MISSING,
  RENDER_TIMEOUT,
  RENDER_FAILED,
} from './errors.js';
import type {
  RenderBinaryInfo,
  RenderBinaryKind,
  RenderBinarySource,
  RenderResourceOptions,
  RenderResources,
} from './types.js';

const requireFromHere = createRequire(import.meta.url);
const VERSION_TIMEOUT_MS = 20_000;

export function platformKey(platform = process.platform, arch = process.arch): string {
  return `${platform}-${arch}`;
}

export function renderBinaryName(kind: RenderBinaryKind, platform = process.platform): string {
  return platform === 'win32' ? `${kind}.exe` : kind;
}

export function defaultRenderResourcesDir(): string {
  return fileURLToPath(new URL('../../../resources', import.meta.url));
}

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

export function staticRenderBinary(kind: RenderBinaryKind): string | null {
  try {
    if (kind === 'ffmpeg') {
      const value = requireFromHere('ffmpeg-static') as string | null;
      return typeof value === 'string' ? value : null;
    }
    const value = requireFromHere('ffprobe-static') as { path?: unknown };
    return typeof value.path === 'string' ? value.path : null;
  } catch {
    return null;
  }
}

export async function findOnPath(command: string, env: NodeJS.ProcessEnv): Promise<string | null> {
  const pathValue = env['PATH'] ?? env['Path'] ?? '';
  const extensions =
    process.platform === 'win32'
      ? (env['PATHEXT'] ?? '.EXE;.CMD;.BAT;.COM').split(';').filter(Boolean)
      : [''];
  for (const directory of pathValue.split(delimiter)) {
    if (directory.length === 0) {
      continue;
    }
    for (const extension of extensions) {
      const candidate = join(directory, `${command}${extension}`);
      if (await exists(candidate)) {
        return candidate;
      }
    }
  }
  return null;
}

/** 简写：返回当前平台 ffmpeg 路径。 */
export async function resolveFfmpegPath(options: RenderResourceOptions = {}): Promise<string> {
  return (await resolveRenderBinary('ffmpeg', options)).path;
}

/** 简写：返回当前平台 ffprobe 路径。 */
export async function resolveFfprobePath(options: RenderResourceOptions = {}): Promise<string> {
  return (await resolveRenderBinary('ffprobe', options)).path;
}

export async function resolveRenderBinary(
  kind: RenderBinaryKind,
  options: RenderResourceOptions = {},
): Promise<{ path: string; source: RenderBinarySource }> {
  const env = options.env ?? process.env;
  const explicit =
    kind === 'ffmpeg'
      ? options.ffmpegPath ?? env['MEDIADESK_FFMPEG_PATH']
      : options.ffprobePath ?? env['MEDIADESK_FFPROBE_PATH'];
  if (explicit !== undefined && explicit.trim().length > 0) {
    if (await exists(explicit)) {
      return { path: explicit, source: 'override' };
    }
    throw renderError(
      kind === 'ffmpeg' ? RENDER_FFMPEG_MISSING : RENDER_FFPROBE_MISSING,
      `${kind} 显式路径不存在`,
      {
        remediation: `检查 MEDIADESK_${kind === 'ffmpeg' ? 'FFMPEG' : 'FFPROBE'}_PATH`,
        details: { binary: kind },
      },
    );
  }
  const packagedResources = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath;
  const resourcesDir =
    options.resourcesDir ??
    env['MEDIADESK_RENDER_RESOURCES'] ??
    (packagedResources === undefined
      ? defaultRenderResourcesDir()
      : join(packagedResources));
  const resourcePath = join(resourcesDir, 'bin', platformKey(), renderBinaryName(kind));
  if (await exists(resourcePath)) {
    return { path: resourcePath, source: 'resources' };
  }
  const fallback = staticRenderBinary(kind);
  if (fallback !== null && (await exists(fallback))) {
    return { path: fallback, source: kind === 'ffmpeg' ? 'ffmpeg-static' : 'ffprobe-static' };
  }
  if (options.allowPathFallback !== false) {
    const fromPath = await findOnPath(kind, env);
    if (fromPath !== null) {
      return { path: fromPath, source: 'path' };
    }
  }
  throw renderError(
    kind === 'ffmpeg' ? RENDER_FFMPEG_MISSING : RENDER_FFPROBE_MISSING,
    `找不到 ${kind} 可执行文件`,
    {
      remediation:
        kind === 'ffmpeg'
          ? '安装 ffmpeg-static 或设置 MEDIADESK_FFMPEG_PATH / MEDIADESK_RENDER_RESOURCES'
          : '安装 ffprobe-static 或设置 MEDIADESK_FFPROBE_PATH / MEDIADESK_RENDER_RESOURCES',
      details: { binary: kind, platform: platformKey() },
    },
  );
}

interface VersionResult {
  version: string;
  versionLine: string;
}

async function runVersion(binaryPath: string, kind: RenderBinaryKind): Promise<VersionResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(binaryPath, ['-version'], {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    let settled = false;
    const finish = (error?: Error): void => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      if (error !== undefined) {
        reject(error);
        return;
      }
      const firstLine = stdout.split(/\r?\n/)[0] ?? '';
      const match = new RegExp(`^${kind} version\\s+(\\S+)`).exec(firstLine);
      if (match?.[1] === undefined) {
        reject(
          renderError(
            kind === 'ffmpeg' ? RENDER_FFMPEG_MISSING : RENDER_FFPROBE_MISSING,
            `${kind} 版本输出无法解析`,
            {
              remediation: '检查二进制是否可执行',
              details: { binary: kind },
            },
          ),
        );
        return;
      }
      resolve({ version: match[1], versionLine: firstLine.trim() });
    };
    const timer = setTimeout(() => {
      child.kill();
      finish(
        renderError(RENDER_TIMEOUT, `${kind} 版本检查超时`, {
          remediation: '检查二进制权限与运行环境',
          details: { binary: kind, timeout_ms: VERSION_TIMEOUT_MS },
        }),
      );
    }, VERSION_TIMEOUT_MS);
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.on('data', (chunk: string) => {
      stderr += chunk;
    });
    child.on('error', (error) => {
      finish(
        renderError(
          kind === 'ffmpeg' ? RENDER_FFMPEG_MISSING : RENDER_FFPROBE_MISSING,
          `${kind} 无法执行`,
          {
            cause: error,
            remediation: '检查二进制路径与执行权限',
            details: { binary: kind, stderr_present: stderr.length > 0 },
          },
        ),
      );
    });
    child.on('close', (code) => {
      if (code === 0) {
        finish();
      } else {
        finish(
          renderError(RENDER_FAILED, `${kind} 版本检查失败`, {
            remediation: '检查二进制完整性与执行环境',
            details: { binary: kind, exit_code: code, stderr_present: stderr.length > 0 },
          }),
        );
      }
    });
  });
}

async function sha256File(path: string): Promise<string> {
  const hash = createHash('sha256');
  await new Promise<void>((resolve, reject) => {
    const stream = createReadStream(path);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve());
    stream.on('error', reject);
  });
  return hash.digest('hex');
}

async function inspectBinary(
  kind: RenderBinaryKind,
  resolved: { path: string; source: RenderBinarySource },
): Promise<RenderBinaryInfo> {
  const metadata = await stat(resolved.path);
  const version = await runVersion(resolved.path, kind);
  const packageName =
    resolved.source === 'resources' || resolved.source === 'ffmpeg-static' || resolved.source === 'ffprobe-static'
      ? kind === 'ffmpeg'
        ? 'ffmpeg-static@5.3.0'
        : 'ffprobe-static@3.1.0'
      : undefined;
  return {
    kind,
    path: resolved.path,
    version: version.version,
    version_line: version.versionLine,
    sha256: await sha256File(resolved.path),
    bytes: metadata.size,
    source: resolved.source,
    license: kind === 'ffmpeg' ? 'GPL-3.0-or-later' : 'MIT (ffprobe-static metadata; embedded FFmpeg build review required)',
    ...(packageName === undefined ? {} : { package: packageName }),
  };
}

/** 自检当前平台 ffmpeg/ffprobe，返回可审计信息（不含绝对路径输出）。 */
export async function checkRenderResources(
  options: RenderResourceOptions = {},
): Promise<RenderResources> {
  const ffmpegResolved = await resolveRenderBinary('ffmpeg', options);
  const ffprobeResolved = await resolveRenderBinary('ffprobe', options);
  const [ffmpeg, ffprobe] = await Promise.all([
    inspectBinary('ffmpeg', ffmpegResolved),
    inspectBinary('ffprobe', ffprobeResolved),
  ]);
  const now = options.now?.() ?? new Date();
  return {
    platform: process.platform,
    arch: process.arch,
    ffmpeg,
    ffprobe,
    generated_at: now.toISOString(),
  };
}

export function renderDiagnosticsPath(appDir?: string): string {
  return join(appDir ?? resolveAppStateDir(), 'diagnostics', 'ffmpeg.json');
}

/** 写诊断信息；不写二进制绝对路径，不记录媒体内容。 */
export async function writeRenderDiagnostics(
  resources: RenderResources,
  options: { appDir?: string } = {},
): Promise<string> {
  const path = renderDiagnosticsPath(options.appDir);
  await mkdir(dirname(path), { recursive: true });
  await atomicWriteJson(path, {
    schema_version: 1,
    platform: resources.platform,
    arch: resources.arch,
    generated_at: resources.generated_at,
    ffmpeg: {
      version: resources.ffmpeg.version,
      version_line: resources.ffmpeg.version_line,
      sha256: resources.ffmpeg.sha256,
      bytes: resources.ffmpeg.bytes,
      source: resources.ffmpeg.source,
      package: resources.ffmpeg.package ?? null,
      license: resources.ffmpeg.license,
    },
    ffprobe: {
      version: resources.ffprobe.version,
      version_line: resources.ffprobe.version_line,
      sha256: resources.ffprobe.sha256,
      bytes: resources.ffprobe.bytes,
      source: resources.ffprobe.source,
      package: resources.ffprobe.package ?? null,
      license: resources.ffprobe.license,
    },
  });
  return path;
}
