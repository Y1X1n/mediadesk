import { useCallback, useEffect, useMemo, useState } from 'react';

export type ShellRoute = 'board' | 'radar' | 'deconstruct' | 'rewrite' | 'discuss' | 'publish' | 'wechat';

export interface ShellNavItem {
  route: ShellRoute;
  label: string;
  /** 兼容旧 E2E/外部跳转的 data-testid。 */
  testId?: string;
}

export interface ShellNavGroup {
  label: string;
  items: ShellNavItem[];
}

/** 四组导航（自有信息架构，参考站点仅提供分组思路）。 */
export const SHELL_NAV: ShellNavGroup[] = [
  {
    label: '数据中心',
    items: [
      { route: 'board', label: '数据总览', testId: 'nav-board' },
    ],
  },
  {
    label: '拆解中心',
    items: [
      { route: 'radar', label: '超爆选题', testId: 'nav-radar' },
      { route: 'deconstruct', label: '超棒视频拆解', testId: 'nav-deconstruct' },
    ],
  },
  {
    label: '文案中心',
    items: [
      { route: 'discuss', label: '编导讨论', testId: 'nav-discuss' },
      { route: 'rewrite', label: '短视频文案', testId: 'nav-rewrite' },
    ],
  },
  {
    label: '发布中心',
    items: [
      { route: 'publish', label: '视频矩阵发布', testId: 'nav-publish' },
      { route: 'wechat', label: '公众号发布', testId: 'nav-wechat' },
    ],
  },
];

export const ROUTE_LABELS: Record<ShellRoute, string> = {
  board: '数据总览',
  radar: '超爆选题',
  deconstruct: '超棒视频拆解',
  rewrite: '短视频文案',
  discuss: '编导讨论',
  publish: '视频矩阵发布',
  wechat: '公众号发布',
};

const ROUTES: ShellRoute[] = ['board', 'radar', 'deconstruct', 'rewrite', 'discuss', 'publish', 'wechat'];

/** 解析 `#/route`；非法/未知返回 null（调用方回落看板）。 */
export function parseShellHash(hash: string): ShellRoute | null {
  const match = /^#\/([a-z]+)$/.exec(hash);
  if (match === null) {
    return null;
  }
  const value = match[1] as ShellRoute;
  return ROUTES.includes(value) ? value : null;
}

export function routeToHash(route: ShellRoute): string {
  return `#/${route}`;
}

export interface UseShellRouteResult {
  route: ShellRoute;
  navigate(route: ShellRoute): void;
}

/**
 * 哈希路由 `#/board|radar|deconstruct|rewrite|publish`；非法哈希回落到看板。
 * 兼容旧 `view` 状态：返回值即原 view 的超集。
 */
export function useShellRoute(initial: ShellRoute = 'board'): UseShellRouteResult {
  const [route, setRoute] = useState<ShellRoute>(() => {
    if (typeof window === 'undefined') {
      return initial;
    }
    return parseShellHash(window.location.hash) ?? initial;
  });

  useEffect(() => {
    if (typeof window === 'undefined') {
      return undefined;
    }
    const onHashChange = (): void => {
      setRoute(parseShellHash(window.location.hash) ?? 'board');
    };
    window.addEventListener('hashchange', onHashChange);
    if (parseShellHash(window.location.hash) === null && window.location.hash === '') {
      window.location.replace(routeToHash(initial));
    }
    return () => window.removeEventListener('hashchange', onHashChange);
  }, [initial]);

  const navigate = useCallback((next: ShellRoute) => {
    setRoute(next);
    if (typeof window !== 'undefined' && window.location.hash !== routeToHash(next)) {
      window.location.hash = routeToHash(next);
    }
  }, []);

  return useMemo(() => ({ route, navigate }), [route, navigate]);
}

export function routeTitle(route: ShellRoute): string {
  return ROUTE_LABELS[route];
}

export function routeGroup(route: ShellRoute): string {
  return SHELL_NAV.find((group) => group.items.some((item) => item.route === route))?.label ?? '数据中心';
}

/** 页面眉标（自有文案）。 */
export function routeEyebrow(route: ShellRoute): string {
  switch (route) {
    case 'board':
      return '制片看板';
    case 'radar':
      return '选题雷达';
    case 'deconstruct':
      return '拆解复盘';
    case 'rewrite':
      return '改写与定稿';
    case 'discuss':
      return '提案与核查';
    case 'publish':
      return '发布与导出';
    case 'wechat':
      return '公众号发布';
    default:
      return '工作台';
  }
}

export function routeDescription(route: ShellRoute): string {
  switch (route) {
    case 'board':
      return '按六步状态查看制片单，选择账号与卡片进入详情。';
    case 'radar':
      return '从已登记来源筛选超爆选题，导出 CSV 或加入选题。';
    case 'deconstruct':
      return '对授权素材生成拆解报告、三版脚本与评分，再人工选择。';
    case 'rewrite':
      return '六点改写、过检、评分与标题；定稿后写入制片单。';
    case 'discuss':
      return '选择角度与素材，提案→核查→复审；候选题可展开依据，允许零产出。';
    case 'publish':
      return '发布框架规划中：默认只展示导出包与人工发布，不提供平台直发。';
    case 'wechat':
      return '预览公众号草稿与 2.35:1 封面，推送草稿或提交发布，并回读校验图片/封面/草稿状态。';
    default:
      return '';
  }
}
