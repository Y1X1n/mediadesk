import { mkdir, rename, rm, stat } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { homedir } from 'node:os';
import {
  atomicWriteFile,
  atomicWriteJson,
  redactText,
  resolveSheetPath,
  type RenderManifest,
} from '@mediadesk/core';
import { renderError, RENDER_FAILED, RENDER_VALIDATION } from './errors.js';
import { assertMediaSpec, mediaStreams, runFfprobe, type FfprobeJson } from './ffprobe.js';
import { runRenderCommand, RENDER_TIMEOUT_MS } from './command.js';
import { validateRenderManifest } from './manifest.js';
import { resolveFfmpegPath, resolveFfprobePath } from './resources.js';
import type { RenderCommand } from './types.js';

export const DEFAULT_RUN_ID_PATTERN = /^run_[A-Za-z0-9_]+$/;
const LOUDNESS_TARGET = -14;
const LOUDNESS_TOLERANCE = 1;
const LOG_LIMIT_BYTES = 1024 * 1024;

export interface RenderPipelineOptions {
  root: string;
  manifest: RenderManifest;
  runId?: string;
  ffmpegPath?: string;
  ffprobePath?: string;
  resourcesDir?: string;
  env?: NodeJS.ProcessEnv;
  timeoutMs?: number;
  /** 失败重试次数；默认 1，最多 1。 */
  retries?: number;
  now?: () => Date;
  homeDir?: string;
  /** 测试注入：覆盖 ffmpeg 执行。 */
  runCommand?: (command: RenderCommand) => Promise<{ stdout: string; stderr: string }>;
  /** 测试注入：覆盖 ffprobe 执行。 */
  probe?: (path: string) => Promise<FfprobeJson>;
}

export interface RenderLoudness {
  target: number;
  output_i: number | null;
  output_tp: number | null;
  measured: boolean;
}

export interface RenderPipelineResult {
  runId: string;
  accountId: string;
  sheetId: string;
  outputFile: string;
  manifestFile: string;
  ffprobeFile: string;
  logFile: string;
  loudnessFile: string;
  attempts: number;
  durationMs: number;
  targetDurationMs: number;
  specPassed: boolean;
  loudness: RenderLoudness;
}

interface SourceInput {
  key: string;
  abs: string;
  hasAudio: boolean;
}

interface OverlayInput {
  key: string;
  abs: string;
  inputIndex: number;
}

interface BgmInput {
  abs: string;
  inputIndex: number;
  /** manifest.audio.bgm_volume（0–1，schema 默认 0.18）。 */
  volume: number;
}

interface LoudnormMeasurement {
  input_i: number;
  input_tp: number;
  input_lra: number;
  input_thresh: number;
  target_offset: number;
}

export interface RenderPlan {
  runId: string;
  outputDir: string;
  outputAbs: string;
  tempAbs: string;
  ffprobePath: string;
  targetDurationMs: number;
  silentAudio: boolean;
  /** 是否执行 loudnorm：仅「无原声且无 BGM」时跳过。 */
  needsLoudnorm: boolean;
  subtitleUsed: boolean;
  bgmUsed: boolean;
  overlayCount: number;
  /** 有音轨时的 loudnorm 第一遍测量命令。 */
  measureCommand: RenderCommand | undefined;
  /** 按给定测量值生成最终渲染命令（无测量时单遍）。 */
  renderCommandFor(measurement: LoudnormMeasurement | null): RenderCommand;
}

function seconds(ms: number): string {
  return (ms / 1000).toFixed(3);
}

function compactTimestamp(now: Date): string {
  const pad = (value: number, size = 2): string => String(value).padStart(size, '0');
  return [
    String(now.getUTCFullYear()),
    pad(now.getUTCMonth() + 1),
    pad(now.getUTCDate()),
    '_',
    pad(now.getUTCHours()),
    pad(now.getUTCMinutes()),
    pad(now.getUTCSeconds()),
  ].join('');
}

function assertRunId(value: string): void {
  if (!DEFAULT_RUN_ID_PATTERN.test(value)) {
    throw renderError(RENDER_VALIDATION, 'run_id 格式非法', {
      remediation: '使用 run_ 前缀 + 字母/数字/下划线',
      details: { run_id: value },
    });
  }
}

