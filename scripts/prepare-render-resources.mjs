#!/usr/bin/env node
/* global process, console */
/**
 * 构建期复制当前平台 FFmpeg/ffprobe 到 resources/bin/{platform}-{arch}/。
 * 二进制不入库；这里只做本地/打包准备，并生成可审计 manifest。
 */
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const requireFromRender = createRequire(pathToFileURL(join(root, 'packages', 'render', 'package.json')));
const ffmpegSource = requireFromRender('ffmpeg-static');
const ffprobeSource = requireFromRender('ffprobe-static').path;
if (typeof ffmpegSource !== 'string' || typeof ffprobeSource !== 'string') {
  throw new Error('ffmpeg-static/ffprobe-static 未解析到当前平台二进制，请先安装依赖');
}

const platform = `${process.platform}-${process.arch}`;
const destination = join(root, 'resources', 'bin', platform);
mkdirSync(destination, { recursive: true });

function versionOf(binaryPath, kind) {
  const result = spawnSync(binaryPath, ['-version'], { encoding: 'utf8' });
  if (result.status !== 0) {
    throw new Error(`${kind} -version 执行失败（exit ${String(result.status)}）`);
  }
  const firstLine = (result.stdout ?? '').split(/\r?\n/)[0] ?? '';
  const match = new RegExp(`^${kind} version\\s+(\\S+)`).exec(firstLine);
  if (match?.[1] === undefined) {
    throw new Error(`${kind} 版本输出无法解析`);
  }
  return { version: match[1], versionLine: firstLine.trim() };
}

function hash(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

function copy(kind, source) {
  if (!existsSync(source)) {
    throw new Error(`${kind} 源二进制不存在`);
  }
  const target = join(destination, process.platform === 'win32' ? `${kind}.exe` : kind);
  copyFileSync(source, target);
  const licenseSource = `${source}.LICENSE`;
  if (existsSync(licenseSource)) {
    copyFileSync(licenseSource, `${target}.LICENSE`);
  }
  const info = versionOf(target, kind);
  return {
    file: process.platform === 'win32' ? `${kind}.exe` : kind,
    version: info.version,
    version_line: info.versionLine,
    bytes: statSync(target).size,
    sha256: hash(target),
    license: kind === 'ffmpeg' ? 'GPL-3.0-or-later' : 'MIT (ffprobe-static metadata; embedded FFmpeg build review required)',
    package: kind === 'ffmpeg' ? 'ffmpeg-static@5.3.0' : 'ffprobe-static@3.1.0',
  };
}

const manifest = {
  schema_version: 1,
  generated_at: new Date().toISOString(),
  platform: process.platform,
  arch: process.arch,
  platform_key: platform,
  ffmpeg: copy('ffmpeg', ffmpegSource),
  ffprobe: copy('ffprobe', ffprobeSource),
};
writeFileSync(
  join(destination, 'render-resources.json'),
  `${JSON.stringify(manifest, null, 2)}\n`,
  'utf8',
);
console.log(`render resources prepared: ${platform}`);
console.log(JSON.stringify(manifest));
