# ADR-0002：桌面形态选用 Electron 与三进程边界

- 状态：Accepted
- 日期：2026-12-05
- 相关：`docs/DEV_SPEC.md` §1、§2、§7、§10

## 背景

应用需要：本地文件读写、剪映草稿目录访问、长任务与子进程、中文桌面 UI、与 pi Node SDK 同栈集成、Windows 优先（剪映专业版主要在 Windows/macOS）。备选为 Electron、Tauri、纯 Web、继续 DSH 插件。

## 决策

1. 采用 **Electron `45.6.1`**（官方发布说明：内置 Node `24.22.0`），满足 pi `>=22.19.0`。
2. 构建链：**electron-vite `6.0.0` + Vite `8.4.1`**；打包：**electron-builder `26.18.0`**。
3. 进程边界：
   - **main**：窗口、IPC 白名单、导航限制、core 只读调用、未来任务编排。
   - **preload**：暴露类型化 `window.mdesk`，不透传 `ipcRenderer`。
   - **renderer**：`contextIsolation:true`、`nodeIntegration:false`、`sandbox:true`；只渲染 DTO，不碰 FS/Node/pi。
   - **Agent host（S2+）**：独立子进程承载 pi SDK，自有 stdio JSON-RPC（非 `pi --mode rpc`）；崩溃不拖垮 UI；不在渲染进程加载 pi。
4. Sprint 1 桌面只读，不启动 Agent host；pi 冒烟在测试进程完成。
5. Windows 11 为 Sprint 1 验收平台；macOS 打包/验收延后（剪映桥接 S3 再覆盖）。
6. 安全基线：CSP、拒绝新窗/外部导航、拒绝权限请求、外部链接仅 `https?`、IPC 入参 Zod、渲染进程不注入任何密钥。

## 后果

- 正面：与 pi/Node 同运行时，无需 Rust 侧车；文件与子进程能力成熟；单一语言栈；招聘/维护成本低。
- 负面：安装包体积与内存占用高于 Tauri；需持续跟进 Electron 安全公告；签名/SmartScreen 与自动更新需后续专项。
- 约束：所有涉及 Node/FS 的逻辑必须在 main 或 Agent host；渲染进程只拿 DTO。

## 备选方案

| 方案 | 结论 | 原因 |
| :--- | :--- | :--- |
| Tauri（Rust + WebView） | 不采用 | pi 是 Node 包；需额外 Node 侧车 + Rust↔Node IPC；工具链与打包复杂；体积优势不抵集成成本 |
| 纯 Web / PWA | 不采用 | 无法可靠访问本地工作区与剪映草稿目录；无本地进程编排 |
| 继续 DSH 插件 | 不采用 | 用户明确独立 APP；DSH 宿主不可控 |
| Electron + 自建 IPC 框架 | 不采用 | 原生 `ipcMain/ipcRenderer` + preload 已足够；自建增加攻击面 |

## 证据

- npm：Electron `45.6.1`、electron-vite `6.0.0`、electron-builder `26.18.0`、Vite `8.4.1`（2026-12-05）
- Electron 45 发布说明：Chromium 156、Node.js `24.22.0`（2026-10-21）
- [Electron 45 博客](https://electronjs.org/blog/electron-45-0)