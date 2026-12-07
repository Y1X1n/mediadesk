import { describe, expect, it } from 'vitest';
import {
  ROUTE_LABELS,
  SHELL_NAV,
  parseShellHash,
  routeDescription,
  routeEyebrow,
  routeGroup,
  routeTitle,
  routeToHash,
} from '../src/renderer/src/shell/index.js';

describe('工作台外壳路由与导航表', () => {
  it('四组导航覆盖 6 个页面且保留旧 testId', () => {
    expect(SHELL_NAV.map((group) => group.label)).toEqual(['数据中心', '拆解中心', '文案中心', '发布中心']);
    const items = SHELL_NAV.flatMap((group) => group.items);
    expect(items.map((item) => item.route)).toEqual([
      'board',
      'radar',
      'deconstruct',
      'discuss',
      'rewrite',
      'publish',
      'wechat',
    ]);
    for (const legacy of ['nav-board', 'nav-radar', 'nav-deconstruct', 'nav-rewrite', 'nav-wechat']) {
      expect(items.some((item) => item.testId === legacy)).toBe(true);
    }
  });

  it('哈希解析：合法/非法/未知', () => {
    for (const route of ['board', 'radar', 'deconstruct', 'discuss', 'rewrite', 'publish', 'wechat'] as const) {
      expect(parseShellHash(routeToHash(route))).toBe(route);
      expect(routeToHash(route)).toBe(`#/${route}`);
    }
    for (const hash of ['', '#', '#/', '#/unknown', '#board', '#/board/extra', '#/BOARD']) {
      expect(parseShellHash(hash)).toBeNull();
    }
  });

  it('标题/分组/眉标/描述完整', () => {
    expect(routeTitle('board')).toBe('数据总览');
    expect(routeGroup('radar')).toBe('拆解中心');
    expect(routeGroup('publish')).toBe('发布中心');
    expect(routeGroup('rewrite')).toBe('文案中心');
    for (const route of Object.keys(ROUTE_LABELS) as Array<keyof typeof ROUTE_LABELS>) {
      expect(routeEyebrow(route).length).toBeGreaterThan(0);
      expect(routeDescription(route).length).toBeGreaterThan(0);
    }
  });
});
