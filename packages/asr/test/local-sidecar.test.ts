import { describe, expect, it } from 'vitest';
import { access, mkdtemp, rm, writeFile, mkdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { MdeskError, resolveAppStateDir } from '@mediadesk/core';
import {
  LOCAL_ASR_PACKAGES,
  LOCAL_ASR_PYTHON,
  LocalWhisperAdapter,
  defaultSidecarPaths,
  installCommand,
  installLocalAsr,
  requestLocalCancel,
  shouldFallbackToLocal,
  venvPython,
} from '../src/index.js';

const MODEL = 'small';

async function makeEnv(): Promise<{ appDir: string; pythonPath: string; modelDir: string; audio: string }> {
  const appDir = await mkdtemp(join(tmpdir(), 'mdesk-local-asr-'));
  const modelDir = join(appDir, 'models', 'faster-whisper');
  await mkdir(join(modelDir, MODEL), { recursive: true });
  const pythonPath = join(appDir, 'asr-venv', 'Scripts', 'python.exe');
  await mkdir(join(appDir, 'asr-venv', 'Scripts'), { recursive: true });
  await writeFile(pythonPath, 'stub');
  const audio = join(appDir, 'audio.flac');
  await writeFile(audio, 'fake-audio-bytes');
  return { appDir, pythonPath, modelDir, audio };
}

type MockMode =
  | { kind: 'segments'; lines: string[]; exitCode?: number; stderr?: string }
  | { kind: 'error'; code: string; message?: string; exitCode?: number }
  | { kind: 'crash'; exitCode?: number }
  | { kind: 'cancel'; marker?: string; lines?: string[] }
  | { kind: 'no-done'; lines: string[] }
  | { kind: 'hang' };

/**
 * mock sidecar：用当前 Node 进程冒充 python，按协议读 stdin、写 JSONL。
 * 不依赖 Python/模型，验证 segment 解析、取消行、崩溃与超时映射。
 */
function mockSpawn(mode: MockMode | { kind: 'health'; raw: string; stderr?: string; exitCode?: number }) {
  return (_command: string, args: string[]) => {
    if (args.includes('--health')) {
      const raw = mode.kind === 'health' ? mode.raw : '{}';
      const stderr = mode.kind === 'health' ? (mode.stderr ?? '') : '';
      const exitCode = mode.kind === 'health' ? (mode.exitCode ?? 0) : 0;
      return spawn(
        process.execPath,
        [
          '-e',
          `process.exitCode=${exitCode};process.stdout.write(${JSON.stringify(raw)});process.stderr.write(${JSON.stringify(stderr)})`,
        ],
        { windowsHide: true },
      );
    }
    const spec = JSON.stringify(mode);
    const code = `
const fs=require('node:fs');const spec=${spec};let buffer='';let emitted=false;
function out(v){process.stdout.write(JSON.stringify(v)+String.fromCharCode(10));}
function finish(exit){setTimeout(()=>process.exit(exit),20);}
function start(){
  if(emitted)return; emitted=true;
  if(spec.kind==='segments'||spec.kind==='no-done'){
    for(const line of spec.lines){process.stdout.write(line+String.fromCharCode(10));}
    if(spec.stderr){process.stderr.write(spec.stderr);}
    finish(spec.exitCode??0);
  }else if(spec.kind==='error'){
    out({type:'error',code:spec.code,message:spec.message??'mock-error'});
    finish(spec.exitCode??4);
  }else if(spec.kind==='crash'){
    finish(spec.exitCode??9);
  }else if(spec.kind==='cancel'){
    if(spec.marker){fs.writeFileSync(spec.marker,'cancel');}
    out({type:'error',code:'MD_ASR_LOCAL_CANCELLED',message:'已取消'});
    finish(130);
  }else if(spec.kind==='hang'){
    setInterval(()=>{},1000);
  }
}
process.stdin.on('data',(chunk)=>{buffer+=chunk.toString();
  while(buffer.includes(String.fromCharCode(10))){
    const index=buffer.indexOf(String.fromCharCode(10));const line=buffer.slice(0,index);buffer=buffer.slice(index+1);
    if(line.trim()==='cancel'){start();return;}
    if(!emitted&&spec.kind!=='cancel'&&spec.kind!=='hang'){start();}
  }
});
process.stdin.on('end',()=>{if(!emitted&&spec.kind!=='cancel'&&spec.kind!=='hang')start();});
setTimeout(()=>{if(spec.kind==='cancel'||spec.kind==='crash'||spec.kind==='hang'){/* 等待 cancel 行 */}else if(!emitted){start();}},50);
`;
    return spawn(process.execPath, ['-e', code], { windowsHide: true });
  };
}

/** 临时改写 process.platform，用于覆盖 Windows/POSIX 路径分支。 */
function withPlatform<T>(value: NodeJS.Platform, run: () => T): T {
  const original = process.platform;
  Object.defineProperty(process, 'platform', { value, configurable: true });
  try {
    return run();
  } finally {
    Object.defineProperty(process, 'platform', { value: original, configurable: true });
  }
}

async function catchMdesk(promise: Promise<unknown>): Promise<MdeskError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(MdeskError);
    return error as MdeskError;
  }
  throw new Error('预期抛出 MdeskError');
}

