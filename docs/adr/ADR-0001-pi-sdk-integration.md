# ADR-0001：以 pi 嵌入式 SDK 作为 Agent 内核

- 状态：Accepted
- 日期：2026-12-05
- 相关：`docs/DEV_SPEC.md` §3、§2；`docs/PRD_ANALYSIS.md` §6、§8

## 背景

PRD 原假设「DSH 插件 + 多进程 CLI」，用户已确认改为独立 Agent APP，并要求复用 pi-mono（用户口述 `@earendil-works/pi-*` v0.73.x，MIT）的 agent loop、工具、会话与 SDK。

2026-12-05 对 npm registry 与官方文档核验后发现：

- npm **不存在** `@earendil-works/pi` 包（404）。
- 实际包为 `@earendil-works/pi-coding-agent`、`pi-ai`、`pi-agent-core`、`pi-schema`、`pi-tui`，最新 `1.8.0`。
- `0.74.2` 只存在于 `legacy-node20` dist-tag；主线要求 Node `>=22.19.0`。
- SDK 提供 `createAgentSession()`、`SessionManager`、`DefaultResourceLoader`；扩展通过 `pi.registerTool()` 注册工具；支持 `noTools` 关闭内置工具。
- pi 支持 ChatGPT 订阅 OAuth：provider `openai` / `openai-codex`；凭证存 agent 目录 `auth.json`，可用 `PI_CODING_AGENT_DIR` 或 SDK `agentDir` 隔离。
- 另有 `pi --mode rpc` + `RpcClient` 的进程外集成方式。

## 决策

1. **锁定 pi `1.8.0` 套件**（`pi-coding-agent`、`pi-ai`、`pi-agent-core`、`pi-schema`、`pi-tui`），不使用 legacy `0.74.2`。
2. **生产路径采用嵌入式 SDK**：`packages/pi-extension` 导出 `createMediaDeskSession()`，在自有 Node/Agent host 进程内创建会话。
3. **同一包同时提供 pi 扩展入口**：`src/index.ts` 默认导出扩展工厂，`package.json` 声明 `pi.extensions`，可在外部 `pi` CLI 用 `pi -e` 加载，便于调试与高级用户。
4. **Sprint 1 只做无模型冒烟**：创建会话、注册 `mdesk_*` 工具、直调工具 `execute`，不调用 `session.prompt()`、不设置 API key、不联网。
5. **不使用 pi 内置工具**：`noTools: true`，只暴露 `mdesk_*`；工具参数用 TypeBox（pi 原生），领域数据仍用 Zod。
6. **暂不采用 RPC 作为生产集成**：保留 `pi --mode rpc` 作为调试与未来强隔离备选；若 S2 需要崩溃隔离，优先用子进程承载 SDK，而非解析 TUI。
7. **凭证隔离**：`PI_CODING_AGENT_DIR=~/.mediadesk/pi-agent`，不复用 `~/.pi/agent`，避免与外部 pi 配置互相污染。

## 后果

- 正面：控制工具面最小化；鉴权/模型/提示词集中在一层；CLI 与桌面共用 core；无额外 pi CLI 二进制依赖。
- 负面：pi 1.x 迭代快，升级需契约测试；会话持久化 API/目录需 S2 决策；OAuth 登录 UI 需自行封装（pi 的 `/login` 是 TUI）。
- 需要监控：pi 的工具校验基于 `@earendil-works/pi-schema`（JSON Schema），TypeBox 的 `Refine` 不生效，复杂约束要在 `execute` 内自检。

## 备选方案

| 方案 | 结论 | 原因 |
| :--- | :--- | :--- |
| `pi --mode rpc` / `RpcClient` 生产集成 | 暂不采用 | 多一层协议与二进制；工具/鉴权配置重复；保留调试 |
| Fork pi 源码 | 不采用 | 升级与安全修补成本高；MIT 但维护负担大 |
| 继续 DSH 插件 | 不采用 | 用户明确要独立 APP；宿主 API 不适用 |
| 使用 0.74.2 legacy | 不采用 | 仅 Node20 兼容线，非主线，后续无保障 |

## 证据

- npm registry：包名/版本/engines/license（2026-12-05）
- [SDK 文档](https://raw.githubusercontent.com/earendil-works/pi/main/packages/coding-agent/docs/sdk.md)
- [扩展文档](https://raw.githubusercontent.com/earendil-works/pi/main/packages/coding-agent/docs/extensions.md)
- [订阅/OAuth](https://raw.githubusercontent.com/earendil-works/pi/main/packages/coding-agent/docs/subscriptions.md)
- [配置/agent 目录](https://raw.githubusercontent.com/earendil-works/pi/main/packages/coding-agent/docs/configuration.md)
- [CLI 集成](https://raw.githubusercontent.com/earendil-works/pi/main/packages/coding-agent/docs/cli-integration.md)