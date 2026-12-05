# Sprint 1 桌面截图证据

- 生成命令：`pnpm e2e:desktop`（Windows 本机 Electron 45.6.1 + Playwright 1.65.2）
- 夹具：`sandbox/e2e-desktop`（验收夹具，非真实业务数据）
- 文件名中的 `1280x800` / `1440x900` 是 CSS 视口尺寸；Windows DPR 为 1.5，PNG 实际像素如下：
  - `desktop-empty-1280x800.png`：CSS 1280×800 → PNG 1920×1200
  - `desktop-populated-1440x900.png` / `desktop-error-1440x900.png`：CSS 1440×900 → PNG 2160×1350
- 1440×900 布局验收：按修订后的 DEV_SPEC §10.2 / ADR-0006，三栏 + 6 列全部可见、无看板横向滚动。
