import { spawn } from 'node:child_process';
import { access, mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { homedir } from 'node:os';
import { MdeskError } from '@mediadesk/core';
import { coverError, COVER_TEMPLATE_INVALID } from './errors.js';
import { COVER_THEMES, type CoverPlan } from './template.js';

/** 渲染器：注入以复用 ffmpeg 或测试桩；返回输出字节数。 */
export type CoverRasterizer = (input: { svgPath: string; pngPath: string; width: number; height: number }) => Promise<number>;

export interface RasterizeOptions {
  /** 覆盖渲染器（测试/自定义实现）。 */
  rasterizer?: CoverRasterizer;
  /** ffmpeg 可执行文件；缺省尝试 MEDIADESK_FFMPEG_PATH 与 ffmpeg-static。 */
  ffmpegPath?: string;
  env?: NodeJS.ProcessEnv;
  timeoutMs?: number;
}

/** 常见中文字体候选（仅系统字体文件路径，不打包字体）。 */
export function cjkFontCandidates(platform: NodeJS.Platform = process.platform): string[] {
  if (platform === 'win32') {
    const dir = process.env['WINDIR'] ?? 'C:\\Windows';
    return ['msyh.ttc', 'msyhbd.ttc', 'simhei.ttf', 'simsun.ttc'].map((name) => join(dir, 'Fonts', name));
  }
  if (platform === 'darwin') {
    return [
      '/System/Library/Fonts/PingFang.ttc',
      '/System/Library/Fonts/STHeiti Medium.ttc',
      '/Library/Fonts/Arial Unicode.ttf',
    ];
  }
  return [
    '/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc',
    '/usr/share/fonts/truetype/noto/NotoSansCJK-Regular.ttc',
    '/usr/share/fonts/noto-cjk/NotoSansCJK-Regular.ttc',
  ];
}

/** 系统是否具备可用中文字体（用于诊断/测试按环境跳过 PNG 渲染）。 */
export async function hasCjkFont(platform: NodeJS.Platform = process.platform): Promise<boolean> {
  return (await firstExisting(cjkFontCandidates(platform))) !== undefined;
}

async function firstExisting(paths: string[]): Promise<string | undefined> {
  for (const path of paths) {
    try {
      await access(path);
      return path;
    } catch {
      // 继续尝试下一个。
    }
  }
  return undefined;
}

async function defaultFfmpegPath(options: RasterizeOptions): Promise<string | undefined> {
  const env = options.env ?? process.env;
  if (options.ffmpegPath !== undefined) {
    return options.ffmpegPath;
  }
  const fromEnv = env['MEDIADESK_FFMPEG_PATH'];
  if (fromEnv !== undefined && fromEnv.trim() !== '') {
    return fromEnv;
  }
  try {
    const { createRequire } = await import('node:module');
    const requireFromHere = createRequire(import.meta.url);
    const value = requireFromHere('ffmpeg-static') as string | null;
    return typeof value === 'string' ? value : undefined;
  } catch {
    return undefined;
  }
}

/**
 * 默认 ffmpeg 渲染器：用 drawtext 在纯色画布上重绘标题（不依赖 SVG 解码器），
 * 输出真实 PNG。字体只用系统字体文件，若找不到则报 COVER_TEMPLATE_INVALID（不静默出空白）。
 */
async function ffmpegRasterizer(
  plan: CoverPlan,
  options: RasterizeOptions,
): Promise<CoverRasterizer> {
  const ffmpeg = await defaultFfmpegPath(options);
  if (ffmpeg === undefined) {
    throw coverError(COVER_TEMPLATE_INVALID, '缺少 ffmpeg，无法把封面转 PNG', {
      remediation: '设置 MEDIADESK_FFMPEG_PATH 或安装 ffmpeg-static；SVG 仍可单独使用',
    });
  }
  const font = await firstExisting(cjkFontCandidates());
  if (font === undefined) {
    throw coverError(COVER_TEMPLATE_INVALID, '未找到系统中文字体，无法转 PNG', {
      remediation: '安装微软雅黑/思源黑体，或注入自定义 rasterizer；SVG 不依赖字体文件',
    });
  }
  const timeoutMs = options.timeoutMs ?? 60_000;
  const fontArg = font.replace(/\\/g, '/').replace(/:/g, '\\:');
  const tokens = COVER_THEMES[plan.theme];
  const color = tokens.background;
  const padding = Math.max(28, Math.round(Math.min(plan.width, plan.height) * 0.06));
  const escapeDrawText = (value: string): string =>
    value.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/:/g, '\\:').replace(/%/g, '\\%');
  return async ({ svgPath, pngPath }) => {
    const filters: string[] = [
      `drawbox=x=${Math.round(plan.width * 0.58)}:y=0:w=${Math.round(plan.width * 0.42)}:h=${plan.height}:color=${tokens.band}@1:t=fill`,
      `drawbox=x=${padding}:y=${padding}:w=${Math.round(plan.width * 0.06)}:h=${Math.max(6, Math.round(plan.width * 0.004))}:color=${tokens.accent}:t=fill`,
      `drawtext=fontfile='${fontArg}':text='MEDIADESK':x=${padding}:y=${padding + 6}:fontsize=${Math.max(18, Math.round(plan.width * 0.018))}:fontcolor=${tokens.muted}`,
    ];
    plan.title.lines.forEach((line, index) => {
      const text = escapeDrawText(line);
      const y = Math.round(plan.height * 0.4) + index * plan.title.lineHeight - plan.title.fontSize;
      filters.push(
        `drawtext=fontfile='${fontArg}':text='${text}':x=${padding}:y=${y}:fontsize=${plan.title.fontSize}:fontcolor=${tokens.text}`,
      );
    });
    const metaSize = Math.max(18, Math.round(plan.width * 0.017));
    filters.push(
      `drawbox=x=${padding}:y=${plan.height - padding - Math.round(metaSize * 2.2)}:w=${Math.round(plan.width * 0.1)}:h=${Math.max(4, Math.round(plan.width * 0.003))}:color=${tokens.accent}:t=fill`,
    );
    const args = [
      '-y',
      '-hide_banner',
      '-loglevel',
      'error',
      '-f',
      'lavfi',
      '-i',
      `color=c=${color}:s=${plan.width}x${plan.height}:d=1`,
      '-vf',
      filters.join(','),
      '-frames:v',
      '1',
      '-update',
      '1',
      pngPath,
    ];
    await mkdir(dirname(pngPath), { recursive: true });
    await writeFile(svgPath, plan.svg, 'utf8');
    return new Promise<number>((resolve, reject) => {
      const child = spawn(ffmpeg, args, { windowsHide: true, shell: false });
      let stderr = '';
      child.stderr.setEncoding('utf8');
      child.stderr.on('data', (chunk: string) => {
        stderr = `${stderr}${chunk}`.slice(-4000);
      });
      const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
      child.on('error', (error) => {
        clearTimeout(timer);
        reject(coverError(COVER_TEMPLATE_INVALID, '封面 PNG 渲染失败', { cause: error }));
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        if (code !== 0) {
          reject(
            coverError(COVER_TEMPLATE_INVALID, '封面 PNG 渲染失败', {
              details: { exit_code: code, stderr_present: stderr.length > 0 },
            }),
          );
          return;
        }
        import('node:fs/promises')
          .then((fs) => fs.stat(pngPath))
          .then((stats) => resolve(stats.size))
          .catch((error: unknown) =>
            reject(coverError(COVER_TEMPLATE_INVALID, '封面 PNG 未生成', { cause: error })),
          );
      });
    });
  };
}

