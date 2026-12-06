import { describe, expect, it } from 'vitest';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MdeskError, parseProviders } from '@mediadesk/core';
import {
  IMAGE_CHANNEL_DISABLED,
  buildCoverPlan,
  createCover,
  generateCoverImage,
  hasCjkFont,
  renderCover,
  resolveImageChannel,
  type FetchLike,
} from '../src/index.js';

function providers(withRoute: boolean): ReturnType<typeof parseProviders> {
  const value: Record<string, unknown> = {
    schema_version: 2,
    auth_channels: {
      compat_api: {
        type: 'api_key',
        base_url: 'https://images.example.com/v1',
        api_key_env: 'OPENAI_COMPAT_API_KEY',
      },
      openai_main: { type: 'oauth_local', provider: 'openai' },
    },
    task_routing: { deconstruct_and_writer: { primary: 'openai_main:gpt-5.2' } },
    budget_guard: { daily_api_limit_cny: 10, max_images_per_sheet: 2 },
  };
  if (withRoute) {
    (value['task_routing'] as Record<string, unknown>)['image_generation'] = {
      primary: 'compat_api:gpt-image-1',
    };
  }
  return parseProviders(value);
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

function imageFetch(payload: unknown, status = 200): FetchLike {
  return () =>
    Promise.resolve(
      new Response(JSON.stringify(payload), { status, headers: { 'content-type': 'application/json' } }),
    );
}

const ENV = { OPENAI_COMPAT_API_KEY: 'sk-image-test' } as NodeJS.ProcessEnv;

describe('图像通道解析与生成', () => {
  it('无 image_generation 路由/关闭/无 key → 不可用（禁用）', () => {
    expect(resolveImageChannel(providers(false), { env: ENV })).toEqual({
      available: false,
      reason: 'missing_route',
    });
    expect(resolveImageChannel(providers(true), { env: ENV, enabled: false })).toEqual({
      available: false,
      reason: 'disabled',
    });
    expect(resolveImageChannel(providers(true), { env: {} as NodeJS.ProcessEnv })).toEqual({
      available: false,
      reason: 'missing_key',
    });
  });

  it('有路由+key → 可用且只保留变量名；路由指向非 api_key 通道视为无路由', () => {
    const resolved = resolveImageChannel(providers(true), { env: ENV });
    expect(resolved.available).toBe(true);
    expect(resolved.config).toMatchObject({ baseUrl: 'https://images.example.com/v1', apiKeyEnv: 'OPENAI_COMPAT_API_KEY' });
    expect(JSON.stringify(resolved)).not.toContain('sk-image-test');

    const oauthRoute = providers(false);
    oauthRoute.task_routing.image_generation = { primary: 'openai_main:gpt-image-1' };
    expect(resolveImageChannel(oauthRoute, { env: ENV }).reason).toBe('missing_route');
  });

  it('通道关闭时生成抛 MD_IMAGE_CHANNEL_DISABLED；成功解析 b64_json', async () => {
    const disabled = await catchMdesk(
      generateCoverImage({
        channel: { available: false, reason: 'disabled' },
        prompt: 'x',
        width: 1792,
        height: 1024,
        env: ENV,
      }),
    );
    expect(disabled.code).toBe(IMAGE_CHANNEL_DISABLED);
    expect(disabled.exitCode).toBe(1);

    const generated = await generateCoverImage({
      channel: resolveImageChannel(providers(true), { env: ENV }),
      prompt: 'cover',
      width: 1792,
      height: 1024,
      env: ENV,
      fetchImpl: imageFetch({ data: [{ b64_json: 'AAAA' }] }),
    });
    expect(generated.dataUrl).toBe('data:image/png;base64,AAAA');
    expect(generated.model).toBe('gpt-image-1');
  });

  it('非 2xx/缺图片数据 → MD_IMAGE_GENERATION_FAILED，不含 key', async () => {
    for (const fetchImpl of [
      imageFetch({ error: 'bad' }, 500),
      imageFetch({ data: [] }),
    ]) {
      const error = await catchMdesk(
        generateCoverImage({
          channel: resolveImageChannel(providers(true), { env: ENV }),
          prompt: 'cover',
          width: 1792,
          height: 1024,
          env: ENV,
          fetchImpl,
        }),
      );
      expect(error.code).toBe('MD_IMAGE_GENERATION_FAILED');
      expect(JSON.stringify(error)).not.toContain('sk-image-test');
    }
  });
});

describe('封面服务降级链', () => {
  it('无通道 → coverSource=template 并给出回退原因', async () => {
    const result = await createCover(providers(false), { preset: 'wechat_head', title: '回退封面' }, { env: ENV });
    expect(result.source).toBe('template');
    expect(result.coverSource).toBe('template');
    expect(result.fallbackReason).toBe('missing_route');
    expect(result.plan.width).toBe(2350);
    expect(result.image).toBeUndefined();

    const noKey = await createCover(providers(true), { preset: 'video_vertical', title: '缺 key' }, { env: {} as NodeJS.ProcessEnv });
    expect(noKey.coverSource).toBe('template');
    expect(noKey.fallbackReason).toBe('missing_key');
  });

  it('通道可用 → coverSource=generated；生成失败自动回退 template', async () => {
    const generated = await createCover(
      providers(true),
      { preset: 'wechat_head', title: '有通道', imagePrompt: 'abstract cover' },
      { env: ENV, fetchImpl: imageFetch({ data: [{ b64_json: 'BBBB' }] }) },
    );
    expect(generated.coverSource).toBe('generated');
    expect(generated.image?.dataUrl).toContain('base64,BBBB');

    const failed = await createCover(
      providers(true),
      { preset: 'wechat_head', title: '通道失败' },
      { env: ENV, fetchImpl: imageFetch({ error: 'down' }, 503) },
    );
    expect(failed.coverSource).toBe('template');
    expect(failed.fallbackReason).toBe('generation_failed');
    expect(failed.plan.svg).toContain('通道失败');
  });

  it('allowGenerated=false 时不请求通道，直接模板', async () => {
    let called = 0;
    const counting: FetchLike = () => {
      called += 1;
      return imageFetch({ data: [{ b64_json: 'CCCC' }] })('', undefined);
    };
    const result = await createCover(
      providers(true),
      { preset: 'video_horizontal', title: '仅模板' },
      { env: ENV, fetchImpl: counting, allowGenerated: false },
    );
    expect(result.coverSource).toBe('template');
    expect(result.fallbackReason).toBe('disabled');
    expect(called).toBe(0);
  });
});

describe('封面产物落盘', () => {
  it('SVG 实际写入且尺寸正确；注入 rasterizer 生成 PNG 字节', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'mdesk-cover-'));
    try {
      const plan = buildCoverPlan({ preset: 'video_vertical', title: '落盘测试', subtitle: '副标题' });
      const svgPath = join(dir, 'cover.svg');
      const pngPath = join(dir, 'cover.png');
      const artifact = await renderCover(plan, { svgPath, pngPath }, {
        rasterizer: async ({ pngPath: target }) => {
          const { writeFile } = await import('node:fs/promises');
          await writeFile(target, 'PNGDATA');
          return 7;
        },
      });
      expect(artifact.bytes).toBe(7);
      const svg = await readFile(svgPath, 'utf8');
      expect(svg).toContain('width="1080"');
      expect(svg).toContain('height="1440"');
      expect((await stat(pngPath)).size).toBe(7);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('默认 ffmpeg 渲染器输出真实 2.35:1 与 3:4 PNG', async () => {
    // CI Linux 常无中文字体；无字体时渲染器必须显式报错（由 rasterize 用例覆盖），此处跳过像素断言。
    if (!(await hasCjkFont())) {
      return;
    }
    const dir = await mkdtemp(join(tmpdir(), 'mdesk-cover-png-'));
    try {
      for (const [preset, width, height] of [
        ['wechat_head', 2350, 1000],
        ['video_vertical', 1080, 1440],
      ] as const) {
        const plan = buildCoverPlan({ preset, title: '封面渲染', subtitle: 'PNG 尺寸校验' });
        const svgPath = join(dir, `${preset}.svg`);
        const pngPath = join(dir, `${preset}.png`);
        const artifact = await renderCover(plan, { svgPath, pngPath });
        expect(artifact.bytes).toBeGreaterThan(0);
        const header = await readFile(pngPath);
        // PNG 签名 + IHDR 宽高（大端）。
        expect(header.subarray(1, 4).toString('latin1')).toBe('PNG');
        expect(header.readUInt32BE(16)).toBe(width);
        expect(header.readUInt32BE(20)).toBe(height);
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