describe('本地 ASR 安装/路径/版本', () => {
  it('安装命令固定 faster-whisper 1.2.1 + ctranslate2 4.9.2；venv python 路径按平台', () => {
    const command = installCommand({ venvDir: 'C:/tmp/asr-venv' });
    expect(LOCAL_ASR_PACKAGES['faster-whisper']).toBe('1.2.1');
    expect(LOCAL_ASR_PACKAGES.ctranslate2).toBe('4.9.2');
    expect(command).toContain('faster-whisper==1.2.1');
    expect(command).toContain('ctranslate2==4.9.2');
    expect(LOCAL_ASR_PYTHON).toBe('3.13');
    const venv = venvPython('C:/tmp/asr-venv');
    expect(venv).toMatch(/python(\.exe)?$/);
    const paths = defaultSidecarPaths({ appDir: 'C:/app' });
    expect(paths.modelDir).toContain(join('models', 'faster-whisper'));
    expect(paths.scriptPath.endsWith(join('python', 'sidecar.py'))).toBe(true);
  });

  it('defaultSidecarPaths 不传 appDir 时回退到 resolveAppStateDir；POSIX 分支使用 bin/python', () => {
    const fallback = defaultSidecarPaths();
    const appDir = resolveAppStateDir();
    expect(fallback.venvDir).toBe(join(appDir, 'asr-venv'));
    expect(fallback.modelDir).toBe(join(appDir, 'models', 'faster-whisper'));
    expect(fallback.pythonPath.startsWith(fallback.venvDir)).toBe(true);

    const posix = withPlatform('linux', () => ({
      paths: defaultSidecarPaths({ appDir: '/app' }),
      command: installCommand({ venvDir: '/app/asr-venv' }),
    }));
    expect(posix.paths.pythonPath).toBe(join('/app', 'asr-venv', 'bin', 'python'));
    expect(posix.command).toContain('/app/asr-venv/bin/python" -m pip install');

    const customScript = defaultSidecarPaths({ appDir: 'C:/app', scriptPath: 'C:/custom/sidecar.py' });
    expect(customScript.scriptPath).toBe('C:/custom/sidecar.py');
  });

  it('installLocalAsr 默认不执行；execute 失败返回 MD_ASR_LOCAL_INSTALL 与命令', async () => {
    const appDir = await mkdtemp(join(tmpdir(), 'mdesk-local-asr-'));
    try {
      const dry = await installLocalAsr({ appDir });
      expect(dry.installed).toBe(false);
      expect(dry.command).toContain('faster-whisper==1.2.1');

      const failing = await catchMdesk(
        installLocalAsr({
          appDir,
          execute: true,
          pythonPath: process.execPath,
          runCommand: async () => ({ code: 1, stderr: 'no wheel' }),
        }),
      );
      expect(failing.code).toBe('MD_ASR_LOCAL_INSTALL');
      expect((failing.remediation ?? '').length).toBeGreaterThan(0);
    } finally {
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('execute=true 且 venv/pip 均成功 → installed=true；venv 成功但 pip 失败 → MD_ASR_LOCAL_INSTALL', async () => {
    const appDir = await mkdtemp(join(tmpdir(), 'mdesk-local-asr-'));
    try {
      const calls: Array<{ command: string; args: string[]; env: NodeJS.ProcessEnv }> = [];
      const runCommand = async (command: string, args: string[], env: NodeJS.ProcessEnv) => {
        calls.push({ command, args, env });
        return { code: 0, stderr: '' };
      };
      const ok = await installLocalAsr({ appDir, execute: true, pythonPath: 'python-stub', runCommand });
      expect(ok.installed).toBe(true);
      expect(ok.venvDir).toBe(join(appDir, 'asr-venv'));
      await expect(access(ok.modelDir)).resolves.toBeUndefined();
      expect(calls).toHaveLength(2);
      expect(calls[0]?.command).toBe('python-stub');
      expect(calls[0]?.args).toEqual(['-m', 'venv', join(appDir, 'asr-venv')]);
      expect(calls[1]?.command).toBe(venvPython(join(appDir, 'asr-venv')));
      expect(calls[1]?.args).toEqual([
        '-m',
        'pip',
        'install',
        'faster-whisper==1.2.1',
        'ctranslate2==4.9.2',
      ]);

      const pipFailure = await catchMdesk(
        installLocalAsr({
          appDir,
          execute: true,
          pythonPath: 'python-stub',
          runCommand: async (_command, args) =>
            args[1] === 'venv' ? { code: 0, stderr: '' } : { code: 1, stderr: 'network unreachable' },
        }),
      );
      expect(pipFailure.code).toBe('MD_ASR_LOCAL_INSTALL');
      expect(pipFailure.message).toContain('pip');
      expect(pipFailure.details).toMatchObject({ exit_code: 1, stderr_present: true });
      expect((pipFailure.remediation ?? '')).toContain('faster-whisper==1.2.1');
    } finally {
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('默认 runCommand：真实 spawn 失败（node -m venv / python 不存在）→ MD_ASR_LOCAL_INSTALL', async () => {
    const appDir = await mkdtemp(join(tmpdir(), 'mdesk-local-asr-'));
    try {
      // process.execPath 是 node：`node -m venv` 直接以非 0 退出，走默认 runCommand 分支。
      const nodeAsPython = await catchMdesk(
        installLocalAsr({ appDir, execute: true, pythonPath: process.execPath }),
      );
      expect(nodeAsPython.code).toBe('MD_ASR_LOCAL_INSTALL');
      expect(nodeAsPython.message).toContain('venv');
      expect(nodeAsPython.details).toMatchObject({ exit_code: expect.any(Number), stderr_present: true });

      // 可执行文件不存在：spawn 触发 error 事件后仍返回 exit_code=1。
      const missing = await catchMdesk(
        installLocalAsr({ appDir, execute: true, pythonPath: join(appDir, 'no-such-python.exe') }),
      );
      expect(missing.code).toBe('MD_ASR_LOCAL_INSTALL');
      expect(missing.details).toMatchObject({ exit_code: 1, stderr_present: true });
      expect(missing.message).toContain('venv');
    } finally {
      await rm(appDir, { recursive: true, force: true });
    }
  });

  it('installLocalAsr 不传 appDir/env 时走 resolveAppStateDir 与 process.env', async () => {
    const fakeHome = await mkdtemp(join(tmpdir(), 'mdesk-local-home-'));
    const savedUserProfile = process.env['USERPROFILE'];
    const savedHome = process.env['HOME'];
    process.env['USERPROFILE'] = fakeHome;
    process.env['HOME'] = fakeHome;
    try {
      expect(resolveAppStateDir()).toBe(join(fakeHome, '.mediadesk'));
      const runCommand = async (_command: string, _args: string[], env: NodeJS.ProcessEnv) => {
        expect(env).toBe(process.env);
        return { code: 1, stderr: 'stop' };
      };
      const error = await catchMdesk(installLocalAsr({ execute: true, runCommand }));
      expect(error.code).toBe('MD_ASR_LOCAL_INSTALL');
      expect(error.details).toMatchObject({ exit_code: 1, stderr_present: true });
      // 默认 appDir 下创建了模型目录（resolveAppStateDir 推导）。
      await expect(access(join(fakeHome, '.mediadesk', 'models', 'faster-whisper'))).resolves.toBeUndefined();
    } finally {
      if (savedUserProfile === undefined) {
        delete process.env['USERPROFILE'];
      } else {
        process.env['USERPROFILE'] = savedUserProfile;
      }
      if (savedHome === undefined) {
        delete process.env['HOME'];
      } else {
        process.env['HOME'] = savedHome;
      }
      await rm(fakeHome, { recursive: true, force: true });
    }
  });
});

describe('健康检查与转写协议（mock sidecar，无 Python）', () => {
  it('--health 返回版本；未安装 → MD_ASR_LOCAL_INSTALL；非法输出 → MD_ASR_LOCAL_CRASH', async () => {
    const env = await makeEnv();
    try {
      const healthRaw = JSON.stringify({
        ok: true,
        python: '3.13.17',
        faster_whisper: '1.2.1',
        ctranslate2: '4.9.2',
        model_dir: env.modelDir,
      });
      const ok = new LocalWhisperAdapter({
        appDir: env.appDir,
        pythonPath: env.pythonPath,
        spawnImpl: mockSpawn({ kind: 'health', raw: healthRaw }),
      });
      const health = await ok.health();
      expect(health.ok).toBe(true);
      expect(health.faster_whisper).toBe('1.2.1');

      const missing = new LocalWhisperAdapter({ appDir: env.appDir, pythonPath: join(env.appDir, 'nope.exe') });
      expect((await catchMdesk(missing.health())).code).toBe('MD_ASR_LOCAL_INSTALL');

      const invalid = new LocalWhisperAdapter({
        appDir: env.appDir,
        pythonPath: env.pythonPath,
        spawnImpl: mockSpawn({ kind: 'health', raw: 'not-json' }),
      });
      expect((await catchMdesk(invalid.health())).code).toBe('MD_ASR_LOCAL_CRASH');
    } finally {
      await rm(env.appDir, { recursive: true, force: true });
    }
  });

  it('health：stderr 有输出仍可解析；ok=false 且退出码非 0 → MD_ASR_LOCAL_CRASH', async () => {
    const env = await makeEnv();
    try {
      const healthy = JSON.stringify({
        ok: true,
        python: '3.13.17',
        faster_whisper: '1.2.1',
        ctranslate2: '4.9.2',
        model_dir: env.modelDir,
      });
      const withStderr = new LocalWhisperAdapter({
        appDir: env.appDir,
        pythonPath: env.pythonPath,
        spawnImpl: mockSpawn({ kind: 'health', raw: healthy, stderr: 'warning: huggingface cache miss\n' }),
      });
      const health = await withStderr.health();
      expect(health.ok).toBe(true);
      expect(health.ctranslate2).toBe('4.9.2');

      const broken = new LocalWhisperAdapter({
        appDir: env.appDir,
        pythonPath: env.pythonPath,
        spawnImpl: mockSpawn({
          kind: 'health',
          raw: JSON.stringify({ ok: false, python: '3.13.17', model_dir: env.modelDir, error: 'ctranslate2 missing' }),
          stderr: 'ModuleNotFoundError: ctranslate2\n',
          exitCode: 1,
        }),
      });
      const failure = await catchMdesk(broken.health());
      expect(failure.code).toBe('MD_ASR_LOCAL_CRASH');
      expect(failure.details).toMatchObject({ exit_code: 1, error: 'ctranslate2 missing' });
      expect((failure.remediation ?? '').length).toBeGreaterThan(0);
    } finally {
      await rm(env.appDir, { recursive: true, force: true });
    }
  });

  it('health：未指定 pythonPath 走 paths.pythonPath；默认 spawn（node 跑 .py）→ MD_ASR_LOCAL_CRASH', async () => {
    const bare = await mkdtemp(join(tmpdir(), 'mdesk-local-asr-bare-'));
    try {
      // 未传 pythonPath → 回退到 appDir 推导出的 venv python（此目录未安装 venv）。
      const fallback = new LocalWhisperAdapter({ appDir: bare });
      const missing = await catchMdesk(fallback.health());
      expect(missing.code).toBe('MD_ASR_LOCAL_INSTALL');
      expect(missing.details).toMatchObject({ python: venvPython(join(bare, 'asr-venv')) });

      // 默认 spawn 分支：用 node 执行 sidecar.py，stdout 无 JSON → 解析失败即 CRASH。
      const realSpawn = new LocalWhisperAdapter({ appDir: bare, pythonPath: process.execPath });
      const crash = await catchMdesk(realSpawn.health());
      expect(crash.code).toBe('MD_ASR_LOCAL_CRASH');
      expect(crash.message).toContain('非法');
      expect(crash.details).toMatchObject({ stderr_present: true });
    } finally {
      await rm(bare, { recursive: true, force: true });
    }
  });

  it('segment+done 解析为 AsrTranscription；checksum 为音频 SHA-256', async () => {
    const env = await makeEnv();
    try {
      const adapter = new LocalWhisperAdapter({
        appDir: env.appDir,
        pythonPath: env.pythonPath,
        spawnImpl: mockSpawn({
          kind: 'segments',
          lines: [
            JSON.stringify({ type: 'segment', start_ms: 0, end_ms: 1200, text: '三小时卖出三十份。' }),
            JSON.stringify({ type: 'segment', start_ms: 1200, end_ms: 2500, text: '老客带新客。' }),
            JSON.stringify({ type: 'done', duration_ms: 2500, provider: 'local-faster-whisper', model: 'small', language: 'zh' }),
          ],
        }),
      });
      const result = await adapter.transcribe({ audioPath: env.audio });
      expect(result.provider).toBe('local-faster-whisper');
      expect(result.model).toBe('small');
      expect(result.durationMs).toBe(2500);
      expect(result.segments).toHaveLength(2);
      expect(result.segments[0]).toEqual({ startMs: 0, endMs: 1200, text: '三小时卖出三十份。' });
      expect(result.checksum).toMatch(/^[a-f0-9]{64}$/);
    } finally {
      await rm(env.appDir, { recursive: true, force: true });
    }
  });

  it('模型未缓存 → MD_ASR_LOCAL_MODEL；sidecar error 码透传 INSTALL/MODEL/CRASH', async () => {
    const env = await makeEnv();
    try {
      const uncached = new LocalWhisperAdapter({
        appDir: env.appDir,
        pythonPath: env.pythonPath,
        model: 'large-v3',
      });
      expect((await catchMdesk(uncached.transcribe({ audioPath: env.audio }))).code).toBe('MD_ASR_LOCAL_MODEL');

      for (const [code, expected] of [
        ['MD_ASR_LOCAL_MODEL', 'MD_ASR_LOCAL_MODEL'],
        ['MD_ASR_LOCAL_INSTALL', 'MD_ASR_LOCAL_INSTALL'],
        ['MD_ASR_LOCAL_CRASH', 'MD_ASR_LOCAL_CRASH'],
      ] as const) {
        const adapter = new LocalWhisperAdapter({
          appDir: env.appDir,
          pythonPath: env.pythonPath,
          spawnImpl: mockSpawn({ kind: 'error', code, exitCode: 4 }),
        });
        expect((await catchMdesk(adapter.transcribe({ audioPath: env.audio }))).code).toBe(expected);
      }
    } finally {
      await rm(env.appDir, { recursive: true, force: true });
    }
  });

  it('取消：AbortSignal 写入 cancel 行并映射 MD_ASR_LOCAL_CANCELLED；取消文件 API 可写', async () => {
    const env = await makeEnv();
    try {
      const marker = join(env.appDir, 'cancel-line.seen');
      const adapter = new LocalWhisperAdapter({
        appDir: env.appDir,
        pythonPath: env.pythonPath,
        spawnImpl: mockSpawn({ kind: 'cancel', marker }),
      });
      const controller = new AbortController();
      const promise = adapter.transcribe({ audioPath: env.audio, signal: controller.signal });
      setTimeout(() => controller.abort(), 100);
      expect((await catchMdesk(promise)).code).toBe('MD_ASR_LOCAL_CANCELLED');
      expect(await readFile(marker, 'utf8')).toBe('cancel');

      const cancelFile = join(env.appDir, 'cancel.flag');
      await requestLocalCancel(cancelFile);
      expect(await readFile(cancelFile, 'utf8')).toBe('cancel');
    } finally {
      await rm(env.appDir, { recursive: true, force: true });
    }
  });

  it('超时/崩溃/未返回 done/协议非法 → 稳定错误码', async () => {
    const env = await makeEnv();
    try {
      const hung = new LocalWhisperAdapter({
        appDir: env.appDir,
        pythonPath: env.pythonPath,
        timeoutMs: 100,
        spawnImpl: mockSpawn({ kind: 'cancel' }),
      });
      expect((await catchMdesk(hung.transcribe({ audioPath: env.audio }))).code).toBe('MD_ASR_LOCAL_TIMEOUT');

      const crashed = new LocalWhisperAdapter({
        appDir: env.appDir,
        pythonPath: env.pythonPath,
        spawnImpl: mockSpawn({ kind: 'crash', exitCode: 9 }),
      });
      expect((await catchMdesk(crashed.transcribe({ audioPath: env.audio }))).code).toBe('MD_ASR_LOCAL_CRASH');

      const noDone = new LocalWhisperAdapter({
        appDir: env.appDir,
        pythonPath: env.pythonPath,
        spawnImpl: mockSpawn({ kind: 'no-done', lines: [JSON.stringify({ type: 'segment', start_ms: 0, end_ms: 1, text: 'x' })] }),
      });
      expect((await catchMdesk(noDone.transcribe({ audioPath: env.audio }))).code).toBe('MD_ASR_LOCAL_PROTOCOL');
    } finally {
      await rm(env.appDir, { recursive: true, force: true });
    }
  });

  it('transcribe：spawn 前已 abort → MD_ASR_LOCAL_CANCELLED（不启动子进程）', async () => {
    const env = await makeEnv();
    try {
      let spawned = 0;
      const adapter = new LocalWhisperAdapter({
        appDir: env.appDir,
        pythonPath: env.pythonPath,
        spawnImpl: (command, args) => {
          spawned += 1;
          return mockSpawn({ kind: 'segments', lines: [] })(command, args);
        },
      });
      const controller = new AbortController();
      controller.abort();
      const error = await catchMdesk(adapter.transcribe({ audioPath: env.audio, signal: controller.signal }));
      expect(error.code).toBe('MD_ASR_LOCAL_CANCELLED');
      expect(spawned).toBe(0);
    } finally {
      await rm(env.appDir, { recursive: true, force: true });
    }
  });

  it('transcribe：python 不存在 → MD_ASR_LOCAL_INSTALL 且给出安装命令', async () => {
    const env = await makeEnv();
    try {
      const adapter = new LocalWhisperAdapter({ appDir: env.appDir, pythonPath: join(env.appDir, 'nope.exe') });
      const error = await catchMdesk(adapter.transcribe({ audioPath: env.audio }));
      expect(error.code).toBe('MD_ASR_LOCAL_INSTALL');
      expect(error.details).toMatchObject({ python: join(env.appDir, 'nope.exe') });
      expect(error.remediation ?? '').toContain('faster-whisper==1.2.1');
    } finally {
      await rm(env.appDir, { recursive: true, force: true });
    }
  });

  it('transcribe：stderr 有输出仍成功（仅日志）；segment 缺字段 → MD_ASR_LOCAL_PROTOCOL', async () => {
    const env = await makeEnv();
    try {
      const logged: string[] = [];
      const withStderr = new LocalWhisperAdapter({
        appDir: env.appDir,
        pythonPath: env.pythonPath,
        logger: {
          debug: (event) => logged.push(event),
          info: () => undefined,
          warn: () => undefined,
          error: () => undefined,
          child: () => {
            throw new Error('not used');
          },
        },
        spawnImpl: mockSpawn({
          kind: 'segments',
          stderr: 'loading model from cache\n',
          lines: [
            JSON.stringify({ type: 'segment', start_ms: 0, end_ms: 900, text: '开场。' }),
            JSON.stringify({ type: 'done', duration_ms: 900 }),
          ],
        }),
      });
      const result = await withStderr.transcribe({ audioPath: env.audio });
      expect(result.segments).toHaveLength(1);
      // done 缺省字段回退默认值
      expect(result.provider).toBe('local-faster-whisper');
      expect(result.model).toBe(MODEL);
      expect(result.language).toBe('zh');
      expect(result.durationMs).toBe(900);
      expect(logged).toContain('asr.local.stderr');

      const badSegment = new LocalWhisperAdapter({
        appDir: env.appDir,
        pythonPath: env.pythonPath,
        spawnImpl: mockSpawn({
          kind: 'segments',
          lines: [
            JSON.stringify({ type: 'segment', start_ms: 0, text: '缺 end_ms' }),
            JSON.stringify({ type: 'done', duration_ms: 1 }),
          ],
        }),
      });
      const error = await catchMdesk(badSegment.transcribe({ audioPath: env.audio }));
      expect(error.code).toBe('MD_ASR_LOCAL_PROTOCOL');
      expect(error.message).toContain('segment');
    } finally {
      await rm(env.appDir, { recursive: true, force: true });
    }
  });

  it('transcribe：非 JSON 行 → MD_ASR_LOCAL_PROTOCOL；未知 type 忽略；cancelled 行 → MD_ASR_LOCAL_CANCELLED', async () => {
    const env = await makeEnv();
    try {
      const notJson = new LocalWhisperAdapter({
        appDir: env.appDir,
        pythonPath: env.pythonPath,
        spawnImpl: mockSpawn({ kind: 'segments', lines: ['not-json-line', JSON.stringify({ type: 'done' })] }),
      });
      const protocol = await catchMdesk(notJson.transcribe({ audioPath: env.audio }));
      expect(protocol.code).toBe('MD_ASR_LOCAL_PROTOCOL');
      expect(protocol.details).toMatchObject({ stderr_present: false });

      const unknownType = new LocalWhisperAdapter({
        appDir: env.appDir,
        pythonPath: env.pythonPath,
        spawnImpl: mockSpawn({
          kind: 'segments',
          lines: [
            JSON.stringify({ type: 'heartbeat', elapsed_ms: 10 }),
            JSON.stringify({ type: 'segment', start_ms: 0, end_ms: 500, text: '继续。' }),
            JSON.stringify({ type: 'done', duration_ms: 500, provider: 'local-faster-whisper', model: 'small', language: 'zh' }),
          ],
        }),
      });
      const result = await unknownType.transcribe({ audioPath: env.audio });
      expect(result.segments).toHaveLength(1);
      expect(result.segments[0]?.text).toBe('继续。');

      const cancelledLine = new LocalWhisperAdapter({
        appDir: env.appDir,
        pythonPath: env.pythonPath,
        spawnImpl: mockSpawn({
          kind: 'segments',
          lines: [JSON.stringify({ type: 'segment', start_ms: 0, end_ms: 100, text: '半句' }), JSON.stringify({ type: 'cancelled' })],
        }),
      });
      const cancelled = await catchMdesk(cancelledLine.transcribe({ audioPath: env.audio }));
      expect(cancelled.code).toBe('MD_ASR_LOCAL_CANCELLED');
    } finally {
      await rm(env.appDir, { recursive: true, force: true });
    }
  });

  it('transcribe：未知 error 码 → MD_ASR_LOCAL_PROTOCOL；缺 code/message 用默认文案', async () => {
    const env = await makeEnv();
    try {
      const unknownCode = new LocalWhisperAdapter({
        appDir: env.appDir,
        pythonPath: env.pythonPath,
        spawnImpl: mockSpawn({ kind: 'error', code: 'MD_ASR_SOMETHING_ELSE', message: '未知失败', exitCode: 3 }),
      });
      const mapped = await catchMdesk(unknownCode.transcribe({ audioPath: env.audio }));
      expect(mapped.code).toBe('MD_ASR_LOCAL_PROTOCOL');
      expect(mapped.message).toBe('未知失败');

      // error 行无 code/message：code 回退 PROTOCOL，message 回退默认文案。
      const bare = new LocalWhisperAdapter({
        appDir: env.appDir,
        pythonPath: env.pythonPath,
        spawnImpl: mockSpawn({ kind: 'segments', lines: [JSON.stringify({ type: 'error' })], exitCode: 2 }),
      });
      const fallback = await catchMdesk(bare.transcribe({ audioPath: env.audio }));
      expect(fallback.code).toBe('MD_ASR_LOCAL_PROTOCOL');
      expect(fallback.message).toBe('sidecar 错误');
    } finally {
      await rm(env.appDir, { recursive: true, force: true });
    }
  });

  it('transcribe：音频文件缺失时成功仍返回结果（checksum 省略）', async () => {
    const env = await makeEnv();
    try {
      const adapter = new LocalWhisperAdapter({
        appDir: env.appDir,
        pythonPath: env.pythonPath,
        spawnImpl: mockSpawn({
          kind: 'segments',
          lines: [
            JSON.stringify({ type: 'segment', start_ms: 0, end_ms: 800, text: '只有一行。' }),
            JSON.stringify({ type: 'done', duration_ms: 800 }),
          ],
        }),
      });
      const result = await adapter.transcribe({ audioPath: join(env.appDir, 'missing.flac') });
      expect(result.segments).toHaveLength(1);
      expect(result).not.toHaveProperty('checksum');
    } finally {
      await rm(env.appDir, { recursive: true, force: true });
    }
  });

  it('health：ok=false 且无 error 字段 → details.error 为 null', async () => {
    const env = await makeEnv();
    try {
      const adapter = new LocalWhisperAdapter({
        appDir: env.appDir,
        pythonPath: env.pythonPath,
        spawnImpl: mockSpawn({
          kind: 'health',
          raw: JSON.stringify({ ok: false, python: '3.13.17', model_dir: env.modelDir }),
          exitCode: 1,
        }),
      });
      const error = await catchMdesk(adapter.health());
      expect(error.code).toBe('MD_ASR_LOCAL_CRASH');
      expect(error.details).toMatchObject({ exit_code: 1, error: null });
    } finally {
      await rm(env.appDir, { recursive: true, force: true });
    }
  });

  it('transcribe：默认 spawn 分支（node 冒充 python）→ 非 0 退出 MD_ASR_LOCAL_CRASH；appDir 缺省走家目录', async () => {
    const modelDir = await mkdtemp(join(tmpdir(), 'mdesk-local-asr-models-'));
    await mkdir(join(modelDir, MODEL), { recursive: true });
    const audio = join(modelDir, 'audio.flac');
    await writeFile(audio, 'fake-audio-bytes');
    try {
      // allowDownload=true：跳过模型缓存检查并注入 MEDIADESK_ASR_MODEL_DIR，不再设 HF_HUB_OFFLINE。
      const online = new LocalWhisperAdapter({
        pythonPath: process.execPath,
        modelDir,
        allowDownload: true,
        env: { ...process.env },
      });
      const crashOnline = await catchMdesk(online.transcribe({ audioPath: audio }));
      expect(crashOnline.code).toBe('MD_ASR_LOCAL_CRASH');
      expect(crashOnline.details).toMatchObject({ stderr_present: true });

      // 默认离线：写入 HF_HUB_OFFLINE=1；同样以非 0 退出。
      const offline = new LocalWhisperAdapter({
        pythonPath: process.execPath,
        modelDir,
        env: { ...process.env },
      });
      const crashOffline = await catchMdesk(offline.transcribe({ audioPath: audio }));
      expect(crashOffline.code).toBe('MD_ASR_LOCAL_CRASH');
      expect(crashOffline.details).toMatchObject({ exit_code: expect.any(Number) });
    } finally {
      await rm(modelDir, { recursive: true, force: true });
    }
  });

  it('取消后 sidecar 忽略 cancel 行 → 超时 SIGKILL 收尾并映射 MD_ASR_LOCAL_TIMEOUT', async () => {
    const env = await makeEnv();
    try {
      const adapter = new LocalWhisperAdapter({
        appDir: env.appDir,
        pythonPath: env.pythonPath,
        timeoutMs: 100,
        spawnImpl: mockSpawn({ kind: 'hang' }),
      });
      const started = Date.now();
      expect((await catchMdesk(adapter.transcribe({ audioPath: env.audio }))).code).toBe('MD_ASR_LOCAL_TIMEOUT');
      // 忽略 cancel 后需等待 2s 宽限再 SIGKILL，证明不会无限挂起。
      expect(Date.now() - started).toBeGreaterThanOrEqual(1900);
    } finally {
      await rm(env.appDir, { recursive: true, force: true });
    }
  });
});

describe('云失败→本地切换信号', () => {
  it('超时/限流/请求失败/provider 不可用 → true；认证/400 → false', () => {
    for (const code of ['MD_ASR_TIMEOUT', 'MD_ASR_RATE_LIMITED', 'MD_ASR_REQUEST_FAILED', 'MD_ASR_PROVIDER_UNAVAILABLE', 'MD_ASR_FALLBACK_LOCAL']) {
      expect(shouldFallbackToLocal(code)).toBe(true);
    }
    for (const code of ['MD_ASR_AUTH_FAILED', 'MD_ASR_CONSENT_REQUIRED', 'MD_ASR_INPUT']) {
      expect(shouldFallbackToLocal(code)).toBe(false);
    }
  });
});
