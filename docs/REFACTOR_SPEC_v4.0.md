# MediaDesk v4.0 彻底重构架构与执行规范（DeepSeek 派工完整版）

> **文档定位**：本规范是 MediaDesk v4.0 的**唯一执行真相源**，用于指导 DeepSeek 从零重构出极简、真实可用、以 `pi` 为底层大脑的纯桌面创作工作台。  
> **阅读指令**：执行者必须严格按 **Phase 0（归档与清理）→ Phase 1 → Phase 2 → Phase 3 → Phase 4** 顺序推进；每个 Phase 结束后必须通过本规范的自动化门禁、反作弊静态扫描与端到端实测，未通过严禁进入下一阶段。

---

## 目录

1. [重构背景与 v4.0 核心设计哲学](#1-重构背景与-v40-核心设计哲学)
2. [不可突破的硬约束与防偷懒/防作弊红线](#2-不可突破的硬约束与防偷懒防作弊红线)
3. [Phase 0：旧仓库留底、清理策略与可复用代码精准搬运清单](#3-phase-0旧仓库留底清理策略与可复用代码精准搬运清单)
4. [v4.0 极简目标架构（2 包单仓 + `pi` 1.8.0 真实大脑）](#4-v40-极简目标架构2-包单仓--pi-180-真实大脑)
5. [透明本地存储与零门槛自由数据模型（SQLite + 项目文件夹）](#5-透明本地存储与零门槛自由数据模型sqlite--项目文件夹)
6. [页面 + AI 编导副驾融合交互与极简现代 UI 设计规范](#6-页面--ai-编导副驾融合交互与极简现代-ui-设计规范)
7. [分阶段执行规范与验收门禁（Phase 1 → Phase 4）](#7-分阶段执行规范与验收门禁phase-1--phase-4)
8. [全仓反作弊静态自检脚本（PowerShell）与总 DoD](#8-全仓反作弊静态自检脚本powershell与总-dod)
9. [附录：可直接复制给 DeepSeek 的分阶段派工指令](#9-附录可直接复制给-deepseek-的分阶段派工指令)

---

## 1. 重构背景与 v4.0 核心设计哲学

### 1.1 为什么彻底放弃 v3.x 路线

v3.x 仓库已验证的 6 个结构性病根（v4.0 必须从架构上根治，禁止复发）：

1. **CLI 与 `pi-extension` 繁文缛节**：硬拆 18 个工作区包、27 个 CLI 命令、空壳 `pi-extension`（仅 `mdesk_ping`，全仓零导入），桌面端与 CLI 两头脱节，改一个小功能要跨 5 个包改 schema/IPC/CLI。
2. **脱离 `pi` 底层导致调用 LLM 极其难受**：明明已安装 `@earendil-works/pi-ai@1.8.0` 与 `@earendil-works/pi-agent-core@1.8.0`，却弃之不用，自己在 `core` 里手写简陋 `LlmClient` + 复杂的 `providers.json` + 环境变量映射，流式输出、多厂商适配、生图、工具调用全部残缺。
3. **仪式感过重、处处卡死**：强制先建账号填人设（留空即死锁 `2_scripted`）、强制 6 步串行状态机、强制「参考→角度→讨论→主编审批→立项→写稿」审批流，正常干活一步走不通。
4. **假数据（Fixture）与假按钮泛滥**：桌面端大量接口默认走 `fixture-engine`，界面硬编码「离线演示」，甚至存在「待 PUB2 接线」「请在 CLI 操作」等不可用死胡同。
5. **核心能力被人为阉割**：实拍 ASR、封面生图、剪映草稿等创作者高频刚需被 ADR-0017 默认禁用或做断链。
6. **UI 臃肿且缺乏视觉体系**：三重重复标题、彩虹 6 色看板条、原始错误码堆叠、侧栏信息截断、过窄检视栏。

### 1.2 v4.0 五大核心原则

| 原则 | 具体落地要求 |
| :--- | :--- |
| **1. 纯 Electron 桌面应用** | 彻底删除独立 CLI（`packages/cli`）与独立扩展壳（`packages/pi-extension`），全部能力在桌面端内闭环完成。 |
| **2. `pi` 为唯一真实 AI 大脑** | 直接在主进程嵌入 `@earendil-works/pi-ai` + `@earendil-works/pi-agent-core`（v1.8.0），统一托管多厂商文本模型、流式输出、工具调用、生图与凭据；彻底废除手写 `LlmClient` 与 `providers.json`。 |
| **3. 极简 2 包单仓** | 全仓库仅保留 `packages/engine`（纯 Node/TS 引擎，零 Electron 依赖）与 `packages/desktop`（Electron + React 19 UI），单仓清爽、秒级构建。 |
| **4. 零门槛自由工作流 + 透明本地存储** | 打开软件即可直接新建项目/拆解/写稿/转写/出剪映草稿/排版；账号人设、参考素材、项目阶段全部为可选标签，绝不卡流程。SQLite 存索引与元数据 + 本地项目文件夹存人类可读的 Markdown 稿件与媒体素材。 |
| **5. 页面 + AI 编导副驾双驱动** | 极简克制现代浅色工作台（Linear / Notion / Craft 风格）：左导航 + 中主内容区 + 右可收起 AI 编导副驾；既能点界面按钮执行，也能随时在副驾里用自然语言驱动全部工具。 |

---

## 2. 不可突破的硬约束与防偷懒/防作弊红线

> **执行合同**：DeepSeek 在任意 Phase 违反以下任意条款，该 Phase **直接判定为失败，必须返工**。

### 2.1 架构与技术栈红线

1. **严禁重新引入 CLI / `pi-extension` / 碎片化多包**：`packages/` 下只允许存在 `engine` 与 `desktop` 两个目录，禁止新增第 3 个工作区包。
2. **严禁手写自定义 Chat Completions `fetch` 包装替代 `pi-ai`**：所有文本对话、拆解、写稿、去 AI 味、剪辑重排、复盘分析必须经过 `@earendil-works/pi-ai`（`Models.completeSimple` / `Models.streamSimple`）或 `@earendil-works/pi-agent-core`（`Agent`）。仅 DeepSeek 专属非对话工具 API（ASR / OCR / Search / Fetch）和未纳入 `pi-ai` 的自定义生图 HTTP 接口允许使用独立的标准 `fetch` 适配器。
3. **严禁回退使用 `providers.json` 或强制要求用户配系统环境变量**：所有模型与 API Key 必须在桌面端「设置」页可视化增删改测，通过 Electron `safeStorage` 加密存储。
4. **严格依赖方向**：`packages/engine` 严禁 import `electron` 或 `react`；`packages/desktop/src/renderer` 严禁 import Node 内置模块或 `@mediadesk/engine`，渲染进程只能通过 `window.mediadesk`（preload 暴露）与主进程通信。

### 2.2 防偷懒 / 防作弊红线（Anti-Cheating Guardrails）

1. **零 Fixture / Mock 冒充生产路径**：
   - 生产代码（`src/`）中**严禁**出现 `fixtureEngine`、`offlineDemo`、`mockResponse`、硬编码假脚本/假拆解/假搜索结果。
   - 用户未配置 API Key 时，**禁止**静默返回假数据；必须返回结构化错误 `ERR_NO_PROVIDER_CONFIGURED`，前端渲染清晰中文提示与「前往设置配置模型」直达按钮。
   - 仅 `test/` 目录下允许使用 `@earendil-works/pi-ai/providers/faux` 或测试注入的 `fetchImpl` 进行离线单测。
2. **零假按钮、零占位页、零「待开发」文案**：
   - 严禁在 UI 中放置未接通后端逻辑的按钮、点击后只弹 `toast("即将上线")` 的假入口、或引导用户「请使用 CLI」的文案。
   - 尚未实施的后期 Phase 页面（如 Phase 1 时的「剪辑与素材」「发布与复盘」），在对应 Phase 完工前**不得挂到侧边栏**，做到当前可见的每一个导航项与按钮都 100% 真实可用。
3. **零强制状态机死锁**：
   - 严禁设置「未建账号不可写稿」「未填人设不可定稿」「未审批不可建项目」「未完成上一步不可操作下一步」等任何硬阻塞门禁。
   - 账号人设、参考素材、项目阶段均为增强上下文的可选项。
4. **零类型逃逸与危险执行**：
   - 全仓 `as any`、`@ts-ignore`、`@ts-expect-error` 必须保持 **0 处**。
   - 严禁使用 `shell: true`、`exec()`、`execSync()`、`eval()`、`new Function()`。调用本地 `ffmpeg` / `ffprobe` 必须使用 `execFile` / `spawn` 数组传参并带超时与 `AbortSignal`。
5. **禁止静默吞错与数据覆盖**：
   - 禁止空 `catch {}`；所有 IPC 返回统一结果信封 `{ ok: true, data } | { ok: false, error: { code, message, detail? } }`。
   - 严禁后台异步 AI 返回结果静默覆盖用户正在编辑的 `script.md`；新生成稿件必须保存为新版本，或由用户点击「应用」才写入主稿，且覆盖前自动保存一份版本快照。
   - 所有关键 JSON/Markdown 文件写入必须使用原子写（先写 `.tmp` 再 `rename`）。

### 2.3 安全与隐私红线

1. **Electron 沙箱不可降级**：`contextIsolation: true`、`sandbox: true`、`nodeIntegration: false`、`webSecurity: true`、`webviewTag: false`。
2. **密钥零泄露**：
   - API Key 与公众号 `appSecret` 必须经 Electron `safeStorage.encryptString` 加密保存（Linux 无密钥环时明确提示并退化保护，绝不明文写入 `mediadesk.db` 或工作区文件夹）。
   - 主进程**禁止**将完整明文 Key 返回给渲染进程，仅返回 `{ configured: boolean, maskedKey: string }`（如 `sk-****3f9a`）。
   - 日志模块必须脱敏所有含 `key` / `token` / `secret` / `authorization` 字段（兼容 snake_case 与 camelCase）及 URL 内嵌凭据。
3. **路径安全与 SSRF 防护**：
   - 选择本地视频/音频/CSV/JSON 文件必须经主进程 `dialog.showOpenDialog`（或受控拖放经主进程校验后缀与大小），渲染进程不得向主进程传任意宿主机路径直接读取。
   - 项目内所有相对路径读写必须经 `path-guard` 校验（防 `..` 与 symlink 逃逸）。
   - 网页抓取（Fetch）与外部资源下载必须校验协议（仅 `http:` / `https:`）并拦截私网/回环 IP（含 IPv4 `127.0.0.0/8`、`10.0.0.0/8`、`172.16.0.0/12`、`192.168.0.0/16`、`169.254.0.0/16` 及 IPv6 `::1`、`fc00::/7`、`fe80::/10`、`::ffff:*` 十六进制与点分格式）。

### 2.4 UI 反 AI-Slop 视觉红线

- **严禁**：彩色渐变背景（`linear-gradient` 紫蓝/粉紫等）、渐变文字、发光阴影（glow）、彩色阴影、装饰性光斑（blob）、Emoji 充当界面图标、`font-weight >= 700` 粗黑大标题、全大写宽字距英文装饰标签、`animate-pulse`、感叹号文案、彩虹多色看板列头、界面直出英文枚举（如 `drafting` / `needs_evidence`）或原始内部错误码。
- **必须**：手写 16px 统一线性 SVG 图标库（`Icons.tsx`），不引入远程字体 CDN 或外部图标库。

---

## 3. Phase 0：旧仓库留底、清理策略与可复用代码精准搬运清单

### 3.1 Git 归档与分支初始化（执行 Phase 1 前第一步）

DeepSeek 必须严格按以下步骤操作，确保旧代码随时可查但新分支绝对干净：

```powershell
# 1. 确保当前仓库状态清晰，记录基线并打留底标签
git status
git tag -f legacy-v3 HEAD

# 2. 基于当前提交创建全新重构分支
git checkout -b refactor/v4-pi-desktop

# 3. 清理旧 18 个包与过时目录（之后用 git show legacy-v3:<path> 按需查阅搬运）
Remove-Item -Recurse -Force packages, sandbox, prompts, config, .worktrees -ErrorAction SilentlyContinue
```

> **说明**：旧代码完整保留在 `legacy-v3` tag 中，任何阶段需要参考旧算法时，用 `git show legacy-v3:<相对路径>` 读取并重构搬运，**严禁直接把整个旧包拷回来**。

### 3.2 旧 18 个包「直接丢弃 vs 精准搬运」对照表

| 旧包 / 目录 | 处置结论 | 精准说明（若搬运，列出目标位置与必修旧缺陷） |
| :--- | :---: | :--- |
| `packages/cli` | **彻底删除** | 纯桌面应用不再需要 CLI |
| `packages/pi-extension` | **彻底删除** | `pi` 直接嵌入 `packages/engine`，不再做空壳扩展 |
| `packages/credits` | **彻底删除** | 积分账本属过度设计，无业务必要 |
| `packages/connectors` | **彻底删除** | 凭据管理收拢到 `safeStorage` + `pi` `CredentialStore` |
| `packages/director` | **彻底删除** | 过度繁琐的审批/裁决/幂等立项状态机彻底废弃；拆解与角度概念以极简自由形式重建 |
| `packages/materials` | **彻底删除** | 素材管理并入项目文件夹 `media/` 与 `media_assets` 表 |
| `packages/metrics` | **彻底删除** | 复盘数据简化并入 `publish_records` 表 |
| `packages/core` | **仅搬 3 个工具，其余删除** | 仅搬运：① `src/fs/atomic-write.ts` → `engine/src/infra/atomic-write.ts`；② `src/fs/path-guard.ts` → `engine/src/infra/path-guard.ts`；③ `src/services/script/deai.ts` + `config/deai_blacklist.json` → `engine/src/writing/deai.ts`（其余 `llm-client`、`transitions`、20+ schema 全删） |
| `packages/deepseek-tools` | **Phase 2/3 精选搬运** | 搬运 `client.ts` / `search.ts` / `fetch.ts` / `ocr.ts` / `tts.ts` → `engine/src/integrations/deepseek-tools.ts`。**必修旧缺陷**：修复 `fetch.ts` IPv4-mapped IPv6（`[::ffff:7f00:1]`）SSRF 绕过；修复 `tts.ts` 直接拼接多 WAV 头损坏音频及 `basename` 路径穿越。 |
| `packages/radar` | **Phase 2 精选搬运** | 仅参考 `adapters.ts` CSV/JSON 解析与去重规则 → `engine/src/radar/import.ts`。**必修旧缺陷**：修复 `Number("") === 0`，空指标严格存 `null`；支持多行引号 CSV；移除强白名单阻断。 |
| `packages/deconstruct` | **Phase 2 精选参考** | 参考 `prompt.ts` 爆款拆解维度（钩子/结构/情绪/转化）→ `engine/src/deconstruct/`，全部改用 `pi-ai` 真实调用。 |
| `packages/asr` | **Phase 3 精选搬运** | 搬运 `audio.ts` / `merge.ts` / `cloud-deepseek/{adapter,audio,timeline}.ts` → `engine/src/media/asr.ts`。**必修旧缺陷**：修复大小写重复 `Content-Type` 请求头导致的 400 错误与空响应 `TypeError`；移除已取消的 `faster-whisper` 强耦合逻辑。 |
| `packages/subtitle` | **Phase 3 精选搬运** | 搬运 `segment.ts` / `render.ts` → `engine/src/media/subtitle.ts`（SRT/VTT 切分与渲染，修复末段越界）。 |
| `packages/cover` | **Phase 3 精选参考** | 封面尺寸比例（3:4 / 16:9 / 2.35:1）模板参考；生图调用统一接入 `pi-ai` `generateImages` 与 OpenAI 兼容/Flux 接口。 |
| `packages/render` | **Phase 3 精选搬运** | 搬运 `ffprobe.ts` 与 `jianying/{exporter,draft-locator,version}.ts` → `engine/src/media/jianying.ts`。**必修旧缺陷**：**彻底删除 ADR-0017 能力禁用锁**；修复 `buildDraftContent` 把 `manifest.sources` 键名误当文件路径的 bug；无 FFmpeg 时仍可生成纯 JSON 剪映草稿。 |
| `packages/wechat` | **Phase 4 精选搬运** | 搬运 `markdown.ts` / `html.ts` / `official/{api,publish}.ts` → `engine/src/publish/wechat.ts`。**必修旧缺陷**：修复正文图片传 `image.name`（alt 文本无后缀）导致上传必败；增加 `401/40001/42001` 自动刷新 token 重试；补全 HTML XSS 过滤（禁用 `<svg>`/`<iframe>`/`onerror`/`onload`/`srcdoc`）。 |
| `packages/publisher` | **Phase 4 精选搬运** | 仅搬运 `export.ts` / `manual.ts` 思路 → `engine/src/publish/export-pack.ts`（合规多平台导出包与校验和，去除 X/YouTube 未用桩代码和假队列）。 |
| `packages/desktop` | **推倒重写，仅复用构建配置** | 复用 `electron.vite.config.ts`、`electron-builder.yml`、`playwright.config.ts` 的有效基础配置，所有主进程 IPC 与 React 组件按 v4.0 架构重写。 |

---

## 4. v4.0 极简目标架构（2 包单仓 + `pi` 1.8.0 真实大脑）

### 4.1 目标目录结构

```text
mediadesk/
├── package.json                       # 极简根脚本：dev / build / typecheck / lint / test / e2e
├── pnpm-workspace.yaml                # 仅包含 packages/engine 与 packages/desktop
├── tsconfig.base.json
├── eslint.config.js                   # 覆盖 .ts 与 .tsx，禁止 as any / @ts-ignore
├── .prettierrc.json
├── .gitattributes                     # 统一全仓 LF 行尾（*.ts *.tsx *.json *.md text eol=lf）
├── docs/
│   └── REFACTOR_SPEC_v4.0.md          # 本规范
└── packages/
    ├── engine/                        # @mediadesk/engine（纯 Node/TS 核心，零 Electron 依赖）
    │   ├── package.json               # 依赖：@earendil-works/pi-ai@1.8.0, @earendil-works/pi-agent-core@1.8.0, @earendil-works/pi-schema@1.8.0, typebox, zod
    │   └── src/
    │       ├── index.ts               # 统一导出 MediaDeskEngine 门面类
    │       ├── infra/                 # errors.ts, logger.ts(脱敏), atomic-write.ts, path-guard.ts, ssrf.ts
    │       ├── pi/
    │       │   ├── models.ts          # pi-ai Models 注册表（内置厂商 + 自定义 OpenAI 兼容 + 生图）
    │       │   ├── credentials.ts     # CredentialStore 适配器（接收外部安全持久化回调）
    │       │   ├── copilot.ts         # pi-agent-core Agent 封装（流式事件、上下文注入、中止、历史持久化）
    │       │   └── tools/             # 暴露给 AI 副驾的强类型工具（按阶段递增）
    │       ├── storage/
    │       │   ├── db.ts              # SQLite (node:sqlite DatabaseSync) + 自动 Schema Migration
    │       │   └── workspace.ts       # 透明项目文件夹、Markdown 同步与版本快照管理
    │       ├── prompts/               # 所有内置提示词模板（TS 模块，支持工作区覆盖）
    │       ├── accounts/              # 账号与人设 CRUD + profile.md 同步 + 私有语料
    │       ├── projects/              # 自由项目管理、阶段切换、版本快照与防覆盖保护
    │       ├── radar/                 # [P2] 参考库导入(CSV/JSON/URL)、DeepSeek Search/Fetch 采集
    │       ├── deconstruct/           # [P2] AI 爆款拆解 + 角度提取与收藏
    │       ├── writing/               # [P2] 多版本脚本生成、deai 去 AI 味、提词稿与拍摄清单
    │       ├── integrations/          # [P2/P3] DeepSeek 工具 API(Search/Fetch/OCR/ASR/TTS)、生图适配器
    │       ├── media/                 # [P3] 本地媒体登记、FFmpeg/ffprobe 探测、ASR 转写、字幕、封面、AI 剪辑导演、剪映草稿导出
    │       └── publish/               # [P4] 公众号 Markdown 排版/主题/官方 API、多平台导出包、复盘总结回写
    └── desktop/                       # @mediadesk/desktop（Electron 45 + React 19 + Tailwind v4）
        ├── package.json
        ├── electron.vite.config.ts
        ├── electron-builder.yml
        ├── playwright.config.ts
        └── src/
            ├── shared/                # 前后端共享纯类型（IPC 协议、DTO、事件类型）
            ├── main/
            │   ├── index.ts           # Electron 生命周期、窗口安全配置、CSP、崩溃保护
            │   ├── secret-store.ts    # 基于 safeStorage 的加密凭据存储（对接 engine CredentialStore）
            │   ├── ipc/               # 按领域拆分的薄 IPC 路由（每文件 ≤ 250 行）
            │   │   ├── index.ts
            │   │   ├── settings.ts    # 模型设置、Key 保存/测试、工作区路径、工具检测
            │   │   ├── workspace.ts   # 账号、项目、脚本与版本读写、文件选择框、打开目录
            │   │   ├── copilot.ts     # AI 副驾会话管理、发消息、中止、流式事件推送
            │   │   ├── creation.ts    # [P2] 雷达、拆解、角度、写稿、去 AI 味、提词/拍摄清单
            │   │   ├── media.ts       # [P3] 媒体导入、ASR、字幕、封面、AI 剪辑、剪映草稿
            │   │   └── publish.ts     # [P4] 公众号排版/推草稿、导出包、复盘
            ├── preload/
            │   └── index.ts           # 强类型 window.mediadesk API（含事件退订函数）
            └── renderer/
                ├── index.html
                └── src/
                    ├── styles/tokens.css   # 极简现代浅色 Design Tokens
                    ├── components/
                    │   ├── Icons.tsx       # 统一 16px 手写线性 SVG 图标
                    │   ├── ErrorBoundary.tsx
                    │   ├── Layout.tsx      # 左导航 + 中画布 + 右可收起 AI 副驾
                    │   ├── CopilotDrawer.tsx   # 流式对话 + 工具执行折叠卡片 + 一键应用
                    │   └── ui/             # Button / Input / Select / Modal / EmptyState / Toast
                    └── pages/
                        ├── WorkspacePage.tsx    # [P1] 项目列表 / 自由看板
                        ├── AccountsPage.tsx     # [P1] 账号与人设管理
                        ├── SettingsPage.tsx     # [P1] 模型、Key、生图、本地工具与工作区设置
                        ├── StudioPage.tsx       # [P1底座 → P2完整] 脚本编辑、版本、AI 生成/去AI味/提词拍摄清单
                        ├── RadarPage.tsx        # [P2] 选题参考与爆款拆解
                        ├── MediaEditPage.tsx    # [P3] ASR 字幕、封面配图、AI 剪辑导演与剪映草稿
                        └── PublishPage.tsx      # [P4] 公众号排版发布、多平台导出包与复盘
```

### 4.2 `@earendil-works/pi-ai` & `pi-agent-core`（v1.8.0）精确接入契约

> **防 DeepSeek 踩坑声明**：仓库实际安装的 `pi` 版本为 **1.8.0**，它采用 `MutableModels` 实例体系（**不是**旧版全局 `getModel()`/`complete()` 自由函数）。以下接口已对照 `node_modules/@earendil-works/pi-*` 类型声明逐项核验，**必须严格按此契约编写**：

#### 1. 统一模型注册表（`packages/engine/src/pi/models.ts`）

```ts
import {
  createProvider,
  type CredentialStore,
  type MutableModels,
  type Model,
  type Api,
} from '@earendil-works/pi-ai';
import { builtinModels } from '@earendil-works/pi-ai/providers/all';
import * as openaiCompletionsApi from '@earendil-works/pi-ai/api/openai-completions';
import { apiKeyAuth } from '@earendil-works/pi-ai'; // 若实际导出在 ./auth/helpers，请以 dist/index.d.ts 为准
```

- **初始化**：调用 `builtinModels({ credentials })` 直接获得内建全部主流厂商（原生包含 `deepseek`、`google`、`openrouter`、`openai`、`anthropic` 等及内置生图模型）。
- **自定义 OpenAI 兼容中转站**：用户可在设置页添加任意个自定义厂商（如中转站、私有网关、Ollama），后台通过 `createProvider({ id, name, baseUrl, auth, models, api: openaiCompletionsApi })` 动态 `models.setProvider(...)` 注入，无需改任何代码或配置文件。
- **文本调用**：
  - 单次结构化任务（拆解、去 AI 味、生成提词稿、剪辑重排等）：调用 `models.completeSimple(model, context, { signal, ... })`。
  - 流式写稿与副驾对话：调用 `models.streamSimple(model, context, { signal, ... })`。
- **生图调用**：
  - 优先使用 `models.generateImages(imageModel, { prompt, ... }, options)`；
  - 对于第三方 OpenAI 兼容生图端点（`/v1/images/generations`）或 Flux 兼容 API，提供统一 `ImageGenerationService` 封装（返回 PNG/JPG Buffer 并落盘到 `projects/<slug>/media/`）。
- **连通性测试**：设置页点击「测试连接」时，真实调用 `models.completeSimple` 发送极短指令（`maxTokens: 16`），返回真实耗时（ms）与模型回显，或清晰可读的鉴权/网络错误信息。

#### 2. 嵌入式 AI 编导副驾（`packages/engine/src/pi/copilot.ts`）

- 使用 `@earendil-works/pi-agent-core` 的 `Agent` 类：
  - `streamFn` 直接绑定 `(model, context, options) => models.streamSimple(model, context, options)`。
  - `tools` 绑定强类型 `AgentTool[]`（使用 `@earendil-works/pi-schema` / `typebox` 定义参数 schema）。
  - 每次用户发消息前，自动把**当前页面路由、当前选中项目摘要（ID、标题、当前脚本前段/字数、可选账号人设、关联拆解/字幕状态）**注入 system prompt 的动态上下文区块，避免用户反复复制粘贴背景。
  - 通过 `agent.subscribe((event) => ...)` 将流式事件映射为精简 IPC 事件推送到前端：
    - `copilot:delta`（流式文本片段）
    - `copilot:tool_start`（工具名 + 脱敏参数摘要）
    - `copilot:tool_end`（工具名 + 执行状态 + 结果摘要 + 可选 `applyAction`）
    - `copilot:done`（完整消息 + token 用量）
    - `copilot:error`（可读错误与修复建议）
  - 支持前端点击「停止生成」触发 `agent.abort()`，并干净保存已生成内容。

#### 3. 极简模型设置体系（彻底取代 `providers.json`）

设置页仅保留 4 张清晰的配置卡片（用户填 1 个 Key 即可立刻全功能起步）：

1. **厂商与密钥**：内置快捷卡片（DeepSeek、Google Gemini、OpenRouter）+ 「添加自定义 OpenAI 兼容端点」（名称、Base URL、API Key、模型 ID 列表）。每个卡片都有状态徽章（未配置 / 已连接）与「测试连接」按钮。
2. **默认模型分配**：
   - `主力对话与写稿模型`（必填，决定副驾、写稿、拆解、重排默认用谁）
   - `轻量改写/去 AI 味模型`（可选，默认「跟随主力模型」）
   - `封面与配图模型`（可选，支持 `gpt-image-1` / OpenAI 兼容生图端点 / Flux 端点）
3. **DeepSeek 工具能力**（可选）：默认复用 DeepSeek 卡片的 API Key，提供开关与独立 Base URL（用于 ASR 语音转写、OCR、联网搜索与网页抓取）。
4. **本地环境与工作区**：
   - 工作区根目录（默认 `~/MediaDeskWorkspace`，可一键修改/打开）
   - 本地剪映专业版草稿目录（自动探测 Windows 常见路径 `AppData/Local/JianyingPro/User Data/Projects/com.lveditor.draft`，可手动选择）
   - 本地 FFmpeg / FFprobe 探测状态（展示已检测到路径或「未检测到（可选，不影响文本创作与纯 JSON 剪映草稿导出）」）

---

## 5. 透明本地存储与零门槛自由数据模型（SQLite + 项目文件夹）

### 5.1 存储双层设计（可检索 + 人类透明可读）

- **索引与元数据层**：`<workspace>/mediadesk.db`
  - 使用 Node 24 / Electron 45 内置 `node:sqlite`（`DatabaseSync`），**零 C++ 原生编译依赖（避免 Windows `better-sqlite3` `node-gyp` 与 Electron ABI 冲突）**。
  - > **Phase 1 启动自检硬要求**：Phase 1 必须用 Playwright 实启动 Electron 验证主进程 `import { DatabaseSync } from 'node:sqlite'` 正常读写；若当前 Electron 构建屏蔽了 `node:sqlite`，则仅允许自动切换为纯 JS `sql.js`（配原子落盘）并在 `db.ts` 内封装统一接口，上层零改动。
  - 开启 `PRAGMA journal_mode = WAL;` 与 `PRAGMA foreign_keys = ON;`；启动时自动按 `schema_version` 顺序执行幂等迁移。
- **可见文件层**：工作区文件夹与数据库双向对应，用户随时可以用外部编辑器或资源管理器打开：

```text
<workspace>/
├── mediadesk.db                      # SQLite 索引、配置、元数据、副驾历史、发布复盘
├── accounts/
│   └── <account_slug>/
│       ├── profile.md                # 人类可读的账号人设与已验证规律（修改后同步回库）
│       └── corpus/                   # 用户拖入或记录的私有语料 .md/.txt
└── projects/
    └── <YYYYMMDD>_<short_id>_<slug>/
        ├── project.json              # 项目轻量元信息备份
        ├── script.md                 # 当前主稿件（纯 Markdown）
        ├── versions/                 # 历史版本快照（001_ai_story.md, 002_human.md...）
        ├── teleprompter.md           # 提词稿
        ├── shot_list.md              # 拍摄清单
        ├── media/                    # 拖入的实拍视频、音频、封面图、字幕(.srt/.json)
        ├── edit_plan.json            # AI 剪辑导演语义重排计划
        └── exports/                  # 剪映草稿包 / 公众号 HTML / 多平台导出包
```

### 5.2 核心 SQLite Schema（9 张精简表）

```sql
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS accounts (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  mode TEXT NOT NULL DEFAULT 'general',       -- 'store_ip' | 'creator' | 'matrix' | 'general'
  role_desc TEXT NOT NULL DEFAULT '',         -- 全部可留空，绝不卡流程
  audience TEXT NOT NULL DEFAULT '',
  tone_style TEXT NOT NULL DEFAULT '',
  catchphrases_json TEXT NOT NULL DEFAULT '[]',
  taboo_words_json TEXT NOT NULL DEFAULT '[]',
  learned_notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY,
  account_id TEXT REFERENCES accounts(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  stage TEXT NOT NULL DEFAULT 'idea',         -- 'idea'|'drafting'|'shooting'|'editing'|'published'，自由切换
  goal TEXT NOT NULL DEFAULT '',
  folder_rel_path TEXT NOT NULL UNIQUE,
  source_ref_id TEXT,                         -- 可选关联参考作品
  source_angle_id TEXT,                       -- 可选关联角度
  tags_json TEXT NOT NULL DEFAULT '[]',
  script_updated_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS script_versions (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  origin TEXT NOT NULL,                       -- 'ai' | 'human' | 'deai' | 'import'
  label TEXT NOT NULL,                        -- 如 '故事切入版' / '去AI味重写' / '人工保存'
  rel_path TEXT NOT NULL,
  char_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS references_items (
  id TEXT PRIMARY KEY,
  account_id TEXT REFERENCES accounts(id) ON DELETE SET NULL,
  source TEXT NOT NULL,                       -- 'manual' | 'csv' | 'json' | 'deepseek_search' | 'url_fetch'
  source_item_id TEXT,
  url TEXT,
  title TEXT NOT NULL,
  author TEXT NOT NULL DEFAULT '',
  published_at TEXT,
  observed_at TEXT NOT NULL,
  views INTEGER,                              -- 缺失严格存 NULL，禁止填 0
  likes INTEGER,
  comments INTEGER,
  shares INTEGER,
  fans INTEGER,
  content_text TEXT NOT NULL DEFAULT '',
  is_starred INTEGER NOT NULL DEFAULT 0,
  deconstruct_json TEXT,                      -- AI 爆款拆解结构化结果
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_ref_dedup
  ON references_items(source, source_item_id) WHERE source_item_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS angles (
  id TEXT PRIMARY KEY,
  reference_id TEXT REFERENCES references_items(id) ON DELETE SET NULL,
  account_id TEXT REFERENCES accounts(id) ON DELETE SET NULL,
  statement TEXT NOT NULL,                    -- 可复用的表达角度/切入点
  audience TEXT NOT NULL DEFAULT '',
  locator_text TEXT NOT NULL DEFAULT '',      -- 来源时间码或原句定位
  limitations TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS media_assets (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,                         -- 'video' | 'audio' | 'image' | 'cover' | 'subtitle'
  filename TEXT NOT NULL,
  rel_path TEXT NOT NULL,
  duration_ms INTEGER,
  width INTEGER,
  height INTEGER,
  asr_json TEXT,                              -- 带时间戳转写片段
  meta_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS copilot_sessions (
  id TEXT PRIMARY KEY,
  project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS copilot_messages (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES copilot_sessions(id) ON DELETE CASCADE,
  role TEXT NOT NULL,                         -- 'user' | 'assistant' | 'tool'
  content_text TEXT NOT NULL,
  tool_calls_json TEXT,
  usage_json TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS publish_records (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  platform TEXT NOT NULL,                     -- 'wechat' | 'douyin' | 'channels' | 'xiaohongshu' | 'bilibili' | 'youtube' | 'custom'
  status TEXT NOT NULL DEFAULT 'exported',    -- 'draft' | 'exported' | 'published'
  export_rel_path TEXT,
  external_id TEXT,
  published_url TEXT,
  published_at TEXT,
  metrics_json TEXT NOT NULL DEFAULT '{}',    -- { views, likes, favorites, comments, shares, followersGained }
  review_notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
```

### 5.3 稿件防覆盖与外部修改同步规则

- 每次保存主稿 `script.md` 前，若文件内容与最近一次快照不同且距上次快照超过 60 秒（或来自 AI 生成/去 AI 味），自动写入一份新快照到 `versions/` 并登记 `script_versions`。
- 渲染进程编辑主稿时携带 `expectedUpdatedAt`；若文件在外部被用户用 VS Code/Typora 修改过，提示「检测到本地 `script.md` 已更新：重新加载 / 保留当前编辑」。
- AI 副驾或后台生成任务产出新稿时，**绝不直接覆写未保存的人工编辑器内容**，而是先落为 `versions/` 新版本并在界面展示「对比 / 应用到主稿」操作。

---

## 6. 页面 + AI 编导副驾融合交互与极简现代 UI 设计规范

### 6.1 视觉美学定位（Linear / Notion / Craft 极简浅色工作台）

1. **三栏空间布局（完美适配 `1440×900` 与 `1280×800`，零横向滚动）**：
   - **左导航栏（216px，可折叠至 56px）**：
     - 顶部：极简产品标识 `MediaDesk` + 账号快速切换器（「全部账号」或指定账号）。
     - 主导航（仅显示当前已完工页面，图标统一 16px 线性 SVG）：
       - `工作台`（P1）
       - `创作室`（P1 底座 / P2 全功能）
       - `选题与拆解`（P2）
       - `剪辑与素材`（P3）
       - `发布与复盘`（P4）
       - `账号与人设`（P1）
     - 底部固定：`设置` + 当前主力模型状态指示点（绿点已连接 / 灰点未配置，点击直达设置）。
   - **中主内容区（`flex: 1`, `min-width: 0`）**：
     - 精简单行顶栏（高度 48px）：仅包含当前页标题（或当前项目切换/标题内联编辑）+ 本页 1–2 个主要动作按钮 + 右上角「AI 副驾 (`Ctrl+L`)」开关按钮。**严禁**出现「面包屑 + 大白框 PageHeader + 面板 H2」三重重复标题！
   - **右 AI 编导副驾（默认展开 360px，支持收起与拖拽 320–480px）**：
     - 顶部：当前上下文徽章（如「当前项目：冬季门店引流 · 人设：老板 IP」）、新建对话 / 历史会话切换。
     - 中部：流式消息区，工具调用以紧凑折叠条呈现（如 `✓ 已读取当前脚本（642 字）`、`✓ 已生成 3 版切入稿件 [查看/应用]`）。
     - 底部：多行输入框（`Enter` 发送、`Shift+Enter` 换行）、模型快速切换器、快捷指令芯片（随当前页面动态变化，例如创作室显示「去 AI 味」「换 3 个开头」「出提词稿」；剪辑页显示「智能去废话重排」）。

### 6.2 精确 Design Tokens（`packages/desktop/src/renderer/src/styles/tokens.css`）

```css
:root {
  /* 表面层级（克制中性浅色） */
  --bg-app: #f7f7f8;          /* 应用外框与侧栏底色 */
  --bg-surface: #ffffff;      /* 主内容画布与编辑器底色 */
  --bg-subtle: #f1f2f4;       /* 输入框、次级标签、hover 底色 */
  --bg-active: #e8eefc;       /* 导航/列表激活底色 */

  /* 边框（极细 1px 秩序感） */
  --border-subtle: #eceef1;
  --border-default: #e2e5ea;
  --border-strong: #cfd5de;

  /* 文字层级 */
  --text-primary: #14171f;
  --text-secondary: #5a6270;
  --text-muted: #8b93a1;

  /* 单一克制品牌色（石板墨蓝，严禁紫蓝渐变） */
  --accent: #2563eb;
  --accent-hover: #1d4ed8;
  --accent-soft: #eff4ff;

  /* 语义色（克制低饱和） */
  --success: #15803d;
  --success-bg: #eefbf3;
  --warning: #b45309;
  --warning-bg: #fef7eb;
  --danger: #b91c1c;
  --danger-bg: #fef2f2;

  /* 字体与字号（零外部 CDN，系统无衬线 + 等宽） */
  --font-sans: "Inter", "Segoe UI", "PingFang SC", "Microsoft YaHei", system-ui, sans-serif;
  --font-mono: "JetBrains Mono", "Cascadia Code", Consolas, monospace;
  --text-xs: 12px;
  --text-sm: 13px;
  --text-base: 14px;
  --text-lg: 16px;
  --text-xl: 18px;

  /* 圆角与克制阴影 */
  --radius-sm: 6px;
  --radius-md: 8px;
  --radius-lg: 12px;
  --shadow-sm: 0 1px 2px rgba(15, 23, 42, 0.04);
  --shadow-popover: 0 8px 24px rgba(15, 23, 42, 0.08);
}
```

### 6.3 关键交互纪律

- 所有中文状态标签使用统一映射表（严禁裸露英文枚举）：
  - `idea` → `灵感`、`drafting` → `写稿中`、`shooting` → `拍摄筹备`、`editing` → `剪辑中`、`published` → `已发布`
  - `store_ip` → `门店/老板 IP`、`creator` → `个人博主`、`matrix` → `多号矩阵`、`general` → `通用`
- 看板列头统一使用克制中性灰 + 计数胶囊，**严禁**彩虹多色顶条；每张卡片信息精简为：标题（最多 2 行）+ 可选账号小标签 + 字数/更新时间（单行不折行）。
- 全部异步数据加载面板必须使用请求序号/取消守卫（防止快速切换项目/账号时旧响应覆盖新状态），且应用根部必须包裹 `ErrorBoundary`。

---

## 7. 分阶段执行规范与验收门禁（Phase 1 → Phase 4）

> **执行规则**：每个 Phase 结束必须单独提交 1 个干净 commit，并附带真实命令执行输出；未通过本阶段验收标准，严禁开启下一阶段。

---

### Phase 1：仓库清理、极简 2 包底座、`pi` 真实大脑、设置页与自由工作台

#### 1.1 目标
跑通**从 0 到 1 的真实可用桌面骨架**：用户打开软件 → 填一个真实 API Key（如 DeepSeek / Gemini / OpenRouter / 中转站）→ 无需建账号直接新建项目 → 自由写稿或让右侧 `pi` 副驾流式生成并直接写入本地 `script.md` → 重启数据与对话完好无损。

#### 1.2 必须实现的功能清单

1. **仓库重整（Phase 0）**：打 `legacy-v3` 标签、切 `refactor/v4-pi-desktop` 分支、清空旧 18 包、新建 `packages/engine` + `packages/desktop` 极简 pnpm workspace；统一 `.gitattributes` LF 行尾与覆盖 `.ts/.tsx` 的 ESLint/TypeScript 配置。
2. **安全与存储底座（`packages/engine`）**：
   - `infra/atomic-write.ts`、`infra/path-guard.ts`、`infra/logger.ts`（含 camelCase/snake_case/URL 凭据脱敏）、`infra/errors.ts`。
   - `storage/db.ts`（`node:sqlite` + 9 张表幂等建表）与 `storage/workspace.ts`（透明项目目录创建、主稿 `script.md` 读写、版本快照、外部改动冲突检测）。
3. **`pi` 1.8.0 真实大脑（`packages/engine/src/pi/`）**：
   - `models.ts`：接入 `builtinModels`（DeepSeek / Google Gemini / OpenRouter / OpenAI / Anthropic）+ `createProvider` 动态注册任意自定义 OpenAI 兼容端点；支持真实连通性测试。
   - `credentials.ts`：实现 `CredentialStore` 接口，主进程用 Electron `safeStorage` 加密持久化（`desktop/src/main/secret-store.ts`）。
   - `copilot.ts`：接入 `@earendil-works/pi-agent-core` `Agent`，实现流式输出、工具调用、中断 `abort()`、会话持久化到 `copilot_sessions` / `copilot_messages`。
   - **Phase 1 副驾首批真实工具（5 个）**：
     - `list_projects`：查询项目列表
     - `get_project_script`：读取指定项目当前 `script.md` 与元信息
     - `create_project`：直接创建新项目并落盘文件夹
     - `save_script_version`：将 AI 写好的稿件保存为项目新版本（并可选经用户确认应用到主稿）
     - `list_accounts`：查看可选账号人设列表
4. **核心页面（`packages/desktop`）**：
   - **极简浅色 UI 外壳**：左导航（仅挂 `工作台` / `创作室` / `账号与人设` / `设置`）+ 单行顶栏 + 右侧可收起 `CopilotDrawer`（`Ctrl+L`）。
   - **设置页（`SettingsPage`）**：管理 DeepSeek / Gemini / OpenRouter / 自定义中转站 / 生图模型配置 + 密钥加密保存与遮罩显示 + 一键真实「测试连接」+ 工作区目录切换与「在资源管理器中打开」。
   - **工作台（`WorkspacePage`）**：支持「列表视图 / 自由看板视图」切换；任意拖拽或下拉修改项目阶段（无任何阻断）；一键新建项目（只需填标题，账号/目标全可选）；点击进入创作室。
   - **创作室基础版（`StudioPage`）**：左侧项目内版本历史列表，中间清爽 Markdown 编辑器（自动保存 + 外部改动检测 + 打开项目文件夹按钮），右侧可随时唤起副驾协同改稿。
   - **账号与人设页（`AccountsPage`）**：自由增删改多账号（名称、模式、角色、受众、口癖、违禁词、私有语料），同步写入 `accounts/<slug>/profile.md`。

#### 1.3 Phase 1 验收门禁（DoD）
- `pnpm typecheck && pnpm lint && pnpm format:check && pnpm test && pnpm build` 全绿。
- 单元测试（使用 `pi-ai/providers/faux`）覆盖：SQLite 建表与迁移、项目文件夹原子写与版本防覆盖、路径穿越拦截、密钥脱敏、`Agent` 工具调用循环。
- **Electron 真机启动 E2E**：Playwright 启动 Electron，验证 `node:sqlite` 正常、页面渲染零控制台报错、新建项目/建账号/切换阶段/打开设置页/展开收起副驾均流畅，截取 `1440×900` 截图核验视觉无溢出与无 AI-Slop。
- **人工真实模型冒烟**：配置 DeepSeek 或 Gemini 真实 Key → 点击「测试连接」成功 → 右侧副驾流式回复并真实调用 `save_script_version` 落盘 → 重启应用数据完整保留。

---

### Phase 2：选题雷达、爆款拆解、AI 写稿/去 AI 味、提词稿与拍摄清单

#### 2.1 目标
打通**从外部灵感到可拍定稿**的完整内容创作闭环，全部走 `pi` 真实模型，零假数据、零审批死锁。

#### 2.2 必须实现的功能清单

1. **选题与参考库（`engine/src/radar/` + `RadarPage`）**：
   - **多入口入库**：
     - 授权 CSV / JSON 文件导入（经主进程 `dialog.showOpenDialog`，大小 ≤ 10MB；按 `source + source_item_id` 去重；展示新增/更新/跳过/失败行号；空指标严格存 `null`，界面显示「未知」且不误入赞粉比筛选）。
     - 粘贴 URL 抓取或直接粘贴参考文案入库（搬运并修复 SSRF 防护的 `deepseek-tools/fetch`，支持无 DeepSeek 时标准安全 HTTP 抓取 + HTML 正文提取）。
     - DeepSeek 联网搜索发现热点/对标（配置 DeepSeek Key 即可一键检索并勾选入库）。
   - **清晰筛选与收藏**：按关键词、来源、收藏态、低粉高赞筛选；发布日期与入库观察日分开展示。
2. **爆款拆解与角度提取（`engine/src/deconstruct/` + 集成在 `RadarPage` 抽屉）**：
   - 选中任意参考作品（或直接粘贴一段视频口播/文章）→ 点击「AI 爆款拆解」→ `pi` 输出结构化拆解报告（黄金前 3 秒钩子、叙事结构分段、情绪转折、金句与转化设计、局限与避坑），结果落库 `deconstruct_json`。
   - **提取角度**：从拆解结果或参考正文一键提取/手动编辑可复用角度（表达方法、适用受众、来源定位、个人备注），保存到 `angles` 表；支持一键「基于此角度新建项目」直接带入参考与拆解上下文进入创作室。
3. **创作室完整写作链路（`engine/src/writing/` + 升级 `StudioPage`）**：
   - **多切入角生成脚本**：在创作室一键生成 3 版不同切入角脚本（如「痛点反转 / 真实故事 / 干货清单」），自动注入当前项目的可选账号人设、私有语料、关联拆解与角度；三版全部落为 `versions/` 历史版本，流式呈现，支持并排切换预览与一键「应用到主稿」。
   - **去 AI 味质检与一键重写**：搬运增强版 `deai.ts` + 黑名单规则先扫描并高亮套话/公文词/AI 句式，点击「去 AI 味重写」由 `pi` 按账号口癖改写为自然口语，落新版本供对比应用。
   - **一键产出拍摄交付物**：基于当前主稿一键生成/更新：
     - `teleprompter.md`（适合提词器朗读的大字分段口播稿，自动标注停顿与重音，支持创作室内「提词器预览模式」）
     - `shot_list.md`（结构化分镜拍摄清单：景别、画面内容、对应台词、道具/环境提示、预计时长）
4. **Phase 2 副驾新增工具（5 个）**：
   - `search_references`、`import_reference_text`、`deconstruct_reference`、`generate_script_variants`、`deai_rewrite_script`、`generate_prep_docs`（按工具职责清晰命名）。

#### 2.3 Phase 2 验收门禁（DoD）
- `pnpm typecheck && pnpm lint && pnpm format:check && pnpm test && pnpm build` 全绿。
- 单测覆盖：CSV 含空粉丝数存 `null` 且二次导入幂等去重、SSRF 拦截 `127.0.0.1` / `169.254.169.254` / `[::ffff:7f00:1]` / `[::1]`、去 AI 味黑名单命中与重写版本保护（绝不覆盖未保存人工稿）。
- 端到端实测：导入参考数据 → AI 真实拆解 → 提取角度 → 一键建项目 → 真实生成 3 版脚本 → 人工修改一句 → 去 AI 味 → 生成提词稿与拍摄清单 → 打开项目文件夹验证 `script.md` / `versions/` / `teleprompter.md` / `shot_list.md` 全部可读落盘。

---

### Phase 3：语音转写（ASR）、字幕、封面配图、AI 剪辑导演与剪映草稿

#### 3.1 目标
彻底解放被旧版禁用的视频制作与素材能力，打通**实拍素材 → ASR 字幕 → 封面配图 → AI 语义重排 → 剪映草稿导出**。

#### 3.2 必须实现的功能清单

1. **项目媒体素材管理（`engine/src/media/` + `MediaEditPage`）**：
   - 通过主进程文件选择器导入视频/音频/图片到项目 `media/`（或按用户选择软关联记录路径并校验存在性）；若本机检测到 `ffprobe` 自动读取精确时长、分辨率与帧率（无 FFmpeg 时不报错，标注「未探测时长」并允许继续）。
2. **ASR 语音转写与字幕编辑（`engine/src/media/asr.ts` + `subtitle.ts`）**：
   - 支持 **DeepSeek 云端 ASR**（必须修复旧版大小写重复 `Content-Type` 头与空响应崩溃）与 **OpenAI Whisper 兼容接口**（用户可在设置页任选）。
   - 若本机有 `ffmpeg`，导入视频时自动抽取轻量单声道音频切片再送 ASR；无 `ffmpeg` 时直接支持音频文件转写或手动导入 `.srt` 字幕。
   - 产出毫秒级分段字幕并存入 `media_assets.asr_json` 与 `media/<name>.srt`；界面提供直观的时间轴字幕编辑器（可改错别字、合并/拆分片段、导出 `.srt`）。
3. **封面与配图生成（`engine/src/integrations/image-gen.ts`）**：
   - 统一封装 `pi-ai` `generateImages` + OpenAI 兼容 `/v1/images/generations` + Flux 兼容接口。
   - 在创作室与剪辑页均支持「AI 生成封面/配图」：根据当前脚本自动建议画面提示词，支持选择常见比例（竖屏 `3:4` / 横屏 `16:9` / 公众号 `2.35:1`），生成后保存为合法 PNG/JPG 到 `media/` 并可设为项目封面。
4. **AI 剪辑导演语义重排（`engine/src/media/edit-director.ts`）**：
   - 输入：实拍字幕时间轴 + 当前脚本（可选）+ 剪辑偏好（如「前置高潮钩子」「切掉卡壳废话气口」「目标时长 45–75 秒」）。
   - 由 `pi` 输出严格经 Zod 校验的 `edit_plan.json`（只允许引用真实存在的素材 ID 与合法时间范围 `[startMs, endMs]`，**防时间码幻觉校验器**：越界或倒置片段自动拦截并要求模型修正）。
   - 前端清晰呈现「剪辑导演重排轨道预览」：显示保留片段顺序、每段对应台词、删减原因、总预计时长，支持用户手动勾选/剔除或调整顺序。
5. **剪映专业版草稿导出（`engine/src/media/jianying.ts`）**：
   - 搬运并彻底修复旧 `render/src/jianying/`（**无任何禁用锁**，修复 `manifest.sources` 键名误当路径 bug）。
   - 一键生成完整标准剪映草稿目录（`draft_content.json` + `draft_meta_info.json` + 对应字幕轨与视频/音频片段时间轴）：
     - 始终输出一份到项目 `exports/jianying_<timestamp>/`；
     - 若设置页已配置本地剪映专业版草稿根目录，支持勾选「同时复制到本地剪映草稿目录」，导出后一键打开目录，打开剪映即可直接看到新草稿继续精修。
6. **Phase 3 副驾新增工具（4 个）**：
   - `transcribe_media`、`generate_cover_image`、`plan_video_edit`、`export_jianying_draft`。

#### 3.3 Phase 3 验收门禁（DoD）
- `pnpm typecheck && pnpm lint && pnpm format:check && pnpm test && pnpm build` 全绿。
- 单测覆盖：ASR 请求头不含重复 `Content-Type`、字幕 SRT 往返解析、`edit_plan.json` 防幻觉校验（拒绝超素材时长或 `endMs <= startMs` 的片段）、剪映草稿 JSON 结构完整性（每个 video/audio/text track 指向真实素材路径且微秒时间轴无负值）。
- 端到端实测：导入媒体/字幕 → 生成 `edit_plan.json` → 导出剪映草稿目录验证 JSON 有效 → 生成封面 PNG 落盘并前端正确预览。

---

### Phase 4：公众号排版发布、多平台导出包、数据复盘与最终交付

#### 4.1 目标
补全最后一公里分发与数据复盘闭环，完成全应用 E2E 回归与安装包验证。

#### 4.2 必须实现的功能清单

1. **公众号排版与发布工作台（`engine/src/publish/wechat.ts` + `PublishPage` 公众号标签页）**：
   - 选择任意项目主稿（或直接粘贴 Markdown）→ 内置 5 套极简现代排版主题（墨蓝商务 / 极简杂志 / 暖灰叙事 / 技术笔记 / 经典阅读）→ 生成微信兼容内联样式 HTML。
   - **安全实时预览**：在 `sandbox=""` 的 `iframe srcDoc` 中预览排版效果，搬运并加强 XSS 净化器（禁止 `<script>`、`<svg>`、`<iframe>`、`on*=` 事件、`javascript:` 协议、`srcdoc`），确保 Electron 生产 CSP 下内联样式预览正常工作。
   - **配套辅助**：一键让 `pi` 生成 6 组不同风格备选标题 + 摘要 + 2.35:1 封面图。
   - **一键交付**：
     - 零凭据可用：「复制富文本（直接粘贴进微信公众平台编辑器）」+「导出公众号 HTML/素材 ZIP 包」。
     - 配有公众号官方 `AppID` + `AppSecret`（走 `safeStorage` 加密存储）：一键推送到公众号官方草稿箱（**必须修复旧版正文图片用 alt 文本无扩展名上传必败的 bug**，且实现 `401/40001/42001` token 自动刷新重试）。
2. **多平台合规导出包（`engine/src/publish/export-pack.ts` + `PublishPage` 多平台标签页）**：
   - 选择项目与目标平台（抖音 / 微信视频号 / 小红书 / B 站 / YouTube），由 `pi` 按平台字数与调性自动适配标题、正文简介、话题标签与封面建议。
   - 一键打包导出到 `projects/<slug>/exports/<platform>_<timestamp>/`（含适配文案、封面、提词稿/拍摄清单、manifest 校验和），提供「一键复制文案」「打开导出目录」「标记为已发布（填发布链接）」按钮，严格遵守合规边界（不做模拟点击/绕过反爬）。
3. **数据复盘与经验回写（`engine/src/publish/review.ts` + `PublishPage` 复盘标签页）**：
   - 在已发布记录上录入 24h / 72h 真实表现数据（播放/阅读、点赞、收藏、评论、转发、涨粉）与个人备注。
   - 点击「AI 复盘分析」，由 `pi` 对比同账号历史记录与脚本结构生成复盘洞察，并给出可沉淀的 2–3 条实操规律；**由用户点击「写入账号手册」确认后**追加到对应账号的 `learned_notes` 与 `profile.md`。
4. **Phase 4 副驾新增工具（3 个）**：
   - `format_wechat_article`、`create_platform_export_pack`、`analyze_publish_review`。
5. **全量 E2E、打包与文档同步**：
   - Playwright Electron 端到端测试覆盖全部 7 个核心页面与主流程。
   - 验证 `pnpm --filter @mediadesk/desktop dist:dir`（Windows 打包目录生成成功且启动无白屏）。
   - 更新简洁清晰的根 `README.md`（仅描述 v4.0 真实架构与开发/运行步骤）。

#### 4.3 Phase 4 验收门禁（DoD）
- `pnpm typecheck && pnpm lint && pnpm format:check && pnpm test && pnpm build && pnpm e2e:desktop` 全绿。
- 运行第 8 节全仓反作弊静态自检脚本，全部检查项 `PASS`。
- 产出全量 7 页 `1440×900` 真实运行截图用于视觉复核。

---

## 8. 全仓反作弊静态自检脚本（PowerShell）与总 DoD

DeepSeek 在每个 Phase 完成提交前，**必须实际运行以下检查并贴出完整输出**（任一项非 0 即不得宣称完工）：

```powershell
# MediaDesk v4.0 反作弊与质量门禁自检脚本
$ErrorActionPreference = "Stop"

Write-Host "=== 1. 检查工作区包数量（仅允许 engine 与 desktop） ==="
$pkgs = (Get-ChildItem -Directory packages | Select-Object -ExpandProperty Name | Sort-Object)
if (($pkgs -join ",") -ne "desktop,engine") {
  throw "违背极简 2 包约束！当前 packages/: $($pkgs -join ', ')"
}

Write-Host "=== 2. 扫描类型逃逸与危险执行 ==="
$srcFiles = Get-ChildItem -Recurse -File packages/engine/src, packages/desktop/src -Include *.ts,*.tsx
$forbiddenPatterns = @(
  @{ Name = "as any"; Pattern = '\bas\s+any\b' },
  @{ Name = "@ts-ignore"; Pattern = '@ts-ignore' },
  @{ Name = "@ts-expect-error"; Pattern = '@ts-expect-error' },
  @{ Name = "shell: true"; Pattern = 'shell\s*:\s*true' },
  @{ Name = "execSync"; Pattern = '\bexecSync\s*\(' },
  @{ Name = "fixture/mock 生产残留"; Pattern = '(fixtureEngine|FixtureEngine|offlineDemo|mdesk_ping|待\s*PUB2|在\s*CLI\s*中|用\s*CLI\s*创建)' },
  @{ Name = "AI-Slop 样式违禁词"; Pattern = '(animate-pulse|linear-gradient\s*\([^)]*(purple|violet|#8b5cf6|#a855f7|#ec4899))' }
)
foreach ($rule in $forbiddenPatterns) {
  $hits = $srcFiles | Select-String -Pattern $rule.Pattern
  if ($hits) {
    $hits | ForEach-Object { Write-Host "$($_.Path):$($_.LineNumber): $($_.Line.Trim())" }
    throw "命中禁令规则：$($rule.Name)"
  }
}

Write-Host "=== 3. 检查渲染进程隔离（禁止直引 Node 或 @mediadesk/engine） ==="
$rendererFiles = Get-ChildItem -Recurse -File packages/desktop/src/renderer -Include *.ts,*.tsx
$rendererLeak = $rendererFiles | Select-String -Pattern 'from\s+[''"](node:|fs|path|child_process|electron|@mediadesk/engine)'
if ($rendererLeak) {
  $rendererLeak | ForEach-Object { Write-Host "$($_.Path):$($_.LineNumber): $($_.Line.Trim())" }
  throw "渲染进程越权导入主进程/Node 模块！"
}

Write-Host "=== 4. 自动化工程门禁 ==="
pnpm format:check
if ($LASTEXITCODE -ne 0) { throw "format:check 失败" }
pnpm typecheck
if ($LASTEXITCODE -ne 0) { throw "typecheck 失败" }
pnpm lint
if ($LASTEXITCODE -ne 0) { throw "lint 失败" }
pnpm test
if ($LASTEXITCODE -ne 0) { throw "test 失败" }
pnpm build
if ($LASTEXITCODE -ne 0) { throw "build 失败" }

Write-Host "=== ALL CHECKS PASSED ===" -ForegroundColor Green
```

---

## 9. 附录：可直接复制给 DeepSeek 的分阶段派工指令

### 派工提示词 — Phase 0 + Phase 1（首轮发送）

```text
请严格阅读并执行 `docs/REFACTOR_SPEC_v4.0.md` 中的全部红线约束（第 1–6 节、第 7 节 Phase 1 及第 8 节自检脚本）。

本轮只执行 **Phase 0（Git `legacy-v3` 留底、切出 `refactor/v4-pi-desktop` 分支并清空旧 18 包）+ Phase 1**，严禁提前实现 Phase 2–4 的假按钮或占位页。

核心硬要求：
1. 全仓仅允许 `packages/engine` 与 `packages/desktop` 两个包，彻底移除 CLI 与 `pi-extension`。
2. AI 底层必须真实接入 `@earendil-works/pi-ai@1.8.0`（`builtinModels` + `createProvider`）与 `@earendil-works/pi-agent-core@1.8.0`（`Agent`），先查阅 `node_modules/@earendil-works/pi-*/dist/*.d.ts` 核实导出签名再编码，严禁手写自定义 Chat Completions 包装替代 `pi-ai`。
3. 存储使用 `node:sqlite` + 透明本地项目文件夹（`script.md` + `versions/`），API Key 走 Electron `safeStorage` 加密，严禁明文落盘或返回完整 Key 给前端。
4. UI 严格按第 6 节浅色克制现代风（Linear / Notion / Craft）设计 Token 与三栏布局实现，左侧仅挂 Phase 1 已完工 4 页（工作台、创作室、账号与人设、设置），右侧实现真实流式 AI 编导副驾（带 5 个真实工具）。
5. 完成后必须运行第 8 节 PowerShell 全仓自检脚本 + Playwright 启动 Electron 实测并验证 `node:sqlite` 与页面渲染，贴出完整执行结果后再提交 1 个干净 commit。
```

### 派工提示词 — Phase 2

```text
基于 Phase 1 已通过验收的代码，严格按 `docs/REFACTOR_SPEC_v4.0.md` 第 7 节 **Phase 2** 执行，严守第 2 节全部红线（零 fixture 假数据、零假按钮、零强制死锁）。

本轮交付：
1. `packages/engine/src/{radar,deconstruct,writing,integrations}` + 侧边栏新增「选题与拆解」页面 + 升级「创作室」完整写作链路（3 版切入角脚本流式生成、增强版去 AI 味扫描与重写、提词稿 `teleprompter.md` 与拍摄清单 `shot_list.md` 生成）。
2. 参考 `git show legacy-v3:...` 按第 3.2 节搬运清单精选搬运 `deai.ts`、`deepseek-tools`（必修 IPv4-mapped IPv6 SSRF 绕过）与 CSV/JSON 导入逻辑（必修空指标存 `null`）。
3. 为 AI 副驾补齐 Phase 2 工具并同步注册上下文感知。
4. 完成后运行第 8 节 PowerShell 自检脚本与全部单测/E2E，贴出输出并提交 1 个干净 commit。
```

### 派工提示词 — Phase 3

```text
基于 Phase 2 已通过验收的代码，严格按 `docs/REFACTOR_SPEC_v4.0.md` 第 7 节 **Phase 3** 执行。

本轮交付：
1. `packages/engine/src/media/` + 侧边栏新增「剪辑与素材」页面：媒体登记与可选 `ffprobe` 探测、DeepSeek/Whisper 兼容 ASR 语音转写（必修重复 `Content-Type` 头）、时间轴字幕编辑与 `.srt` 导出、多比例 AI 封面/配图生成（接入 `pi-ai` `generateImages` + OpenAI 兼容/Flux）、AI 剪辑导演语义重排（带防时间码幻觉 Zod 校验器）、剪映专业版草稿一键导出（彻底解除旧禁用锁，必修 `manifest.sources` 路径 bug，无 FFmpeg 也可输出有效纯 JSON 草稿）。
2. 为 AI 副驾补齐 Phase 3 工具。
3. 完成后运行第 8 节 PowerShell 自检脚本与全部单测/E2E，贴出输出并提交 1 个干净 commit。
```

### 派工提示词 — Phase 4

```text
基于 Phase 3 已通过验收的代码，严格按 `docs/REFACTOR_SPEC_v4.0.md` 第 7 节 **Phase 4** 执行。

本轮交付：
1. `packages/engine/src/publish/` + 侧边栏新增「发布与复盘」页面：公众号 5 套克制主题排版 + sandboxed iframe 安全预览（补全 XSS 过滤）+ 复制富文本/导出 ZIP/官方 API 推草稿（必修 alt 文本图片上传失败与 401 token 刷新）；多平台合规导出包；发布数据录入 + AI 复盘分析 + 用户确认后回写账号 `profile.md`。
2. 为 AI 副驾补齐 Phase 4 工具。
3. 补全 7 个页面全链路 Playwright Electron E2E 测试、验证 `dist:dir` 打包可启动、更新简洁的 `README.md`，运行第 8 节 PowerShell 自检脚本并输出 7 页 `1440×900` 截图证据后提交 1 个干净 commit。
```
