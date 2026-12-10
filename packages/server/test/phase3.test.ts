import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { createEngine, type MediaDeskEngine } from '../src/index.js';
import { buildAsrHeaders, estimateCuesFromText, AsrService } from '../src/media/asr.js';
import {
  formatSrt,
  mergeCues,
  parseSrt,
  splitCue,
  validateCues,
  type SubtitleCue,
} from '../src/media/subtitle.js';
import { validateEditPlan } from '../src/media/edit-director.js';
import type { EditPlan } from '../src/media/edit-director.js';

let root: string;
let engine: MediaDeskEngine;

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'mediadesk-p3-'));
  engine = createEngine({
    workspaceRoot: root,
    credentialPersistence: { load: async () => null, save: async () => undefined },
  });
  await engine.init();
});

afterAll(async () => {
  engine.close();
  await rm(root, { recursive: true, force: true });
});

async function createProjectWithAssets(): Promise<{
  projectId: string;
  videoId: string;
  audioId: string;
}> {
  const project = await engine.projects.create({ title: '媒体测试项目' });
  const videoPath = join(root, 'dummy.mp4');
  const audioPath = join(root, 'dummy.wav');
  await writeFile(videoPath, Buffer.from('fake-mp4-bytes'));
  await writeFile(audioPath, Buffer.from('fake-wav-bytes'));
  const imported = await engine.media.importMedia(project.id, [videoPath, audioPath]);
  const video = imported.assets.find((asset) => asset.kind === 'video');
  const audio = imported.assets.find((asset) => asset.kind === 'audio');
  if (video === undefined || audio === undefined) {
    throw new Error('素材导入失败');
  }
  return { projectId: project.id, videoId: video.id, audioId: audio.id };
}

