# MediaDesk v6.0

去 Electron 的**本地编导工作台**：纯 Node 本地服务 + React 19 工作台 + 本机 Chrome/Edge 的 `--app` 独立桌面窗口，底层用 Node 内置 `WebSocket` 直连 Chromium CDP（零 `puppeteer` / `playwright` 运行时依赖、零原生 C++ 编译依赖）。

核心优先业务：**编导文案框架库**（8 套实战结构 + 拆解沉淀 + 填真实事实由 `pi` 生成 3 版脚本）与**对标账号全链路抓取及多账号横向对比分析**（专用 Chromium 低频保守采集 + 量化矩阵 + AI 赛道蓝海报告）。

全仓只有两个包：

| 包 | 职责 |
| :--- | :--- |
| `packages/server` | 纯 Node ≥22.5 本地引擎：`node:sqlite` Migration v1–v5、`pi` 1.8.0（API Key + OAuth）、Chromium CDP 驱动、HTTP/SSE 本地鉴权、`LocalSecretVault` AES-256-GCM、8 章拆解、文案框架、对标矩阵、资料抓取、8 源热点、麦田 7 平台管家与发布工程导出、本地 MCP |
| `packages/web` | React 19 + Vite + Tailwind v4：10 个编导核心页 + 账号人设 / 设置，浅色精雕 UI、SSE 流式副驾、人工接管横幅 |

> v5 Electron 版本保留在 `legacy-v5-electron` 标签；v6 分支为 `refactor/v6-chromium-director`。旧 v3.x 在 `legacy-v3`。

## 环境要求

- Node.js ≥ 22.5（开发机验证于 Node 24.11 / pnpm 12.26）
- pnpm 12
- 本机 Chrome / Edge / Chromium 任一（用于独立桌面窗与专用采集实例；未安装时服务仍可启动，仅 CDP 采集不可用）

FFmpeg / ffprobe、yt-dlp、剪映专业版草稿目录、SearXNG、飞书 Webhook 均为**可选**：
- 无 FFmpeg：仍可导入媒体、手动字幕、导出剪映草稿；无法首帧生成封面或 `faststart` 修复；
- 无 yt-dlp：分享链接解析仍走 Chromium 真实 DOM；逐字稿需手动导入音视频做 ASR；
- 无 SearXNG：资料搜索自动降级到 Chromium 搜索页 / DeepSeek Search；
- 未配置飞书：复盘仍生成并落库，只是不推送卡片。

## 快速开始

```bash
pnpm install
pnpm build
pnpm start            # 启动本地服务 + Chrome/Edge --app 独立桌面窗
```

Windows 也可双击 `scripts/start-mediadesk.bat`。

启动器行为：
1. 拉起 `packages/server/dist/main.js`，默认监听 `127.0.0.1:8790`；端口占用自动顺延到 `8799`；
2. 轮询 `/api/health` 就绪；
3. 用本机 Chrome/Edge 执行 `--app=http://127.0.0.1:<port>/?token=...` 打开无地址栏窗口；
4. 桌面窗 profile（`~/.mediadesk/chrome-app-profile`）与采集 profile（`~/.mediadesk/chrome-profile`）完全隔离；
5. 终端只打印访问地址，**不打印 webToken**。

首次访问通过 `?token=` 自动换取 `HttpOnly SameSite=Lax` Cookie；之后无需手动带口令。

## 安全与合规

- 服务默认只监听 `127.0.0.1`，未认证 `/api/*` 一律 `401`；`X-MediaDesk-Token` 或 `md_session` Cookie 使用常量时间比较。
- `LocalSecretVault`：AES-256-GCM + 每条随机 12 字节 IV；主密钥独立存放 `~/.mediadesk/.vault.key`（`0600`）；所有 API Key / 飞书 Webhook 加密保存在 `vault.enc.json`，**绝不写 SQLite 明文、绝不写日志、绝不回传明文**。
- 所有外部 URL（Chromium 跳转、HTTP、RSS、热榜、Webhook）先过 `assertSafeUrl`；拦截私网/回环/IPv6 内网与 IPv4-mapped IPv6。
- **绝不绕过登录/验证码**：专用 Chromium 遇到登录页、扫码、滑块、风控页立即抛 `NeedsHumanActionError`，前端顶部 `HumanActionBanner` 让用户本人处理；系统不会自动点击或破解。
- 国内平台发布只准备 `publish.json` 工程与合规导出包，**不静默代发**。
- 所有 CDP 采集走全局串行队列 + 平台冷却（默认 2500ms）+ 单次作品上限（默认 30，最高 100）。

## 功能地图（12 页）

