# mediadesk

MediaDesk v3.0 - 编导工作流智能体工作台（pi 内核 + Electron）。Sprint 1 已完成：CLI `doctor` / `account init` / `corpus add` / `sheet new`，以及 Electron 只读 6 步看板。

> **v3.0 范围声明：不生成视频、不拆分视频。** FFmpeg 成片与剪映导出保留代码但默认禁用（ADR-0017），桌面不展示相关入口；交付物为定稿、提词稿、拍摄清单与可追溯证据。
>
> **如何重新开启（仅开发/验收）**：复制 `config/capabilities.example.json` 为 `config/capabilities.json` 并设 `features.video_render=true` / `features.jianying_export=true`，或临时设 `MEDIADESK_VIDEO_ENABLED=1`；关闭时 CLI 返回 `MD_CAPABILITY_DISABLED`（退出 2）。恢复需 ADR-0017 复审与真实验收，不得仅改开关上线。v2.1 规范（Sprint 2–4）见 `docs/PRD_v2.1.md`、`docs/DEV_SPEC_v2.1.md`、`docs/TASKS_v2.1.md`；v2.2 工作台功能对齐见 `docs/PRD_v2.2.md`、`docs/DEV_SPEC_v2.2.md`、`docs/TASKS_v2.2.md`；v2.3 DeepSeek 工具 API 见 `docs/DEV_SPEC_v2.3.md`、`docs/TASKS_v2.3.md`；v3.0 编导工作流与外壳见 `docs/PRD_v3.0.md`、`docs/DEV_SPEC_v3.0.md`、`docs/TASKS_v3.0.md`。

## 环境要求

- Node.js `>=22.19.0`（CI 与 `.nvmrc` 使用 24）
- pnpm `12.26.0`（`packageManager` 已锁定；`corepack` 或全局安装均可）

## 仓库结构

```text
packages/
  core/          @mediadesk/core       错误/日志/根解析、Zod 契约、状态机、路径守卫、锁与原子写
  cli/           @mediadesk/cli        mdesk 命令、自动发现与 JSON envelope（Sprint 1 已实现）
  pi-extension/  @mediadesk/pi-extension  pi 会话工厂与扩展入口（Sprint 1 为 mdesk_ping 冒烟）
  desktop/       @mediadesk/desktop    Electron + React 只读 6 步看板（Sprint 1 已实现）
```

依赖方向严格向下：`core ← cli`、`core ← pi-extension`、`core(main) ← desktop`。

## 开发命令

```bash
pnpm install --frozen-lockfile
pnpm build
pnpm typecheck
pnpm lint
pnpm test
pnpm test:coverage
```

> `typecheck` 使用 TypeScript project references；首次请先执行 `pnpm build`。
> 测试默认离线；覆盖率门槛 lines ≥80%、branches ≥75%（path-guard / state 100%）。

## CLI（Sprint 1 真实可用）

先构建，然后用 `node packages/cli/dist/main.js` 或 pnpm 过滤执行：

```bash
pnpm build
node packages/cli/dist/main.js --help
pnpm --filter @mediadesk/cli exec mdesk --help
```

```bash
# 环境诊断（离线结构检查；--online 仅无凭证端点可达性）
node packages/cli/dist/main.js doctor --root ./sandbox --json

# 创建两个隔离账号（account_id 必须 3–32 位）
node packages/cli/dist/main.js account init --id acc_a --mode 1 --root ./sandbox
node packages/cli/dist/main.js account init --id acc_b --mode 3 --root ./sandbox

# 语料入库（--file 与 --text 二选一；SHA-256 去重）
node packages/cli/dist/main.js corpus add --account acc_a --text "门店今天真实发生的一件小事" --root ./sandbox --json

# 创建制片单（1_brief；不调用 LLM）
node packages/cli/dist/main.js sheet new --account acc_a --idea "同城夜生活门店引流" --goal persona --root ./sandbox --json
```