describe('ASR 请求头与空响应修复', () => {
  test('请求头只有 Authorization，不重复设置 Content-Type', () => {
    const headers = buildAsrHeaders('sk-test');
    expect(headers).toEqual({ Authorization: 'Bearer sk-test' });
    const keys = Object.keys(headers).map((key) => key.toLowerCase());
    expect(keys.filter((key) => key === 'content-type')).toHaveLength(0);
  });

  test('Whisper 原生分段解析并落库；无时间戳文本按权重估算', async () => {
    const { projectId, audioId } = await createProjectWithAssets();
    void projectId;
    let capturedHeaders: Record<string, string> = {};
    let capturedBody: BodyInit | null | undefined;
    const fetchImpl = async (
      _url: string | URL | Request,
      init?: RequestInit,
    ): Promise<Response> => {
      capturedHeaders = { ...(init?.headers as Record<string, string>) };
      capturedBody = init?.body;
      return new Response(
        JSON.stringify({
          text: '你好世界',
          duration: 4,
          segments: [
            { start: 0, end: 1.5, text: '你好' },
            { start: 1.5, end: 4, text: '世界' },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    };
    const asr = new AsrService({
      media: engine.media,
      getSettings: () => ({
        mode: 'whisper',
        baseUrl: 'https://api.example.com',
        model: 'whisper-1',
      }),
      getToolPaths: () => ({ ffmpegPath: null, ffprobePath: null }),
      getApiKey: async () => 'sk-test',
      fetchImpl,
    });
    const result = await asr.transcribeAsset(audioId);
    expect(result.cues).toHaveLength(2);
    expect(result.cues[1]?.startMs).toBe(1500);
    expect(result.cues[1]?.endMs).toBe(4000);
    expect(Object.keys(capturedHeaders).map((key) => key.toLowerCase())).not.toContain(
      'content-type',
    );
    expect(capturedBody instanceof FormData).toBe(true);
    const stored = engine.media.getAsset(audioId);
    expect(stored.asr).toHaveLength(2);
    const srtPath = engine.workspace.resolveProjectPath(
      engine.projects.get(projectId).folderRelPath,
      'media/dummy.srt',
    );
    const srt = await readFile(srtPath, 'utf8');
    expect(srt).toContain('00:00:00,000 --> 00:00:01,500');
  });

  test('空响应体返回明确错误而非 TypeError', async () => {
    const { audioId } = await createProjectWithAssets();
    const asr = new AsrService({
      media: engine.media,
      getSettings: () => ({
        mode: 'whisper',
        baseUrl: 'https://api.example.com',
        model: 'whisper-1',
      }),
      getToolPaths: () => ({ ffmpegPath: null, ffprobePath: null }),
      getApiKey: async () => 'sk-test',
      fetchImpl: async () => new Response('', { status: 200 }),
    });
    await expect(asr.transcribeAsset(audioId)).rejects.toThrow('空响应体');
  });

  test('无时间戳文本估算覆盖完整时长', () => {
    const cues = estimateCuesFromText('第一句。第二句。第三句！', 6000);
    expect(cues.length).toBe(3);
    expect(cues[0]?.startMs).toBe(0);
    expect(cues[cues.length - 1]?.endMs).toBeLessThanOrEqual(6000);
    expect(cues.every((cue) => cue.endMs > cue.startMs)).toBe(true);
  });
});

describe('字幕 SRT 往返与时间轴修复', () => {
  const sample = `1
00:00:01,000 --> 00:00:02,500
第一句

2
00:00:02,500 --> 00:00:04,000
第二句
`;

  test('解析与格式化往返保持字幕内容', () => {
    const cues = parseSrt(sample);
    expect(cues).toHaveLength(2);
    const formatted = formatSrt(cues);
    expect(formatted).toContain('第一句');
    expect(formatted).toContain('00:00:02,500 --> 00:00:04,000');
    expect(parseSrt(formatted)).toHaveLength(2);
  });

  test('倒置时间轴被修正为 end > start，负值被钳制', () => {
    const broken = `1
00:00:05,000 --> 00:00:02,000
倒置

2
-00:00:01,000 --> 00:00:00,500
负值
`;
    const cues = parseSrt(broken);
    expect(cues.length).toBeGreaterThanOrEqual(1);
    for (const cue of cues) {
      expect(cue.startMs).toBeGreaterThanOrEqual(0);
      expect(cue.endMs).toBeGreaterThan(cue.startMs);
    }
  });

  test('合并与拆分片段保持覆盖区间', () => {
    const cues: SubtitleCue[] = [
      { startMs: 0, endMs: 1000, text: '第一句' },
      { startMs: 1000, endMs: 2000, text: '第二句' },
    ];
    const merged = mergeCues(cues, 0);
    expect(merged).toHaveLength(1);
    expect(merged[0]?.endMs).toBe(2000);
    const split = splitCue(merged, 0);
    expect(split).toHaveLength(2);
    expect(validateCues(split)).toHaveLength(0);
  });
});

describe('剪辑计划防时间码幻觉', () => {
  const assets = [{ assetId: 'a1', durationMs: 5000 }];
  const base: EditPlan = {
    synopsis: '测试',
    totalEstimatedMs: 5000,
    clips: [{ order: 1, assetId: 'a1', startMs: 0, endMs: 5000, text: '内容', reason: '保留' }],
  };

  test('合法计划通过', () => {
    expect(validateEditPlan(base, assets)).toHaveLength(0);
  });

  test('拒绝不存在的素材、越界与倒置片段', () => {
    const ghost = {
      ...base,
      clips: [{ ...base.clips[0], assetId: 'ghost' }],
    } as EditPlan;
    expect(validateEditPlan(ghost, assets).join('')).toContain('不存在');

    const overflow = {
      ...base,
      clips: [{ ...base.clips[0], endMs: 9000 }],
    } as EditPlan;
    expect(validateEditPlan(overflow, assets).join('')).toContain('超出素材时长');

    const reversed = {
      ...base,
      clips: [{ ...base.clips[0], startMs: 3000, endMs: 2000 }],
    } as EditPlan;
    expect(validateEditPlan(reversed, assets).join('')).toContain('结束时间必须大于开始时间');
  });
});

describe('剪映草稿导出', () => {
  test('生成 JSON 草稿：素材路径真实存在、微秒时间轴无负值', async () => {
    const { projectId, videoId } = await createProjectWithAssets();
    await engine.media.saveSubtitleAsset(videoId, [
      { startMs: 0, endMs: 1200, text: '第一句口播' },
      { startMs: 1200, endMs: 2400, text: '第二句口播' },
    ]);
    const result = await engine.exportJianying(projectId, false);
    expect(result.trackCounts.text).toBe(2);
    expect(result.segmentCount).toBeGreaterThanOrEqual(3);
    const contentRaw = await readFile(join(result.absoluteDir, 'draft_content.json'), 'utf8');
    const content = JSON.parse(contentRaw) as {
      materials: {
        videos: Array<{ id: string; path: string }>;
        audios: Array<{ id: string; path: string }>;
        texts: Array<{ id: string }>;
      };
      tracks: Array<{
        type: string;
        segments: Array<{
          material_id: string;
          target_timerange: { start: number; duration: number };
          source_timerange?: { start: number; duration: number };
        }>;
      }>;
      mediadesk: { sources: Record<string, string> };
    };
    const materialIds = new Set(
      [...content.materials.videos, ...content.materials.audios, ...content.materials.texts].map(
        (material) => material.id,
      ),
    );
    for (const track of content.tracks) {
      for (const segment of track.segments) {
        expect(materialIds.has(segment.material_id)).toBe(true);
        expect(segment.target_timerange.start).toBeGreaterThanOrEqual(0);
        expect(segment.target_timerange.duration).toBeGreaterThanOrEqual(0);
        if (segment.source_timerange !== undefined) {
          expect(segment.source_timerange.start).toBeGreaterThanOrEqual(0);
        }
      }
    }
    expect(content.materials.videos.length).toBeGreaterThanOrEqual(1);
    const videoMaterial = content.materials.videos[0];
    expect(videoMaterial?.path ?? '').not.toBe('videos');
    const videoPath = videoMaterial?.path ?? '';
    const exists = await readFile(videoPath)
      .then(() => true)
      .catch(() => false);
    expect(exists).toBe(true);
    const meta = JSON.parse(
      await readFile(join(result.absoluteDir, 'draft_meta_info.json'), 'utf8'),
    ) as { draft_name: string; draft_fold_path: string };
    expect(meta.draft_name).toBe(result.draftName);
    expect(meta.draft_fold_path).toBe(result.absoluteDir);
  });
});
