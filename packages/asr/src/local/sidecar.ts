import { spawn, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { access, mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { resolveAppStateDir, type Logger } from '@mediadesk/core';
import {
  asrError,
  ASR_LOCAL_CANCELLED,
  ASR_LOCAL_CRASH,
  ASR_LOCAL_INSTALL,
  ASR_LOCAL_MODEL,
  ASR_LOCAL_PROTOCOL,
  ASR_LOCAL_TIMEOUT,
  type AsrErrorCode,
} from '../errors.js';
import type { AsrAdapter, AsrInput, AsrTranscription } from '../types.js';

export const LOCAL_ASR_PYTHON = '3.13';
export const LOCAL_ASR_PACKAGES = { 'faster-whisper': '1.2.1', ctranslate2: '4.9.2' } as const;
export const LOCAL_ASR_DEFAULT_MODEL = 'small';
export const LOCAL_ASR_DEFAULT_TIMEOUT_MS = 30 * 60 * 1000;

const LOCAL_ERROR_CODES = new Set<string>([
  ASR_LOCAL_INSTALL,
  ASR_LOCAL_MODEL,
  ASR_LOCAL_CRASH,
  ASR_LOCAL_TIMEOUT,
  ASR_LOCAL_CANCELLED,
  ASR_LOCAL_PROTOCOL,
]);

export interface SidecarPaths {
  venvDir: string;
  modelDir: string;
  pythonPath: string;
  scriptPath: string;
}

export function defaultSidecarPaths(options: { appDir?: string; scriptPath?: string } = {}): SidecarPaths {
  const appDir = options.appDir ?? resolveAppStateDir();
  const venvDir = join(appDir, 'asr-venv');
  const modelDir = join(appDir, 'models', 'faster-whisper');
  const pythonPath =
    process.platform === 'win32'
      ? join(venvDir, 'Scripts', 'python.exe')
      : join(venvDir, 'bin', 'python');
  // dist/local/sidecar.js → ../../python/sidecar.py（包内）
  const scriptPath =
    options.scriptPath ?? join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'python', 'sidecar.py');
  return { venvDir, modelDir, pythonPath, scriptPath };
}

export interface LocalWhisperHealth {
  ok: boolean;
  python: string;
  faster_whisper?: string;
  ctranslate2?: string;
  model_dir: string;
  error?: string;
}

export interface LocalWhisperOptions {
  appDir?: string;
  /** 已安装 venv 的 python；缺省按 appDir 推导。 */
  pythonPath?: string;
  /** sidecar 脚本路径；缺省指向包内 python/sidecar.py。 */
  scriptPath?: string;
  modelDir?: string;
  model?: string;
  language?: string;
  device?: 'cpu' | 'cuda';
  computeType?: string;
  timeoutMs?: number;
  /** 允许联网下载模型；默认 false（离线/已缓存）。 */
  allowDownload?: boolean;
  logger?: Logger;
  /** 测试注入：替换 spawn 的进程（mock 协议）。 */
  spawnImpl?: (command: string, args: string[]) => ChildProcess;
  env?: NodeJS.ProcessEnv;
}

function hashFile(path: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    const stream = createReadStream(path);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
    stream.on('error', reject);
  });
}

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

/** 可复制的安装命令（不执行；用户确认后手动运行）。 */
export function installCommand(paths: Pick<SidecarPaths, 'venvDir'>): string {
  const base = `python -m venv "${paths.venvDir}"`;
  const pip =
    process.platform === 'win32'
      ? `"${paths.venvDir}\\Scripts\\python.exe" -m pip install faster-whisper==${LOCAL_ASR_PACKAGES['faster-whisper']} ctranslate2==${LOCAL_ASR_PACKAGES.ctranslate2}`
      : `"${paths.venvDir}/bin/python" -m pip install faster-whisper==${LOCAL_ASR_PACKAGES['faster-whisper']} ctranslate2==${LOCAL_ASR_PACKAGES.ctranslate2}`;
  return `${base} && ${pip}`;
}

export interface InstallLocalAsrOptions extends LocalWhisperOptions {
  /** 执行安装（需要网络与 Python）；默认 false 只返回命令。 */
  execute?: boolean;
  runCommand?: (command: string, args: string[], env: NodeJS.ProcessEnv) => Promise<{ code: number; stderr: string }>;
}

export interface InstallLocalAsrResult {
  installed: boolean;
  command: string;
  venvDir: string;
  modelDir: string;
  detail?: string;
}

