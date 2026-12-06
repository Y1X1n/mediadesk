import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { MdeskError } from '../src/errors.js';
import { parseCapabilitiesFile } from '../src/schema/capabilities.js';
import { loadCapabilities, resolveCapabilities } from '../src/capabilities.js';

function catchMdesk(fn: () => unknown): MdeskError {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(MdeskError);
    return error as MdeskError;
  }
  throw new Error('预期抛出 MdeskError');
}

describe('capabilities 文件 schema', () => {
  it('示例文件通过；缺省 features 默认全 false', () => {
    const example = JSON.parse(
      readFileSync(new URL('../../../config/capabilities.example.json', import.meta.url), 'utf8'),
    ) as unknown;
    const parsed = parseCapabilitiesFile(example);
    expect(parsed.features).toEqual({ video_render: false, jianying_export: false });

    expect(parseCapabilitiesFile({ schema_version: 1 }).features).toEqual({
      video_render: false,
      jianying_export: false,
    });
    expect(parseCapabilitiesFile({}).features).toEqual({ video_render: false, jianying_export: false });
  });

  it('显式开启单项；未知字段/非法类型/错误版本 → MD_SCHEMA_INVALID', () => {
    expect(
      parseCapabilitiesFile({ schema_version: 1, features: { video_render: true } }).features,
    ).toEqual({ video_render: true, jianying_export: false });

    expect(catchMdesk(() => parseCapabilitiesFile({ schema_version: 1, extra: 1 })).code).toBe(
      'MD_SCHEMA_INVALID',
    );
    expect(
      catchMdesk(() =>
        parseCapabilitiesFile({ schema_version: 1, features: { video_render: 'yes' } }),
      ).code,
    ).toBe('MD_SCHEMA_INVALID');
    expect(catchMdesk(() => parseCapabilitiesFile({ schema_version: 2 })).code).toBe('MD_SCHEMA_INVALID');
  });

  it('resolveCapabilities 仍以环境变量为唯一强制开启；非法文件经 loadCapabilities 降级默认关闭', async () => {
    const { mkdtemp, mkdir, rm, writeFile } = await import('node:fs/promises');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const root = await mkdtemp(join(tmpdir(), 'mdesk-cap-schema-'));
    try {
      await mkdir(join(root, 'config'), { recursive: true });
      await writeFile(join(root, 'config', 'capabilities.json'), '{"schema_version":1,"extra":true}', 'utf8');
      expect(await loadCapabilities(root, {} as NodeJS.ProcessEnv)).toEqual({
        video_render: false,
        jianying_export: false,
      });
      expect(resolveCapabilities(undefined, { MEDIADESK_VIDEO_ENABLED: '1' } as NodeJS.ProcessEnv)).toEqual({
        video_render: true,
        jianying_export: true,
      });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