export interface CoverArtifact {
  svgPath: string;
  pngPath: string;
  bytes: number;
}

/**
 * 写封面产物：SVG 必出；PNG 需渲染器（默认 ffmpeg + 系统中文字体）。
 * 路径必须由调用方经 path-guard 解析；此处只负责写文件。
 */
export async function renderCover(
  plan: CoverPlan,
  paths: { svgPath: string; pngPath: string },
  options: RasterizeOptions = {},
): Promise<CoverArtifact> {
  await mkdir(dirname(paths.svgPath), { recursive: true });
  await writeFile(paths.svgPath, plan.svg, 'utf8');
  const rasterize =
    options.rasterizer ??
    (await (async () => {
      const renderer = await ffmpegRasterizer(plan, options);
      return renderer;
    })());
  let bytes: number;
  try {
    bytes = await rasterize({
      svgPath: paths.svgPath,
      pngPath: paths.pngPath,
      width: plan.width,
      height: plan.height,
    });
  } catch (error) {
    if (error instanceof MdeskError) {
      throw error;
    }
    throw coverError(COVER_TEMPLATE_INVALID, '封面 PNG 渲染失败', {
      cause: error,
      remediation: '检查渲染器/字体/磁盘；SVG 已落盘可单独使用',
      details: { preset: plan.preset },
    });
  }
  return { svgPath: paths.svgPath, pngPath: paths.pngPath, bytes };
}

/** 家目录展开（仅用于诊断显示，不写进 SVG）。 */
export function displayHomePath(path: string): string {
  const home = homedir();
  return home.length > 2 ? path.split(home).join('~') : path;
}