/**
 * 安装本地 ASR：默认只返回可复制命令（不自动联网）。
 * execute=true 时执行 venv + pip；失败返回 MD_ASR_LOCAL_INSTALL。
 */
export async function installLocalAsr(options: InstallLocalAsrOptions = {}): Promise<InstallLocalAsrResult> {
  const paths = defaultSidecarPaths({
    ...(options.appDir === undefined ? {} : { appDir: options.appDir }),
    ...(options.scriptPath === undefined ? {} : { scriptPath: options.scriptPath }),
  });
  const command = installCommand(paths);
  await mkdir(paths.modelDir, { recursive: true });
  if (options.execute !== true) {
    return { installed: false, command, venvDir: paths.venvDir, modelDir: paths.modelDir };
  }
  const run =
    options.runCommand ??
    (async (bin: string, args: string[], env: NodeJS.ProcessEnv) => {
      return new Promise((resolve) => {
        const child = spawn(bin, args, { windowsHide: true, shell: false, env });
        let stderr = '';
        child.stderr.setEncoding('utf8');
        child.stderr.on('data', (chunk: string) => {
          stderr += chunk;
        });
        child.on('close', (code) => resolve({ code: code ?? 1, stderr }));
        child.on('error', (error) => resolve({ code: 1, stderr: String(error) }));
      });
    });
  const env = options.env ?? process.env;
  const python = options.pythonPath ?? 'python';
  const venv = await run(python, ['-m', 'venv', paths.venvDir], env);
  if (venv.code !== 0) {
    throw asrError(ASR_LOCAL_INSTALL, '创建 venv 失败', {
      remediation: `确认已安装 Python ${LOCAL_ASR_PYTHON}；可手动运行：${command}`,
      details: { exit_code: venv.code, stderr_present: venv.stderr.length > 0 },
    });
  }
  const pip = await run(
    paths.pythonPath,
    [
      '-m',
      'pip',
      'install',
      `faster-whisper==${LOCAL_ASR_PACKAGES['faster-whisper']}`,
      `ctranslate2==${LOCAL_ASR_PACKAGES.ctranslate2}`,
    ],
    env,
  );
  if (pip.code !== 0) {
    throw asrError(ASR_LOCAL_INSTALL, 'pip 安装 faster-whisper 失败', {
      remediation: `可手动运行：${command}；若 Python ${LOCAL_ASR_PYTHON} 无 wheel，请改用 whisper.cpp 或云端 ASR`,
      details: { exit_code: pip.code, stderr_present: pip.stderr.length > 0 },
    });
  }
  return { installed: true, command, venvDir: paths.venvDir, modelDir: paths.modelDir };
}

/** 解析 venv python（Windows Scripts/python.exe，POSIX bin/python）。 */
export function venvPython(venvDir: string): string {
  return process.platform === 'win32'
    ? join(venvDir, 'Scripts', 'python.exe')
    : join(venvDir, 'bin', 'python');
}

interface SidecarMessage {
  type?: unknown;
  start_ms?: unknown;
  end_ms?: unknown;
  text?: unknown;
  duration_ms?: unknown;
  provider?: unknown;
  model?: unknown;
  language?: unknown;
  code?: unknown;
  message?: unknown;
}

export class LocalWhisperAdapter implements AsrAdapter {
  readonly id = 'local-faster-whisper' as const;
  private readonly options: LocalWhisperOptions;

  constructor(options: LocalWhisperOptions = {}) {
    this.options = options;
  }

  private paths(): SidecarPaths {
    return defaultSidecarPaths({
      ...(this.options.appDir === undefined ? {} : { appDir: this.options.appDir }),
      ...(this.options.scriptPath === undefined ? {} : { scriptPath: this.options.scriptPath }),
    });
  }

  private spawnSidecar(python: string, args: string[]): ChildProcess {
    if (this.options.spawnImpl !== undefined) {
      return this.options.spawnImpl(python, args);
    }
    const env = { ...(this.options.env ?? process.env) };
    return spawn(python, args, { windowsHide: true, shell: false, env });
  }

  private async waitForClose(child: ChildProcess): Promise<number> {
    return new Promise<number>((resolve) => {
      child.on('close', (value) => resolve(value ?? 1));
      child.on('error', () => resolve(1));
    });
  }