/** 生成 run_id（UTC 时间戳），产物可追溯且不含随机性。 */
export function defaultRenderRunId(now: Date = new Date()): string {
  return `run_${compactTimestamp(now)}`;
}

function scaleFilter(scale: number | undefined): string {
  if (scale === undefined || Math.abs(scale - 1) < 0.001) {
    return '';
  }
  const width = `trunc(iw*${scale.toFixed(3)}/2)*2`;
  const height = `trunc(ih*${scale.toFixed(3)}/2)*2`;
  if (scale > 1) {
    return `,scale=${width}:${height},crop=1080:1920`;
  }
  return `,scale=${width}:${height},pad=1080:1920:(ow-iw)/2:(oh-ih)/2:color=black`;
}

function overlayMotionFilter(motion: 'none' | 'slow_zoom_in' | 'slow_zoom_out'): string {
  if (motion === 'none') {
    return '';
  }
  const zoom =
    motion === 'slow_zoom_in'
      ? 'min(zoom+0.0015,1.15)'
      : 'if(lte(zoom,1.0),1.15,max(1.001,zoom-0.0015))';
  return `,zoompan=z='${zoom}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=1:s=1080x1920:fps=30`;
}

function escapeFilterPath(value: string): string {
  // 滤镜内路径：反斜杠转正斜杠并转义冒号/单引号/方括号。
  return value.replace(/\\/g, '/').replace(/([:'[\]])/g, '\\$1');
}

function parseJsonBlock(stderr: string, marker: string): Record<string, unknown> | null {
  // loudnorm 输出是扁平 JSON（无嵌套对象）。用 [^{}] 限定，避免从更早的
  // 非法 `{...}` 片段开始匹配而吞掉噪声导致 JSON.parse 失败（静音+BGM 场景实测）。
  const matches = [
    ...stderr.matchAll(new RegExp(`\\{[^{}]*"${marker}"[^{}]*\\}`, 'g')),
  ];
  const block = matches.at(-1)?.[0];
  if (block === undefined) {
    return null;
  }
  try {
    const parsed = JSON.parse(block) as unknown;
    return typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export function parseLoudnormMeasurement(stderr: string): LoudnormMeasurement | null {
  const raw = parseJsonBlock(stderr, 'input_i');
  if (raw === null) {
    return null;
  }
  const input_i = Number(raw['input_i']);
  const input_tp = Number(raw['input_tp']);
  const input_lra = Number(raw['input_lra']);
  const input_thresh = Number(raw['input_thresh']);
  const target_offset = Number(raw['target_offset']);
  if (![input_i, input_tp, input_lra, input_thresh].every(Number.isFinite)) {
    return null;
  }
  return {
    input_i,
    input_tp,
    input_lra,
    input_thresh,
    target_offset: Number.isFinite(target_offset) ? target_offset : 0,
  };
}

export function parseOutputLoudness(stderr: string): { output_i: number | null; output_tp: number | null } {
  const raw = parseJsonBlock(stderr, 'output_i');
  if (raw === null) {
    return { output_i: null, output_tp: null };
  }
  const read = (key: string): number | null => {
    const value = Number(raw[key]);
    return Number.isFinite(value) ? value : null;
  };
  return { output_i: read('output_i'), output_tp: read('output_tp') };
}

async function fileExists(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile();
  } catch {
    return false;
  }
}

async function renameWithRetry(source: string, target: string): Promise<void> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      await rename(source, target);
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code ?? '';
      if (!['EPERM', 'EACCES', 'EBUSY'].includes(code) || attempt >= 4) {
        throw error;
      }
      await new Promise((resolveDelay) => setTimeout(resolveDelay, 20));
    }
  }
}

function audioInputArgs(sources: SourceInput[], bgm: BgmInput | undefined): string[] {
  const args: string[] = [];
  for (const source of sources) {
    args.push('-i', source.abs);
  }
  if (bgm !== undefined) {
    args.push('-stream_loop', '-1', '-i', bgm.abs);
  }
  return args;
}

/** loudnorm 第一遍：只输出音频测量（-f null），不产生文件。 */
function buildMeasureArgs(
  sources: SourceInput[],
  timeline: RenderManifest['timeline'],
  bgm: BgmInput | undefined,
  silentAudio: boolean,
): string[] {
  const args: string[] = ['-y', ...audioInputArgs(sources, bgm)];
  const filters: string[] = [];
  const concatInputs: string[] = [];
  timeline.forEach((item, index) => {
    const sourceIndex = sources.findIndex((source) => source.key === item.source);
    if (sourceIndex < 0) {
      throw renderError(RENDER_VALIDATION, '时间线 source 未解析', { details: { index } });
    }
    if (sources[sourceIndex]?.hasAudio === true && !silentAudio) {
      filters.push(
        `[${String(sourceIndex)}:a]atrim=start=${seconds(item.start_ms)}:end=${seconds(item.end_ms)},asetpts=PTS-STARTPTS[a${index}]`,
      );
    } else {
      filters.push(
        `anullsrc=channel_layout=stereo:sample_rate=48000,atrim=duration=${seconds(item.end_ms - item.start_ms)},asetpts=PTS-STARTPTS[a${index}]`,
      );
    }
    concatInputs.push(`[a${index}]`);
  });
  let audioLabel = '[a0]';
  if (timeline.length > 1) {
    filters.push(`${concatInputs.join('')}concat=n=${timeline.length}:v=0:a=1[acat]`);
    audioLabel = '[acat]';
  }
  if (bgm !== undefined) {
    filters.push(`[${String(sources.length)}:a]volume=${bgm.volume.toFixed(3)}[bgmvol]`);
    filters.push(`${audioLabel}[bgmvol]amix=inputs=2:duration=first:dropout_transition=2[amix]`);
    audioLabel = '[amix]';
  }
  filters.push(`${audioLabel}loudnorm=I=-14:TP=-1.5:LRA=11:print_format=json[ameas]`);
  args.push('-filter_complex', filters.join(';'), '-map', '[ameas]', '-f', 'null', '-');
  return args;
}

interface RenderArgsInput {
  sources: SourceInput[];
  overlays: OverlayInput[];
  bgm: BgmInput | undefined;
  manifest: RenderManifest;
  tempAbs: string;
  subtitleAbs: string | undefined;
  silentAudio: boolean;
  measurement: LoudnormMeasurement | null;
  targetDurationMs: number;
}

/** 完整滤镜链：scale/crop/setsar/fps → concat → overlay → ASS → amix → loudnorm。 */
function buildRenderArgs(input: RenderArgsInput): { args: string[]; filterComplex: string; cwd: string } {
  const {
    sources,
    overlays,
    bgm,
    manifest,
    tempAbs,
    subtitleAbs,
    silentAudio,
    measurement,
    targetDurationMs,
  } = input;
  const args: string[] = ['-y'];
  for (const source of sources) {
    args.push('-i', source.abs);
  }
  for (const overlay of overlays) {
    args.push('-loop', '1', '-i', overlay.abs);
  }
  if (bgm !== undefined) {
    args.push('-stream_loop', '-1', '-i', bgm.abs);
  }
  const filters: string[] = [];
  const concatInputs: string[] = [];
  const inputIndex = new Map(sources.map((source, index) => [source.key, index]));
  manifest.timeline.forEach((item, index) => {
    const sourceIndex = inputIndex.get(item.source);
    if (sourceIndex === undefined) {
      throw renderError(RENDER_VALIDATION, '时间线 source 未解析', { details: { index } });
    }
    const source = sources[sourceIndex] as SourceInput;
    filters.push(
      `[${String(sourceIndex)}:v]trim=start=${seconds(item.start_ms)}:end=${seconds(item.end_ms)},setpts=PTS-STARTPTS,scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,setsar=1,fps=30${scaleFilter(item.scale)}[v${index}]`,
    );
    if (source.hasAudio && !silentAudio) {
      filters.push(
        `[${String(sourceIndex)}:a]atrim=start=${seconds(item.start_ms)}:end=${seconds(item.end_ms)},asetpts=PTS-STARTPTS[a${index}]`,
      );
    } else {
      filters.push(
        `anullsrc=channel_layout=stereo:sample_rate=48000,atrim=duration=${seconds(item.end_ms - item.start_ms)},asetpts=PTS-STARTPTS[a${index}]`,
      );
    }
    concatInputs.push(`[v${index}][a${index}]`);
  });
  let videoLabel = '[v0]';
  let audioLabel = '[a0]';
  if (manifest.timeline.length > 1) {
    filters.push(`${concatInputs.join('')}concat=n=${manifest.timeline.length}:v=1:a=1[vcat][acat]`);
    videoLabel = '[vcat]';
    audioLabel = '[acat]';
  }
  const overlayByKey = new Map(overlays.map((overlay) => [overlay.key, overlay]));
  let overlayCursor = 0;
  let elapsedMs = 0;
  for (const item of manifest.timeline) {
    if (item.overlay !== undefined) {
      const overlay = overlayByKey.get(item.overlay.media);
      if (overlay === undefined) {
        throw renderError(RENDER_VALIDATION, '贴图素材未解析', {
          details: { media: item.overlay.media },
        });
      }
      const startSec = (elapsedMs + item.overlay.offset_ms) / 1000;
      const endSec = (elapsedMs + item.overlay.offset_ms + item.overlay.duration_ms) / 1000;
      filters.push(
        `[${String(overlay.inputIndex)}:v]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,setsar=1,fps=30${overlayMotionFilter(item.overlay.motion)}[ov${overlayCursor}]`,
      );
      filters.push(
        `${videoLabel}[ov${overlayCursor}]overlay=enable='between(t,${startSec.toFixed(3)},${endSec.toFixed(3)})'[vov${overlayCursor}]`,
      );
      videoLabel = `[vov${overlayCursor}]`;
      overlayCursor += 1;
    }
    elapsedMs += item.end_ms - item.start_ms;
  }
  if (subtitleAbs !== undefined) {
    const subtitleName = escapeFilterPath(basename(subtitleAbs));
    filters.push(`${videoLabel}ass=${subtitleName}[vsub]`);
    videoLabel = '[vsub]';
  }
  if (bgm !== undefined) {
    filters.push(`[${String(bgm.inputIndex)}:a]volume=${bgm.volume.toFixed(3)}[bgmvol]`);
    filters.push(`${audioLabel}[bgmvol]amix=inputs=2:duration=first:dropout_transition=2[amix]`);
    audioLabel = '[amix]';
  }
  if (measurement !== null) {
    filters.push(
      `${audioLabel}loudnorm=I=-14:TP=-1.5:LRA=11:measured_I=${measurement.input_i}:measured_TP=${measurement.input_tp}:measured_LRA=${measurement.input_lra}:measured_thresh=${measurement.input_thresh}:offset=${measurement.target_offset}:linear=true[aout]`,
    );
    audioLabel = '[aout]';
  }
  args.push(
    '-filter_complex',
    filters.join(';'),
    '-map',
    videoLabel,
    '-map',
    audioLabel,
    '-c:v',
    'libx264',
    '-preset',
    'medium',
    '-crf',
    String(manifest.output.crf),
    '-pix_fmt',
    manifest.output.pix_fmt,
    '-r',
    String(manifest.output.fps),
    '-c:a',
    manifest.output.audio_codec,
    '-b:a',
    `${manifest.output.audio_bitrate_kbps}k`,
    '-ar',
    String(manifest.output.sample_rate),
    '-ac',
    String(manifest.output.channels),
    '-movflags',
    '+faststart',
    '-t',
    seconds(targetDurationMs),
    tempAbs,
  );
  // ASS 以相对文件名传入，cwd 固定为字幕所在目录，规避 Windows 中文路径转义问题。
  const cwd = subtitleAbs === undefined ? dirname(tempAbs) : dirname(subtitleAbs);
  return { args, filterComplex: filters.join(';'), cwd };
}

/** 规划渲染：解析素材/字幕、探测音轨、生成测量与渲染命令（不执行）。 */
export async function planRenderPipeline(options: RenderPipelineOptions): Promise<RenderPlan> {
  const manifest = options.manifest;
  const validated = await validateRenderManifest(manifest, { root: options.root });
  const now = options.now?.() ?? new Date();
  const runId = options.runId ?? defaultRenderRunId(now);
  assertRunId(runId);
  const resourceOptions = {
    allowPathFallback: false,
    ...(options.resourcesDir === undefined ? {} : { resourcesDir: options.resourcesDir }),
    ...(options.env === undefined ? {} : { env: options.env }),
  };
  const ffmpegPath = options.ffmpegPath ?? (await resolveFfmpegPath(resourceOptions));
  const ffprobePath = options.ffprobePath ?? (await resolveFfprobePath(resourceOptions));
  const outputDir = resolveSheetPath(
    options.root,
    manifest.account_id,
    manifest.sheet_id,
    `render/${runId}`,
    'render_output',
  );
  const outputAbs = join(outputDir, 'final.mp4');
  const tempAbs = join(outputDir, 'final.tmp.mp4');
  await mkdir(outputDir, { recursive: true });

  const probe = options.probe ?? ((path: string) => runFfprobe(path, { ffprobePath }));
  const sources: SourceInput[] = [];
  for (const key of [...new Set(manifest.timeline.map((item) => item.source))]) {
    const abs = validated.sourcePaths[key];
    if (abs === undefined) {
      throw renderError(RENDER_VALIDATION, '素材未解析', { details: { source: key } });
    }
    let hasAudio: boolean;
    try {
      hasAudio = mediaStreams(await probe(abs)).audio !== undefined;
    } catch (error) {
      throw renderError(RENDER_VALIDATION, '素材探测失败', { cause: error, details: { source: key } });
    }
    sources.push({ key, abs, hasAudio });
  }
  const overlays: OverlayInput[] = [];
  const overlayKeys = [
    ...new Set(
      manifest.timeline
        .map((item) => item.overlay?.media)
        .filter((value): value is string => value !== undefined),
    ),
  ];
  overlayKeys.forEach((key, index) => {
    const abs = validated.sourcePaths[key];
    if (abs === undefined) {
      throw renderError(RENDER_VALIDATION, '贴图素材未解析', { details: { media: key } });
    }
    overlays.push({ key, abs, inputIndex: sources.length + index });
  });
  let bgm: BgmInput | undefined;
  if (manifest.audio !== undefined) {
    if (validated.bgmPath === undefined) {
      throw renderError(RENDER_VALIDATION, 'BGM 素材未解析', {
        details: { bgm_source: manifest.audio.bgm_source },
      });
    }
    bgm = {
      abs: validated.bgmPath,
      inputIndex: sources.length + overlays.length,
      volume: manifest.audio.bgm_volume,
    };
  }
  let subtitleAbs: string | undefined;
  if (manifest.subtitle_file !== undefined) {
    subtitleAbs = resolveSheetPath(
      options.root,
      manifest.account_id,
      manifest.sheet_id,
      manifest.subtitle_file,
      'subtitle_file',
    );
    if (!(await fileExists(subtitleAbs))) {
      throw renderError(RENDER_VALIDATION, '字幕文件不存在', {
        remediation: '先生成 asr.ass 或修正 manifest.subtitle_file',
        details: { subtitle_file: manifest.subtitle_file },
      });
    }
  }
  const unsupported = manifest.timeline.find(
    (item) => item.transition !== undefined && item.transition.type !== 'hard_cut',
  );
  if (unsupported !== undefined) {
    throw renderError(RENDER_VALIDATION, '暂不支持非硬切转场', {
      remediation: '将 transition.type 改为 hard_cut 或移除 transition',
      details: { type: unsupported.transition?.type },
    });
  }
  const silentAudio = sources.every((source) => !source.hasAudio);
  // 仅「无原声且无 BGM」才跳过 loudnorm；只要有 BGM（即使 volume=0）仍走响度路径，
  // 避免静音+BGM 时产出响度失控的「假成功」。
  const needsLoudnorm = !silentAudio || bgm !== undefined;
  const targetDurationMs = manifest.timeline.reduce(
    (sum, item) => sum + (item.end_ms - item.start_ms),
    0,
  );
  const timeoutMs = options.timeoutMs ?? RENDER_TIMEOUT_MS;
  const measureCommand: RenderCommand | undefined = needsLoudnorm
    ? {
        command: ffmpegPath,
        args: buildMeasureArgs(sources, manifest.timeline, bgm, silentAudio),
        timeoutMs,
        filterComplex: '',
        outputPath: '',
        shell: false,
        cwd: outputDir,
      }
    : undefined;
  return {
    runId,
    outputDir,
    outputAbs,
    tempAbs,
    ffprobePath,
    targetDurationMs,
    silentAudio,
    needsLoudnorm,
    subtitleUsed: subtitleAbs !== undefined,
    bgmUsed: bgm !== undefined,
    overlayCount: overlays.length,
    measureCommand,
    renderCommandFor: (measurement: LoudnormMeasurement | null): RenderCommand => {
      const render = buildRenderArgs({
        sources,
        overlays,
        bgm,
        manifest,
        tempAbs,
        subtitleAbs,
        silentAudio,
        measurement,
        targetDurationMs,
      });
      return {
        command: ffmpegPath,
        args: render.args,
        timeoutMs,
        filterComplex: render.filterComplex,
        outputPath: tempAbs,
        shell: false,
        cwd: render.cwd,
      };
    },
  };
}

/** 证据中的 ffprobe 结果去掉绝对路径（format.filename），避免泄漏家目录/临时目录。 */
function sanitizeProbe(probe: FfprobeJson): FfprobeJson {
  const format = { ...(probe.format as Record<string, unknown>) };
  delete format['filename'];
  return { streams: probe.streams, format: format as FfprobeJson['format'] };
}

function redactLog(value: string, homeDir: string): string {
  const redacted = redactText(value, homeDir);
  return redacted.length > LOG_LIMIT_BYTES ? redacted.slice(redacted.length - LOG_LIMIT_BYTES) : redacted;
}

/**
 * 执行渲染：双遍 loudnorm（有音轨时）→ ffprobe 严格验收 → 成功才落 final.mp4。
 * 失败保留 manifest.used.json/ffmpeg.log/临时文件，绝不产出假成功。
 */
export async function runRenderPipeline(options: RenderPipelineOptions): Promise<RenderPipelineResult> {
  const plan = await planRenderPipeline(options);
  const manifest = options.manifest;
  const runCommand = options.runCommand ?? runRenderCommand;
  const probe = options.probe ?? ((path: string) => runFfprobe(path, { ffprobePath: plan.ffprobePath }));
  const homeDir = options.homeDir ?? homedir();
  const now = options.now ?? (() => new Date());
  const retries = Math.min(Math.max(options.retries ?? 1, 0), 1);
  const manifestFile = join(plan.outputDir, 'manifest.used.json');
  const ffprobeFile = join(plan.outputDir, 'ffprobe.json');
  const logFile = join(plan.outputDir, 'ffmpeg.log');
  const loudnessFile = join(plan.outputDir, 'loudness.json');
  const logs: string[] = [];
  let attempts = 0;
  let lastError: unknown;
  let measurement: LoudnormMeasurement | null = null;
  // 混音完全静音（input_i=-inf）时无可测响度：不注入 loudnorm，也不把静音判为失败。
  let silentMix = false;
  let loudness: RenderLoudness = { target: LOUDNESS_TARGET, output_i: null, output_tp: null, measured: false };
  let specPassed = false;
  let durationMs = 0;

  await atomicWriteJson(manifestFile, {
    schema_version: 1,
    run_id: plan.runId,
    account_id: manifest.account_id,
    sheet_id: manifest.sheet_id,
    started_at: now().toISOString(),
    target_duration_ms: plan.targetDurationMs,
    silent_audio: plan.silentAudio,
    subtitle_used: plan.subtitleUsed,
    bgm_used: plan.bgmUsed,
    overlay_count: plan.overlayCount,
    filter_complex: plan.renderCommandFor(null).filterComplex,
    manifest,
  });

  try {
    if (plan.measureCommand !== undefined) {
      const measured = await runCommand(plan.measureCommand);
      logs.push('# loudnorm measurement', measured.stderr);
      measurement = parseLoudnormMeasurement(measured.stderr);
      if (measurement === null) {
        // 全静音混音会得到 input_i=-inf；这不是失败，而是没有可测响度，跳过归一。
        if (/"input_i"\s*:\s*"-inf"/.test(measured.stderr)) {
          measurement = null;
          silentMix = true;
        } else {
          throw renderError(RENDER_FAILED, 'loudnorm 测量结果无法解析', {
            remediation: '检查音轨与 ffmpeg 版本',
          });
        }
      }
    }
    for (let attempt = 0; attempt <= retries; attempt += 1) {
      attempts = attempt + 1;
      await rm(plan.tempAbs, { force: true });
      try {
        const rendered = await runCommand(plan.renderCommandFor(measurement));
        logs.push(`# render attempt ${String(attempts)}`, rendered.stderr);
        const probeResult = await probe(plan.tempAbs);
        const spec = assertMediaSpec(probeResult, {
          width: 1080,
          height: 1920,
          fps: 30,
          videoCodec: 'h264',
          pixFmt: 'yuv420p',
          audioCodec: 'aac',
          sampleRate: 48000,
          channels: 2,
          targetDurationMs: plan.targetDurationMs,
          durationToleranceMs: 200,
        });
        if (!spec.passed) {
          throw renderError(RENDER_FAILED, 'ffprobe 验收不通过', {
            remediation: '检查滤镜链与素材规格',
            details: { issues: spec.issues },
          });
        }
        durationMs = spec.actual.durationMs ?? 0;
        if (plan.needsLoudnorm && !silentMix) {
          const verify = await runCommand({
            command: plan.renderCommandFor(measurement).command,
            args: ['-y', '-i', plan.tempAbs, '-af', 'loudnorm=I=-14:TP=-1.5:LRA=11:print_format=json', '-f', 'null', '-'],
            timeoutMs: plan.renderCommandFor(measurement).timeoutMs,
            filterComplex: '',
            outputPath: '',
            shell: false,
            cwd: plan.outputDir,
          });
          logs.push('# loudness verify', verify.stderr);
          const measuredOutput = parseOutputLoudness(verify.stderr);
          loudness = {
            target: LOUDNESS_TARGET,
            output_i: measuredOutput.output_i,
            output_tp: measuredOutput.output_tp,
            measured: true,
          };
          if (
            measuredOutput.output_i === null ||
            Math.abs(measuredOutput.output_i - LOUDNESS_TARGET) > LOUDNESS_TOLERANCE
          ) {
            throw renderError(RENDER_FAILED, '响度未达目标', {
              remediation: '检查 loudnorm 双遍参数',
              details: { target: LOUDNESS_TARGET, actual: measuredOutput.output_i },
            });
          }
        }
        await renameWithRetry(plan.tempAbs, plan.outputAbs);
        await atomicWriteJson(ffprobeFile, sanitizeProbe(probeResult));
        await atomicWriteJson(loudnessFile, loudness);
        specPassed = true;
        lastError = undefined;
        break;
      } catch (error) {
        lastError = error;
      }
    }
    if (lastError !== undefined) {
      throw lastError;
    }
  } finally {
    await atomicWriteFile(logFile, `${redactLog(logs.join('\n'), homeDir)}\n`);
  }
  return {
    runId: plan.runId,
    accountId: manifest.account_id,
    sheetId: manifest.sheet_id,
    outputFile: `render/${plan.runId}/final.mp4`,
    manifestFile: `render/${plan.runId}/manifest.used.json`,
    ffprobeFile: `render/${plan.runId}/ffprobe.json`,
    logFile: `render/${plan.runId}/ffmpeg.log`,
    loudnessFile: `render/${plan.runId}/loudness.json`,
    attempts,
    durationMs,
    targetDurationMs: plan.targetDurationMs,
    specPassed,
    loudness,
  };
}
