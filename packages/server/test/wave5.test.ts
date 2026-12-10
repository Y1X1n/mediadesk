import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { createEngine, type Credential, type MediaDeskEngine } from '../src/index.js';

const execFileAsync = promisify(execFile);
const FFMPEG = fileURLToPath(
  new URL('../../../resources/bin/win32-x64/ffmpeg.exe', import.meta.url),
);
const FFPROBE = fileURLToPath(
  new URL('../../../resources/bin/win32-x64/ffprobe.exe', import.meta.url),
);

let root: string;
let engine: MediaDeskEngine;
const port = 22000 + Math.floor(Math.random() * 10000);
let token = '';

interface RpcReply {
  jsonrpc: string;
  id: unknown;
  result?: Record<string, unknown>;
  error?: { code: number; message: string };
}

async function rpc(
  method: string,
  params: Record<string, unknown> = {},
  auth = token,
): Promise<Response> {
  return fetch(`http://127.0.0.1:${port}/mcp`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(auth.length === 0 ? {} : { Authorization: `Bearer ${auth}` }),
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
}

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'mediadesk-w5-'));
  let secrets: Record<string, Credential> = {};
  engine = createEngine({
    workspaceRoot: root,
    credentialPersistence: {
      load: async () => secrets,
      save: async (data) => {
        secrets = data;
      },
    },
  });
  await engine.init();
});

afterAll(async () => {
  await engine.saveMcpConfig({ enabled: false, port }).catch(() => undefined);
  engine.close();
  await rm(root, { recursive: true, force: true });
});

test('MCP 无 Token / 错误 Token 均 401，initialize / tools/list / tools/call 真实可用', async () => {
  const saved = await engine.saveMcpConfig({ enabled: true, port });
  expect(saved.running).toBe(true);
  token = (await engine.models.getProviderKey('mcp-token')) ?? '';
  expect(token.length).toBeGreaterThan(20);
  expect((await rpc('initialize', { protocolVersion: '2024-11-05' }, '')).status).toBe(401);
  expect((await rpc('initialize', {}, 'wrong-token')).status).toBe(401);

  const init = await rpc('initialize', {
    protocolVersion: '2024-11-05',
    clientInfo: { name: 'test', version: '1.0' },
  });
  expect(init.status).toBe(200);
  const initBody = (await init.json()) as RpcReply;
  expect(initBody.result?.['serverInfo']).toEqual({ name: 'mediadesk-mcp', version: '5.0.0' });
  expect(initBody.result?.['capabilities']).toEqual({ tools: {} });

  const list = await rpc('tools/list');
  const listBody = (await list.json()) as RpcReply;
  const tools = listBody.result?.['tools'] as Array<{ name: string }>;
  expect(tools.map((tool) => tool.name)).toEqual([
    'list_references',
    'resolve_link',
    'list_topics',
    'get_breakdown',
    'list_projects',
    'read_script',
    'save_draft_version',
    'create_card_deck',
  ]);
  expect(tools).toHaveLength(8);

  const call = await rpc('tools/call', { name: 'list_projects', arguments: {} });
  const callBody = (await call.json()) as RpcReply;
  expect(callBody.result?.['isError']).toBe(false);
  const content = callBody.result?.['content'] as Array<{ type: string; text: string }>;
  expect(content[0]?.type).toBe('text');
  expect(JSON.parse(content[0]?.text ?? 'null')).toEqual([]);

  const unknown = await rpc('tools/call', { name: 'nope', arguments: {} });
  const unknownBody = (await unknown.json()) as RpcReply;
  expect(unknownBody.error?.code).toBe(-32602);
});

test('MCP 工具写入真实贴图草稿；重置 Token 旧值立即失效', async () => {
  const created = await rpc('tools/call', {
    name: 'create_card_deck',
    arguments: {
      title: 'MCP 贴图',
      sourceText: '第一段内容。\n\n第二段内容。',
      themeId: 'warm_spark',
    },
  });
  const body = (await created.json()) as RpcReply;
  expect(body.result?.['isError']).toBe(false);
  const content = body.result?.['content'] as Array<{ text: string }>;
  const payload = JSON.parse(content[0]?.text ?? '{}') as { deckId: string; slideCount: number };
  expect(payload.slideCount).toBe(3);
  expect(engine.cards.getDeck(payload.deckId).title).toBe('MCP 贴图');

  const oldToken = token;
  const rotated = await engine.rotateMcpToken();
  expect(rotated.maskedKey.length).toBeGreaterThan(0);
  token = (await engine.models.getProviderKey('mcp-token')) ?? '';
  expect(token).not.toBe(oldToken);
  expect((await rpc('tools/list', {}, oldToken)).status).toBe(401);
  expect((await rpc('tools/list')).status).toBe(200);
});

test('视频发布预检自动生成 1080×1920 / 1280×720 首帧双封面', async () => {
  expect(existsSync(FFMPEG)).toBe(true);
  expect(existsSync(FFPROBE)).toBe(true);
  engine.setDetectedTools({
    ffmpegPath: FFMPEG,
    ffprobePath: FFPROBE,
    ytdlpPath: null,
    jianyingDraftRoot: null,
  });
  const project = await engine.projects.create({ title: '发布视频测试' });
  const videoPath = join(root, 'sample.mp4');
  await execFileAsync(FFMPEG, [
    '-y',
    '-f',
    'lavfi',
    '-i',
    'color=c=red:s=320x240:d=1',
    '-pix_fmt',
    'yuv420p',
    videoPath,
  ]);
  const prepared = await engine.preparePublishVideo(project.id, videoPath);
  expect(prepared.asset.kind).toBe('video');
  expect(prepared.asset.durationMs).toBeGreaterThan(500);
  expect(prepared.covers.vertical.width).toBe(1080);
  expect(prepared.covers.vertical.height).toBe(1920);
  expect(prepared.covers.horizontal.width).toBe(1280);
  expect(prepared.covers.horizontal.height).toBe(720);
  expect(prepared.covers.vertical.meta['from']).toBe('first_frame');
  expect(prepared.covers.vertical.meta['isCover']).toBe(true);
  const bytes = await readFile(engine.media.assetAbsolutePath(prepared.covers.vertical));
  expect(bytes.subarray(0, 3).toString('hex')).toBe('ffd8ff');
});