  async health(): Promise<LocalWhisperHealth> {
    const paths = this.paths();
    const python = this.options.pythonPath ?? paths.pythonPath;
    if (!(await exists(python))) {
      throw asrError(ASR_LOCAL_INSTALL, '本地 ASR 未安装', {
        remediation: `运行安装命令：${installCommand(paths)}`,
        details: { python },
      });
    }
    const child = this.spawnSidecar(python, [paths.scriptPath, '--health']);
    let stdout = '';
    let stderr = '';
    child.stdout?.setEncoding('utf8');
    child.stderr?.setEncoding('utf8');
    child.stdout?.on('data', (chunk: string) => {
      stdout += chunk;
    });
    child.stderr?.on('data', (chunk: string) => {
      stderr += chunk;
    });
    const code = await this.waitForClose(child);
    let parsed: LocalWhisperHealth;
    try {
      parsed = JSON.parse(stdout.trim()) as LocalWhisperHealth;
    } catch (error) {
      throw asrError(ASR_LOCAL_CRASH, 'sidecar --health 输出非法', {
        cause: error,
        details: { exit_code: code, stderr_present: stderr.length > 0 },
      });
    }
    if (code !== 0 || parsed.ok !== true) {
      throw asrError(ASR_LOCAL_CRASH, 'sidecar 健康检查失败', {
        remediation: '重新安装本地 ASR 或改用云端',
        details: { exit_code: code, error: parsed.error ?? null },
      });
    }
    return parsed;
  }

