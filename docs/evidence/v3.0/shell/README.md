# 工作台外壳重构（X2 / Issue #89）证据

日期：2026-12-06；平台：Windows x64；分支 `feat/workbench-shell`；依据 ADR-0016。

## 交付

- `packages/desktop/src/renderer/src/shell/`
  - `Sidebar`：四组导航——数据中心（数据总览）、拆解中心（超爆选题、超棒视频拆解）、文案中心（短视频文案）、发布中心（视频矩阵发布）；当前项高亮 + `aria-current="page"`；折叠态仅保留图标位与 `title`。
  - `Topbar`：面包屑（工作空间 / 分组 / 当前页）+ 工作区名 + 版本 + 离线徽标 + 夹具徽标 + 刷新；不含积分/会员。
  - `PageHeader`：日期 + 眉标 + 标题 + 描述（自有文案）。
  - `Content`：统一留白与滚动边界；`fill` 模式供六列看板内部滚动。
  - `AppShell`：Sidebar + Topbar + PageHeader + Content 三区组合。
  - `routes.ts`：哈希路由 `#/board|radar|deconstruct|rewrite|publish`，非法哈希回落 `#/board`，`hashchange` 监听，保留旧 `nav-*` testId 兼容。
- `App.tsx`：移除旧顶部 `nav-tab`；看板/雷达/拆解/改写嵌入新外壳；新增发布占位页（指向 #49 发布框架，只展示导出包/人工发布）。
- 视觉：沿用纸感浅色变量（`--bg/--surface/--line/--accent`），12px 圆角、细边框、充足留白；侧栏 208px，折叠 64px；窄屏（≤1100px）自动折叠标签。
- 主进程：`loadFile(..., { hash: '/board' })` 固定首屏路由，避免会话恢复落到上次页面。

## 导航分组

| 分组 | 条目 | 路由 |
| :--- | :--- | :--- |
| 数据中心 | 数据总览 | `#/board` |
| 拆解中心 | 超爆选题 | `#/radar` |
| 拆解中心 | 超棒视频拆解 | `#/deconstruct` |
| 文案中心 | 短视频文案 | `#/rewrite` |
| 发布中心 | 视频矩阵发布 | `#/publish` |

## 测试与截图

- `packages/desktop/test/shell-routes.test.ts`（3）：导航表/旧 testId、哈希解析（合法/非法/未知）、标题/分组/眉标/描述。
- `packages/desktop/e2e/shell.spec.ts`（1）：四组导航可见、5 个页面切换、面包屑与 `aria-current` 更新、URL 哈希、侧栏折叠/展开后仍可导航、深链 `#/rewrite`、1440×900 内容区无横向滚动、六列完整可见。
- 原有 10 个 E2E 全部通过（导航选择器沿用 `nav-*`）。
- 截图：`shell-board-1440x900.png`、`shell-radar-1440x900.png`、`shell-publish-1440x900.png`（真实渲染）。

## 检查

- `pnpm build`、`pnpm typecheck`、`pnpm lint`：通过。
- `pnpm test`：全仓通过（desktop 45）。
- `pnpm test:coverage`：lines 83.25%、branches 75.29%（阈值 80/75）。
- `pnpm e2e:desktop`：11 个用例通过。

## 已知限制

- 发布页为占位骨架，直发能力待 #49/#50/#51 验收后接入。
- 未逐页像素复刻参考站点；仅采用其分组导航/页头/内容区的信息架构，品牌、配色、图标均为自有。
- 雷达/拆解/改写面板内部布局未重写，仅迁入新外壳（按 ADR-0016 非目标）。
