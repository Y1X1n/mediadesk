import { describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MdeskError } from '../src/errors.js';
import {
  CAPABILITY_ENV,
  DEFAULT_CAPABILITIES,
  assertCapability,
  loadCapabilities,
  resolveCapabilities,
} from '../src/capabilities.js';

async function catchMdesk(fn: () => unknown): Promise<MdeskError> {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(MdeskError);
    return error as MdeskError;
  }
  throw new Error('预期抛出 MdeskError');
}

describe('能力开关（v3.0 默认禁用）', () => {
  it('默认全关；环境变量 MEDIADESK_VIDEO_ENABLED=1 同时开启两项', () => {
    expect(DEFAULT_CAPABILITIES).toEqual({ video_render: false, jianying_export: false });
    expect(resolveCapabilities(undefined, {} as NodeJS.ProcessEnv)).toEqual({
      video_render: false,
      jianying_export: false,
    });
    expect(resolveCapabilities(undefined, { [CAPABILITY_ENV]: '1' } as NodeJS.ProcessEnv)).toEqual({
      video_render: true,
      jianying_export: true,
    });
    // 非 1 的取值不开启。
    expect(resolveCapabilities(undefined, { [CAPABILITY_ENV]: 'true' } as NodeJS.ProcessEnv)).toEqual({
      video_render: false,
      jianying_export: false,
    });
  });

  it('配置文件可单独显式开启；环境变量关闭时不覆盖', async () => {
    const resolved = resolveCapabilities(
      { schema_version: 1, features: { video_render: true } },
      {} as NodeJS.ProcessEnv,
    );
    expect(resolved.video_render).toBe(true);
    expect(resolved.jianying_export).toBe(false);
  });

  it('assertCapability：关闭抛 MD_CAPABILITY_DISABLED（退出 2）且提示开启方式', async () => {
    const error = await catchMdesk(() => assertCapability(DEFAULT_CAPABILITIES, 'video_render'));
    expect(error.code).toBe('MD_CAPABILITY_DISABLED');
    expect(error.exitCode).toBe(2);
    expect(error.message).toContain('视频生成能力已禁用');
    expect(error.message).toContain(`${CAPABILITY_ENV}=1`);
    expect(error.details).toMatchObject({ capability: 'video_render', enabled: false });

    expect(() => assertCapability({ video_render: true, jianying_export: false }, 'video_render')).not.toThrow();
  });

  it('loadCapabilities：缺失/非法配置按默认关闭，不阻断文本链路', async () => {
    const root = await mkdtemp(join(tmpdir(), 'mdesk-cap-'));
    try {
      expect(await loadCapabilities(root, {} as NodeJS.ProcessEnv)).toEqual(DEFAULT_CAPABILITIES);

      await mkdir(join(root, 'config'), { recursive: true });
      await writeFile(join(root, 'config', 'capabilities.json'), '{broken', 'utf8');
      expect(await loadCapabilities(root, {} as NodeJS.ProcessEnv)).toEqual(DEFAULT_CAPABILITIES);

      await writeFile(
        join(root, 'config', 'capabilities.json'),
        JSON.stringify({ schema_version: 1, features: { jianying_export: true } }),
        'utf8',
      );
      expect(await loadCapabilities(root, {} as NodeJS.ProcessEnv)).toEqual({
        video_render: false,
        jianying_export: true,
      });

      // 环境变量仍可覆盖为开启。
      expect(await loadCapabilities(root, { [CAPABILITY_ENV]: '1' } as NodeJS.ProcessEnv)).toEqual({
        video_render: true,
        jianying_export: true,
      });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