  async transcribe(input: AsrInput): Promise<AsrTranscription> {
    if (input.signal?.aborted === true) {
      throw asrError(ASR_LOCAL_CANCELLED, '本地 ASR 已取消');
    }
    const paths = this.paths();
    const python = this.options.pythonPath ?? paths.pythonPath;
    if (!(await exists(python))) {
      throw asrError(ASR_LOCAL_INSTALL, '本地 ASR 未安装', {
        remediation: `运行安装命令：${installCommand(paths)}`,
        details: { python },
      });
    }
    const model = this.options.model ?? LOCAL_ASR_DEFAULT_MODEL;
    const modelDir = this.options.modelDir ?? paths.modelDir;
    if (!this.options.allowDownload && !(await exists(join(modelDir, model)))) {
      // 缓存目录不存在时给出明确提示（不自动联网下载大模型）。
      throw asrError(ASR_LOCAL_MODEL, '模型未缓存', {
        remediation: `将模型放入 ${modelDir}/${model}，或显式允许下载（--download-model）`,
        details: { model, model_dir: modelDir },
      });
    }
    const cancelFile = join(paths.venvDir, `.cancel-${String(process.pid)}-${String(Date.now())}`);
    const request = {
      audio_path: input.audioPath,
      model,
      language: input.language ?? this.options.language ?? 'zh',
      vad_filter: true,
      model_dir: modelDir,
      device: this.options.device ?? 'cpu',
      compute_type: this.options.computeType ?? 'int8',
      local_files_only: this.options.allowDownload !== true,
      cancel_file: cancelFile,
    };
    const env = {
      ...(this.options.env ?? process.env),
      MEDIADESK_ASR_MODEL_DIR: modelDir,
      ...(this.options.allowDownload === true ? {} : { HF_HUB_OFFLINE: '1' }),
      PYTHONIOENCODING: 'utf-8',
    };
    const child = this.options.spawnImpl !== undefined
      ? this.options.spawnImpl(python, [paths.scriptPath])
      : spawn(python, [paths.scriptPath], { windowsHide: true, shell: false, env });
    child.stdin?.on('error', () => undefined);
    child.stdin?.write(`${JSON.stringify(request)}\n`);

    const segments: Array<{ startMs: number; endMs: number; text: string }> = [];
    let done: { duration_ms: number; provider: string; model: string; language: string } | undefined;
    let protocolError: { code: string; message: string } | undefined;
    let cancelled = false;
    let stderrTail = '';
    let timedOut = false;
    const timeoutMs = this.options.timeoutMs ?? LOCAL_ASR_DEFAULT_TIMEOUT_MS;
    const forceKill = (): void => {
      if (child.exitCode === null) {
        child.kill('SIGKILL');
      }
    };
    const sendCancelLine = (): void => {
      if (child.stdin?.writable === true) {
        child.stdin.write('cancel\n');
      }
      setTimeout(forceKill, 2000).unref();
    };
    const requestCancel = (): void => {
      cancelled = true;
      sendCancelLine();
    };
    const timeout = setTimeout(() => {
      timedOut = true;
      sendCancelLine();
    }, timeoutMs);
    timeout.unref();
    const onAbort = (): void => requestCancel();
    input.signal?.addEventListener('abort', onAbort, { once: true });
    const rl = createInterface({ input: child.stdout as NodeJS.ReadableStream });
    child.stderr?.setEncoding('utf8');
    child.stderr?.on('data', (chunk: string) => {
      stderrTail = `${stderrTail}${chunk}`.slice(-4000);
      this.options.logger?.debug('asr.local.stderr', { line: chunk.trim().slice(0, 500) });
    });
    rl.on('line', (line) => {
      let payload: SidecarMessage;
      try {
        payload = JSON.parse(line) as SidecarMessage;
      } catch {
        protocolError ??= { code: ASR_LOCAL_PROTOCOL, message: 'sidecar 输出非 JSON' };
        return;
      }
      switch (payload.type) {
        case 'segment':
          if (
            typeof payload.start_ms === 'number' &&
            typeof payload.end_ms === 'number' &&
            typeof payload.text === 'string'
          ) {
            segments.push({
              startMs: payload.start_ms,
              endMs: payload.end_ms,
              text: payload.text,
            });
          } else {
            protocolError ??= { code: ASR_LOCAL_PROTOCOL, message: 'segment 字段缺失' };
          }
          break;
        case 'done':
          done = {
            duration_ms: Number(payload.duration_ms ?? 0),
            provider: String(payload.provider ?? 'local-faster-whisper'),
            model: String(payload.model ?? model),
            language: String(payload.language ?? 'zh'),
          };
          break;
        case 'cancelled':
          cancelled = true;
          break;
        case 'error':
          if (payload.code === ASR_LOCAL_CANCELLED) {
            cancelled = true;
          } else {
            protocolError ??= {
              code: String(payload.code ?? ASR_LOCAL_PROTOCOL),
              message: String(payload.message ?? 'sidecar 错误'),
            };
          }
          break;
        default:
          break;
      }
    });
    const code = await this.waitForClose(child);
    clearTimeout(timeout);
    input.signal?.removeEventListener('abort', onAbort);
    await rm(cancelFile, { force: true }).catch(() => undefined);

    if (timedOut) {
      throw asrError(ASR_LOCAL_TIMEOUT, '本地 ASR 超时', {
        remediation: '缩短音频或提高超时',
        details: { exit_code: code },
      });
    }
    if (cancelled || input.signal?.aborted === true) {
      throw asrError(ASR_LOCAL_CANCELLED, '本地 ASR 已取消', { details: { exit_code: code } });
    }
    if (protocolError !== undefined) {
      const mapped = LOCAL_ERROR_CODES.has(protocolError.code)
        ? (protocolError.code as AsrErrorCode)
        : ASR_LOCAL_PROTOCOL;
      throw asrError(mapped, protocolError.message, {
        details: { exit_code: code, stderr_present: stderrTail.length > 0 },
      });
    }
    if (code !== 0) {
      throw asrError(ASR_LOCAL_CRASH, 'sidecar 异常退出', {
        details: { exit_code: code, stderr_present: stderrTail.length > 0 },
      });
    }
    if (done === undefined) {
      throw asrError(ASR_LOCAL_PROTOCOL, 'sidecar 未返回 done', {
        details: { segments: segments.length },
      });
    }
    const checksum = await hashFile(input.audioPath).catch(() => undefined);
    return {
      provider: done.provider,
      model: done.model,
      language: done.language,
      durationMs: done.duration_ms,
      segments,
      ...(checksum === undefined ? {} : { checksum }),
    };
  }
}

/** 取消：写取消文件（sidecar 轮询），用于跨进程/无信号场景。 */
export async function requestLocalCancel(cancelFile: string): Promise<void> {
  await mkdir(dirname(cancelFile), { recursive: true });
  await writeFile(cancelFile, 'cancel', 'utf8');
}

/** 云端失败 → 本地切换信号（日志/状态），不静默重试云端。 */
export function shouldFallbackToLocal(errorCode: string): boolean {
  return [
    'MD_ASR_TIMEOUT',
    'MD_ASR_RATE_LIMITED',
    'MD_ASR_REQUEST_FAILED',
    'MD_ASR_PROVIDER_UNAVAILABLE',
    'MD_ASR_FALLBACK_LOCAL',
  ].includes(errorCode);
}