| 分组 | 页面 | 关键能力 |
| :--- | :--- | :--- |
| 编导核心 | 文案框架库 | 8 套内置实战结构、CRUD/复制、从 8 章拆解一键沉淀、填真实事实由 `pi` 生成 3 版脚本 |
| 编导核心 | 对标账号分析 | CDP 抓公开主页、B 站公开 API、作品集合/概览/2× 爆款率、多号横向矩阵与 AI 蓝海报告 |
| 编导核心 | 视频深度拆解 | 口令/链接 CDP + ASR、8 章节报告、5 色节奏尺、一键沉淀框架 |
| 编导核心 | 短视频创作台 | 5 步画布：套框架/真实事实 → 改写去 AI 味 → 合规高亮 → 5 维雷达 → 定稿/提词器/分镜 |
| 热点与选题 | 全网自动热点 | 抖音/B站/微博/知乎/百度/36氪/GitHub/HN + 自定义 RSS，去重/排名变化/关键词打分/AI 借势 |
| 热点与选题 | 资料检索与素材 | SearXNG / Chromium 搜索 / DeepSeek Search、Readability 正文、1–5 条批量抓全文入库、选题分组 |
| 多模态图文 | 公众号与贴图 | 5 套公众号主题与微信官方草稿、3:4 小绿书 5 套模板、CDP 导出真 `1080×1440` PNG |
| 多模态图文 | 剪辑与剪映 | 素材导入、ASR/字幕、封面生图、AI 剪辑导演、剪映专业版草稿导出 |
| 渠道复盘 | 渠道总览与复盘 | 全渠道粉丝/7-14-30 趋势、7 平台登录矩阵、1/3/7 天同龄复盘与周报 |
| 渠道复盘 | 平台登录与发布 | 7 平台免 OAuth 登录体检、弹专用 Chrome 扫码登录、粉丝/作品采集、`publish.json` + `faststart` 检查修复、飞书 |
| 底座 | 账号人设 | 账号模式/角色/受众/语气/口头禅/禁忌词/profile.md |
| 底座 | 设置 | 模型 Key/OAuth、自定义端点、专用 Chrome/CDP、搜索后端、ASR/FFmpeg/yt-dlp、MCP |

`Ctrl+L` 打开右侧 AI 编导副驾（SSE 流式，工具调用可视化）。

## 常用脚本

```bash
pnpm dev              # build + 启动器
pnpm build            # tsc server + vite web
pnpm typecheck        # 两个包类型检查
pnpm lint             # ESLint（0 any / 0 ts-ignore / 0 shell:true / 0 execSync）
pnpm test             # Vitest 单测（包内）
pnpm exec playwright test   # 12 条真实浏览器 E2E
pnpm format:check
powershell -File scripts/gate-v6.ps1   # 第 12.1 节反作弊总门禁
```

## 目录速览

```text
packages/server/src/
  browser/      chromium 探测、CDP 驱动、1080×1440 卡片截图
  frameworks/   文案框架 schema + 8 套内置 + CRUD/沉淀/3 版生成
  benchmark/    公开主页采集、DOM 解析、量化矩阵、AI 蓝海报告
  resolver/     CDP 分享链接解析 + yt-dlp/ASR 逐字稿
  research/     Readability、多引擎搜索、真实 DOM 抓取
  hotspot/      8 源适配器、解析器、调度器、赛道打分、AI 选题
  maitian/      7 平台体检/采集/同龄复盘/飞书/publish.json+faststart
  http/         领域 REST 路由（每文件 ≤260 行）与 SSE
packages/web/src/
  pages/        12 个页面（编导优先）
  components/   Layout/CopilotDrawer/HumanActionBanner/FrameworkComposer…
```

## 证据与验收

- 单测：`packages/server/test/`（vault、CDP 协议/回环/人工接管/串行队列、HTTP 鉴权、框架、对标、Readability、搜索、热点、publish schema、faststart、同龄复盘、飞书脱敏等）。
- E2E：`e2e/`；`docs/evidence/v6.0/` 下 12 页 `1440×900` 截图与外壳截图。
- CDP 真实导出的 `1080×1440` PNG 由 `Page.captureScreenshot` 生成并在测试中校验 PNG 签名与 IHDR 宽高。

## 说明

- 本仓库不包含任何真实 API Key、账号 Cookie、平台私钥或抓取缓存。
- 缺失指标一律存 `NULL` 并显示 `—`，不填 `0`；没有登录/权限时返回结构化 `needs_human_action`。
- 平台公开页面结构变化会导致采集失败：系统只标记该源/该平台 `last_error`，其余功能继续可用；可改用 CSV 补录或手动编辑档案。