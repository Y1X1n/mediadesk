import { describe, expect, it } from 'vitest';
import { join, resolve } from 'node:path';
import {
  APP_DIR_NAME,
  defaultWorkspaceRoot,
  expandHomePath,
  resolveAppStateDir,
  resolvePiAgentDir,
  resolveWorkspaceRoot,
} from '../src/paths.js';

const HOME = process.platform === 'win32' ? 'C:\\Users\\tester' : '/home/tester';

describe('根解析优先级', () => {
  it('--root 优先于 MEDIADESK_ROOT 与默认值', () => {
    const resolved = resolveWorkspaceRoot({
      root: './sandbox',
      env: { MEDIADESK_ROOT: './from-env' },
      homeDir: HOME,
    });
    expect(resolved).toEqual({ root: resolve('./sandbox'), source: 'flag' });
  });

  it('无 --root 时使用 MEDIADESK_ROOT', () => {
    const resolved = resolveWorkspaceRoot({
      root: undefined,
      env: { MEDIADESK_ROOT: './from-env' },
      homeDir: HOME,
    });
    expect(resolved).toEqual({ root: resolve('./from-env'), source: 'env' });
  });

  it('都未提供时使用 ~/.mediadesk/workspace', () => {
    const resolved = resolveWorkspaceRoot({ env: {}, homeDir: HOME });
    expect(resolved.source).toBe('default');
    expect(resolved.root).toBe(join(HOME, APP_DIR_NAME, 'workspace'));
    expect(resolved.root).toBe(defaultWorkspaceRoot(HOME));
  });

  it('支持 ~ 展开', () => {
    expect(expandHomePath('~/ws', HOME)).toBe(join(HOME, 'ws'));
    const resolved = resolveWorkspaceRoot({ root: '~/ws', env: {}, homeDir: HOME });
    expect(resolved.root).toBe(join(HOME, 'ws'));
  });
});

describe('应用状态目录', () => {
  it('固定 ~/.mediadesk', () => {
    expect(resolveAppStateDir({ homeDir: HOME })).toBe(join(HOME, '.mediadesk'));
  });

  it('pi agent 目录默认 ~/.mediadesk/pi-agent，可被 PI_CODING_AGENT_DIR 覆盖', () => {
    expect(resolvePiAgentDir({ env: {}, homeDir: HOME })).toBe(
      join(HOME, '.mediadesk', 'pi-agent'),
    );
    expect(
      resolvePiAgentDir({ env: { PI_CODING_AGENT_DIR: '~/custom-agent' }, homeDir: HOME }),
    ).toBe(join(HOME, 'custom-agent'));
  });
});