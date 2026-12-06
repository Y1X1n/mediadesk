import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import {
  MdeskError,
  assertCapability,
  isAccountId,
  isSheetId,
  loadCapabilities,
  parseEditPlan,
  parseRenderManifest,
  parseSheet,
  resolveAccountPath,
  resolveSheetPath,
  resolveWorkspacePath,
  type RenderManifest,
  type Sheet,
} from '@mediadesk/core';
import { renderError, RENDER_VALIDATION } from './errors.js';
import { editPlanToRenderManifest } from './manifest.js';
import { runRenderPipeline, type RenderPipelineResult } from './pipeline.js';
import { resolveFfmpegPath } from './resources.js';

export interface RunSheetRenderOptions {
  root: string;
  sheetId: string;
  accountId?: string;
  runId?: string;
  /** 直接指定 manifest（相对制片单目录）；缺省按 sheet.step5_edit.edit_plan_path 转换。 */
  manifestPath?: string;
  /** 覆盖 ASS 字幕（相对制片单目录）；缺省 manifest.subtitle_file 或自动探测 asr.ass。 */
  subtitleFile?: string;
  ffmpegPath?: string;
  ffprobePath?: string;
  resourcesDir?: string;
  env?: NodeJS.ProcessEnv;
  timeoutMs?: number;
  retries?: number;
  now?: () => Date;
  homeDir?: string;
  /** 能力开关覆盖（测试/显式恢复）；缺省读取 root/config/capabilities.json + 环境变量。 */
  capabilities?: { video_render: boolean; jianying_export: boolean };
}

export interface SheetRenderReference {
  accountId: string;
  sheet: Sheet;
  sheetDir: string;
}

async function locateSheet(root: string, sheetId: string): Promise<SheetRenderReference> {
  if (!isSheetId(sheetId)) {
    throw renderError(RENDER_VALIDATION, 'sheet_id 格式非法', {
      remediation: '使用 YYYYMMDD_HHmmss_<4hex>',
      details: { field: 'sheet_id' },
    });
  }
  let entries;
  try {
    entries = await readdir(resolveWorkspacePath(root, 'workspaces', 'workspaces'), {
      withFileTypes: true,
    });
  } catch {
    throw renderError(RENDER_VALIDATION, '制片单不存在', { details: { sheet_id: sheetId } });
  }
  for (const entry of entries.sort((left, right) => left.name.localeCompare(right.name, 'en'))) {
    if (!entry.isDirectory() || !isAccountId(entry.name)) {
      continue;
    }
    const sheetDir = resolveAccountPath(root, entry.name, `sheets/${sheetId}`, 'sheet_dir');
    try {
      const sheet = parseSheet(
        JSON.parse(await readFile(join(sheetDir, 'sheet.json'), 'utf8')) as unknown,
      );
      if (sheet.sheet_id === sheetId && sheet.account_id === entry.name) {
        return { accountId: entry.name, sheet, sheetDir };
      }
    } catch {
      // 继续扫描其他账号。
    }
  }
  throw renderError(RENDER_VALIDATION, '制片单不存在', { details: { sheet_id: sheetId } });
}

async function readJson(path: string, label: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(path, 'utf8')) as unknown;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      throw renderError(RENDER_VALIDATION, `${label} 不存在`, {
        remediation: '先生成 edit_plan 或提供 render_manifest',
        details: { file: label },
      });
    }
    throw renderError(RENDER_VALIDATION, `${label} 读取或解析失败`, { cause: error });
  }
}

async function fileExists(path: string): Promise<boolean> {
  try {
    await readFile(path);
    return true;
  } catch {
    return false;
  }
}

