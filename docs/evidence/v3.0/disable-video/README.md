# 视频能力默认禁用（X1 / Issue #88）证据

日期：2026-12-06；平台：Windows x64；分支 `feat/video-capability-off`；依据 ADR-0017。

## 交付

- **能力开关** `packages/core/src/capabilities.ts`
  - 默认：`video_render=false`、`jianying_export=false`。
  - 配置文件 `config/capabilities.json`（已提交，默认 false）；环境变量 `MEDIADESK_VIDEO_ENABLED=1` 可同时开启两项。
  - `assertCapability()` 抛 `MD_CAPABILITY_DISABLED`（退出 2），消息含“能力已禁用；如需开启请设 MEDIADESK_VIDEO_ENABLED=1”。
- **服务层**
  - `packages/render` 的 `runSheetRender()` 在读取 manifest / 调用 ffmpeg **之前**检查开关，关闭即拒绝，零副作用；代码与既有测试全部保留。
  - 剪映导出代码不在 main（#27 PR #72 尚未合并）；合并后应复用同一 `assertCapability(capabilities,'jianying_export')`。
- **CLI**：`mdesk sheet render` 关闭时输出中文提示与 `MD_CAPABILITY_DISABLED`，退出 2。
- **桌面**：`AppInfoDto` 新增 `capabilities`；`WorkflowPanel` 在关闭时显示“v3.0 不生成视频、不拆分视频；Step 4–5 仅保留字幕与提词稿”，不渲染成片/剪映入口；Step 4–5 保留字幕/提词产物。
- **文档**：README 与 `docs/STATUS.md` 声明“不生成视频、不拆分视频”及重新开启方式。

## 开关名

- 配置：`config/capabilities.json` → `features.video_render` / `features.jianying_export`（默认 `false`）。
- 环境变量：`MEDIADESK_VIDEO_ENABLED=1`（同时开启两项，仅开发/验收用）。

## 默认禁用断言（真实运行）

- `packages/core/test/capabilities.test.ts`：默认全关、`=1` 开启、配置单项开启、缺失/损坏配置按默认关闭、`MD_CAPABILITY_DISABLED` 退出 2 且消息含开启方式。
- `packages/render/test/service.test.ts`：默认调用 `runSheetRender` → `MD_CAPABILITY_DISABLED`，`sheet/render` 目录不存在。
- `packages/cli/test/video-capability.test.ts`：`mdesk sheet render --json` → 退出 2、`MD_CAPABILITY_DISABLED`、无 `render/` 目录；配置显式开启后越过能力门（以素材缺失的渲染错误失败，而非能力错误）。
- `packages/desktop/e2e/dashboard.spec.ts`：`video-capability-disabled` 可见且含“不生成视频”；`video-disabled-step4-5` 可见；`渲染|剪映|成片` 按钮数量为 0。
- 既有成片/剪映测试在测试内显式开启能力（`capabilities: { video_render: true, jianying_export: true }` / `MEDIADESK_VIDEO_ENABLED=1`），全部保持通过。

## 截图

`desktop-video-disabled-1440x900.png`：桌面详情右侧“生产操作”上方禁用说明与 Step 3 下的“视频生成已禁用”提示；页面无成片/剪映按钮。

## 检查

- `pnpm build`、`pnpm typecheck`、`pnpm lint`：通过。
- `pnpm test`：全仓通过（core 304、render 37、cli 72、desktop 42 等）。
- `pnpm test:coverage`：lines 83.45%、branches 75.56%（阈值 80/75）；`core/src/capabilities.ts` lines 94.73%、branches 88.88%。
- `pnpm e2e:desktop`：10 个用例通过（含新增视频禁用断言）。

## 已知限制

- 剪映导出入口当前仅在 #27 分支，合并后需接线到同一开关（本 PR 已提供 `jianying_export` 能力位）。
- 桌面目前无独立“成片/剪映”按钮组件（Step 4–5 本就只读），本 PR 增加禁用说明并断言无相关按钮；若后续新增入口必须读取 `capabilities`。
- 安装包仍含 FFmpeg 资源（ADR-0017 已记录体积成本）。
