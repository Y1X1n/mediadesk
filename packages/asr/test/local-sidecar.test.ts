import { describe, expect, it } from 'vitest';
import { mkdtemp, rm, writeFile, mkdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { MdeskError } from '@mediadesk/core';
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
function mockSpawn(mode: MockMode | { kind: 'health'; raw: string; stderr?: string }) {
  return (_command: string, args: string[]) => {
    if (args.includes('--health')) {
      const raw = mode.kind === 'health' ? mode.raw : '{}';
      const stderr = mode.kind === 'health' ? (mode.stderr ?? '') : '';
      return spawn(
        process.execPath,
        ['-e', `process.stdout.write(${JSON.stringify(raw)});process.stderr.write(${JSON.stringify(stderr)})`],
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