/** 载入 manifest：显式路径 > render_manifest.json > edit_plan 转换；附字幕与 ffmpeg 版本。 */
export async function loadSheetRenderManifest(
  options: RunSheetRenderOptions,
): Promise<{ manifest: RenderManifest; reference: SheetRenderReference }> {
  const requestedAccount = options.accountId;
  const reference =
    requestedAccount === undefined
      ? await locateSheet(options.root, options.sheetId)
      : await (async () => {
          const sheetDir = resolveAccountPath(
            options.root,
            requestedAccount,
            `sheets/${options.sheetId}`,
            'sheet_dir',
          );
          const sheet = parseSheet(
            JSON.parse(
              await readFile(join(sheetDir, 'sheet.json'), 'utf8').catch((error: unknown) => {
                throw renderError(RENDER_VALIDATION, '制片单不存在', {
                  cause: error,
                  details: { sheet_id: options.sheetId },
                });
              }),
            ) as unknown,
          );
          if (sheet.sheet_id !== options.sheetId || sheet.account_id !== requestedAccount) {
            throw renderError(RENDER_VALIDATION, 'sheet_id/account_id 与目录不一致', {
              details: { sheet_id: options.sheetId, account_id: requestedAccount },
            });
          }
          return { accountId: requestedAccount, sheet, sheetDir };
        })();
  const ffmpegPath =
    options.ffmpegPath ??
    (await resolveFfmpegPath({
      allowPathFallback: false,
      ...(options.resourcesDir === undefined ? {} : { resourcesDir: options.resourcesDir }),
      ...(options.env === undefined ? {} : { env: options.env }),
    }));
  const ffmpegVersion = await readFfmpegVersion(ffmpegPath);
  const now = options.now ?? (() => new Date());

  let manifest: RenderManifest;
  const manifestRelative = options.manifestPath;
  if (manifestRelative !== undefined) {
    const path = resolveSheetPath(
      options.root,
      reference.accountId,
      options.sheetId,
      manifestRelative,
      'render_manifest',
    );
    manifest = parseRenderManifest(await readJson(path, 'render_manifest.json'));
  } else {
    const defaultManifestPath = resolveSheetPath(
      options.root,
      reference.accountId,
      options.sheetId,
      'render_manifest.json',
      'render_manifest',
    );
    if (await fileExists(defaultManifestPath)) {
      manifest = parseRenderManifest(await readJson(defaultManifestPath, 'render_manifest.json'));
    } else {
      const editPlanPath = reference.sheet.step5_edit?.edit_plan_path;
      if (editPlanPath === undefined) {
        throw renderError(RENDER_VALIDATION, '制片单缺少 edit_plan 或 render_manifest', {
          remediation: '先完成 Step 5 剪辑计划，或提供 --manifest',
          details: { sheet_id: options.sheetId },
        });
      }
      const absolute = resolveSheetPath(
        options.root,
        reference.accountId,
        options.sheetId,
        editPlanPath,
        'edit_plan',
      );
      const plan = parseEditPlan(await readJson(absolute, 'edit_plan.json'));
      if (plan.sheet_id !== options.sheetId || plan.account_id !== reference.accountId) {
        throw renderError(RENDER_VALIDATION, 'edit_plan 与制片单不一致', {
          details: { sheet_id: options.sheetId, account_id: reference.accountId },
        });
      }
      manifest = editPlanToRenderManifest(plan, {
        ffmpegVersion,
        generatedAt: now().toISOString(),
      });
    }
  }
  if (manifest.sheet_id !== options.sheetId || manifest.account_id !== reference.accountId) {
    throw renderError(RENDER_VALIDATION, 'render_manifest 与制片单不一致', {
      details: { sheet_id: options.sheetId, account_id: reference.accountId },
    });
  }

  let subtitleFile = options.subtitleFile ?? manifest.subtitle_file;
  if (subtitleFile === undefined) {
    const autoAss = resolveSheetPath(
      options.root,
      reference.accountId,
      options.sheetId,
      'asr.ass',
      'subtitle_file',
    );
    if (await fileExists(autoAss)) {
      subtitleFile = 'asr.ass';
    }
  }
  const withSubtitle: RenderManifest =
    subtitleFile === undefined
      ? manifest
      : parseRenderManifest({ ...manifest, subtitle_file: subtitleFile });
  return { manifest: withSubtitle, reference };
}

async function readFfmpegVersion(ffmpegPath: string): Promise<string> {
  const { spawn } = await import('node:child_process');
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpegPath, ['-version'], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
    let stdout = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      stdout += chunk;
    });
    child.on('error', (error) => reject(error));
    child.on('close', (code) => {
      const firstLine = stdout.split(/\r?\n/)[0] ?? '';
      const match = /^ffmpeg version\s+(\S+)/.exec(firstLine);
      if (code === 0 && match?.[1] !== undefined) {
        resolve(match[1]);
        return;
      }
      reject(
        new MdeskError('MD_RENDER_FFMPEG_MISSING', 'ffmpeg 版本读取失败', {
          remediation: '检查 ffmpeg 可执行文件',
        }),
      );
    });
  });
}

/** 载入 manifest 并执行渲染；成功返回产物相对路径与实测规格。 */
export async function runSheetRender(
  options: RunSheetRenderOptions,
): Promise<RenderPipelineResult & { subtitleUsed: boolean }> {
  // 默认禁用：在读取 manifest/调用 ffmpeg 之前就拒绝，保证零副作用。
  const capabilities = options.capabilities ?? (await loadCapabilities(options.root, options.env ?? process.env));
  assertCapability(capabilities, 'video_render');
  const { manifest } = await loadSheetRenderManifest(options);
  const result = await runRenderPipeline({
    root: options.root,
    manifest,
    ...(options.runId === undefined ? {} : { runId: options.runId }),
    ...(options.ffmpegPath === undefined ? {} : { ffmpegPath: options.ffmpegPath }),
    ...(options.ffprobePath === undefined ? {} : { ffprobePath: options.ffprobePath }),
    ...(options.resourcesDir === undefined ? {} : { resourcesDir: options.resourcesDir }),
    ...(options.env === undefined ? {} : { env: options.env }),
    ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
    ...(options.retries === undefined ? {} : { retries: options.retries }),
    ...(options.now === undefined ? {} : { now: options.now }),
    ...(options.homeDir === undefined ? {} : { homeDir: options.homeDir }),
  });
  return { ...result, subtitleUsed: manifest.subtitle_file !== undefined };
}