- 全局参数：`--root <dir>`、`--json`、`--verbose`、`--no-color`、`--version`、`--help`。
- 默认工作区根：`MEDIADESK_ROOT` 或 `~/.mediadesk/workspace`；开发/测试请显式传 `--root`。
- 命令由 `packages/cli/src/commands/*.command.ts` 自动发现；禁止集中注册表。
- 退出码：`0` 成功、`1` 用户/领域错误、`2` 用法、`3` 环境、`4` 冲突/锁、`5` 外部/网络、`6` 内部。
- 当前 `sheet new` 不生成脚本/图片；写稿、去 AI 味、素材、ASR、渲染属 v2.1（Sprint 2–4）。

## 桌面（Sprint 1 真实可用）

```bash
# 开发模式（Electron + electron-vite）
pnpm --filter @mediadesk/desktop dev

# 预览构建产物
pnpm --filter @mediadesk/desktop build
pnpm --filter @mediadesk/desktop start

# 只读看板 E2E + 截图
pnpm e2e:desktop
```

- 桌面只读：展示账号、6 列看板（1440×900 CSS 视口六列全可见、无横向滚动）与制片单详情。
- 自定义工作区：Electron 主进程接受 `--root <dir>`（打包后为 `MediaDesk.exe --root <dir>`）；开发脚本的参数透传以 electron-vite 为准。
- 安全：`contextIsolation`、`sandbox`、无 Node 渲染进程、IPC 白名单 + Zod。

## pi 冒烟

`pnpm --filter @mediadesk/pi-extension test` 在无 API key、`MEDIADESK_OFFLINE=1` 下创建
`noTools: "builtin"` 会话，断言仅暴露 `mdesk_ping`、直接调用工具、零 fetch、并 dispose；不加载项目 `.pi` 扩展。

## 配置

- 示例：`config/providers.example.json`（与 `docs/DEV_SPEC.md` §4.2 一致）。
- 模型 ID 为占位（`your-*-model`），按实际 provider/端点替换；不得写入不存在的模型。
- 复制到工作区：`<root>/config/providers.json`；该文件含通道与 `task_routing`，不得提交真实密钥。
- API key 只从环境变量读取（如 `OPENAI_COMPAT_API_KEY`）；OAuth 凭证在 `~/.mediadesk/pi-agent/auth.json`，不入库。
- `daily_asr_minutes` 等 ASR 预算字段属 v2.1 新增；Sprint 1 Schema 尚未识别，升级时按 v2.1 规范迁移。

## 文档

- `docs/PRD_v2.0.md`、`docs/PRD_ANALYSIS.md`、`docs/PRD_v2.1.md`、`docs/PRD_v2.2.md`、`docs/PRD_v3.0.md`
- `docs/DEV_SPEC.md`（Sprint 1 规范）、`docs/DEV_SPEC_v2.1.md`（Sprint 2–4）、`docs/DEV_SPEC_v2.2.md`（v2.2 对齐）、`docs/DEV_SPEC_v2.3.md`（DeepSeek 工具）、`docs/DEV_SPEC_v3.0.md`（v3.0 工作流）
- `docs/TASKS.md`（Sprint 1）、`docs/TASKS_v2.1.md`（v2.1）、`docs/TASKS_v2.2.md`（v2.2）、`docs/TASKS_v2.3.md`（v2.3）、`docs/TASKS_v3.0.md`（v3.0）
- `docs/adr/`（ADR-0001..0017）

### 接入与排错

- `docs/GUIDE_PLATFORMS.md`：六平台接入（凭据/资质、官方 API、导出兜底、限额、常见错误、合规）
- `docs/GUIDE_DEEPSEEK.md`：DeepSeek 工具 API（ASR/TTS/OCR/Search/Fetch、限制、计费、估算时间轴）
- `docs/TROUBLESHOOTING.md`：环境/密钥/路径/锁/平台/打包排查