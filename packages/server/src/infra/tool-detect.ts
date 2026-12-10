import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import type { DetectedTools } from '../index.js';

const execFileAsync = promisify(execFile);
const REPO_ROOT = fileURLToPath(new URL('../../../../', import.meta.url));

function toolFileName(base: string): string {
  return process.platform === 'win32' ? `${base}.exe` : base;
}

function findBundled(base: string): string | null {
  const platformDir = `${process.platform}-${process.arch}`;
  const candidates = [
    join(REPO_ROOT, 'resources', 'bin', platformDir, toolFileName(base)),
    join(REPO_ROOT, 'resources', 'bin', toolFileName(base)),
  ];
  return candidates.find((candidate) => existsSync(candidate)) ?? null;
}

async function findOnPath(base: string): Promise<string | null> {
  const locator = process.platform === 'win32' ? 'where' : 'which';
  try {
    const { stdout } = await execFileAsync(locator, [base], {
      timeout: 8000,
      maxBuffer: 64 * 1024,
      windowsHide: true,
    });
    const first = stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find((line) => line.length > 0);
    return first !== undefined && existsSync(first) ? first : null;
  } catch {
    return null;
  }
}

function findJianyingRoot(): string | null {
  const home = homedir();
  const candidates = [
    process.env['APPDATA'] === undefined
      ? null
      : join(process.env['APPDATA'], 'JianyingPro', 'User Data', 'Projects', 'com.lveditor.draft'),
    process.env['LOCALAPPDATA'] === undefined
      ? null
      : join(
          process.env['LOCALAPPDATA'],
          'JianyingPro',
          'User Data',
          'Projects',
          'com.lveditor.draft',
        ),
    join(home, 'AppData', 'Local', 'JianyingPro', 'User Data', 'Projects', 'com.lveditor.draft'),
    join(home, 'Movies', 'JianyingPro', 'User Data', 'Projects', 'com.lveditor.draft'),
  ];
  return candidates.find((candidate) => candidate !== null && existsSync(candidate)) ?? null;
}

export async function detectLocalTools(): Promise<DetectedTools> {
  const ffmpegPath = findBundled('ffmpeg') ?? (await findOnPath('ffmpeg'));
  const ffprobePath = findBundled('ffprobe') ?? (await findOnPath('ffprobe'));
  const ytdlpPath =
    findBundled('yt-dlp') ?? (await findOnPath('yt-dlp')) ?? (await findOnPath('ytdlp'));
  return { ffmpegPath, ffprobePath, ytdlpPath, jianyingDraftRoot: findJianyingRoot() };
}
