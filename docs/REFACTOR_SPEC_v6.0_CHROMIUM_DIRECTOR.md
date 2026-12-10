# MediaDesk v6.0 架构重构与编导工作台终极执行规范（去 Electron · Chromium CDP 内核 · 麦田链路融合 · DeepSeek 派工版）

> **文档性质**：本规范是 MediaDesk v6.0 架构级重构的**唯一执行真相源**。
> **核心战略转变**：彻底舍弃 Electron，全面转向 **纯 Node.js（≥22.5）本地引擎服务 + React 现代 Web 工作台 + 本机 Chrome/Chromium `--app` 独立桌面窗 + 复刻 `CzzzzzzJ/mdldm-maitian`（麦田）原生 WebSocket CDP 专用浏览器链路**；并按业务优先级**首先跑通编导核心大脑（编导文案框架库 + 对标账号抓取与横向对比分析）**，随后依次打通社交分享链接解析、Web Fetch/Search 资料抓取、开源多源自动热点引擎、以及复刻麦田的 7 平台免 OAuth 登录体检/采数/复盘与 `publish.json` 导出。

---

## 目录

1. [重构背景、7 大痛点逐一解法与产品全景](#1-重构背景7-大痛点逐一解法与产品全景)
2. [不可突破的红线与反作弊/安全/合规硬约束](#2-不可突破的红线与反作弊安全合规硬约束)
3. [Phase 0：去 Electron 归档与极简 2 包目标架构（`packages/server` + `packages/web`）](#3-phase-0去-electron-归档与极简-2-包目标架构packagesserver--packagesweb)
4. [核心底座：复刻麦田的原生 WebSocket Chromium CDP 引擎与本地加密库](#4-核心底座复刻麦田的原生-websocket-chromium-cdp-引擎与本地加密库)
5. [第一优先级（需求 7）：编导文案框架库 + 对标账号抓取与多账号横向对比分析](#5-第一优先级需求-7编导文案框架库--对标账号抓取与多账号横向对比分析)
6. [需求 1 & 2：基于 Chromium CDP 的社交分享链接解析与 Web Search/Fetch 资料引擎](#6-需求-1--2基于-chromium-cdp-的社交分享链接解析与-web-searchfetch-资料引擎)
7. [需求 4：开源思路自研多源自动热点引擎与赛道打分](#7-需求-4开源思路自研多源自动热点引擎与赛道打分)
8. [需求 3 & 5：复刻麦田 7 平台免 OAuth 管家、本人采数、1/3/7 天复盘与 `publish.json` 导出](#8-需求-3--5复刻麦田-7-平台免-oauth-管家本人采数137-天复盘与-publishjson-导出)
9. [SQLite Migration v4 完整 DDL 与统一 HTTP / SSE 接口契约](#9-sqlite-migration-v4-完整-ddl-与统一-http--sse-接口契约)
10. [UI 信息架构重组（编导优先 10 大页面）与视觉规范](#10-ui-信息架构重组编导优先-10-大页面与视觉规范)
11. [分波次执行路线图与每波验收门禁（Wave 0 → Wave 5）](#11-分波次执行路线图与每波验收门禁wave-0--wave-5)
12. [终极 PowerShell 反作弊自检脚本与 DeepSeek 派工提示词](#12-终极-powershell-反作弊自检脚本与-deepseek-派工提示词)

---

## 1. 重构背景、7 大痛点逐一解法与产品全景

| 序号 | 用户痛点 / 目标 | v6.0 架构级彻底解法（零妥协） | 交付波次 |
| :---: | :--- | :--- | :---: |
| **#7（最高优先）** | **实现编导主要功能：文案框架 + 对标账号数据抓取与分析** | ① 打造「编导文案框架库」（内置 8 套实战结构公式 + 从爆款拆解一键沉淀 + 选框架填真实事实后由 `pi` 按人设成稿）；② 打造「对标账号全链路抓取与多账号横向对比分析」（专用 Chromium CDP 低频读取公开主页作品，实时算中位数/≥2×爆款率/发片频率/标题公式 + 多号横向对比找赛道蓝海切入点）。 | **Wave 1** |
| **#6** | **换成 Chromium 内核，舍弃 Electron** | 彻底移除 `electron` / `electron-vite` / `electron-builder`；改为 `packages/server`（纯 Node HTTP/SSE 服务 + `node:sqlite` + 原生 WebSocket CDP 驱动本机 Chrome/Edge/Chromium）+ `packages/web`（React 19 + Vite）；启动脚本自动用 `chrome --app=http://127.0.0.1:8790` 打开无地址栏独立桌面窗口，同时原生复用同一个 Chromium 做采集、渲染与 `1080×1440` PNG 截屏导出。 | **Wave 0** |
| **#1** | **社交平台分享链接解析 → 复刻麦田链路** | 保留口令清洗与 B站/YouTube/公众号官方直解，**新增专用 Chromium CDP 真实页面解析作为主力**：真实浏览器跟随 302 短链并渲染完整 SPA 页面，提取真实标题/作者/赞藏评转/封面/评论，叠加 `yt-dlp`+ASR 提取真实逐字稿。 | **Wave 2** |
| **#2** | **Web Fetch / Search 抓不到资料 → 复刻麦田链路** | 废除遇动态页就失效的裸 `fetch()` 抓取，改用 **专用 Chromium CDP 真实 DOM 渲染 + 正文 Readability 提取器**；搜索升级为多源真搜索（开源自托管 SearXNG 优先 + Chromium 真实搜索页渲染 + 可选 DeepSeek/Tavily Search），自动抓取前 N 条正文喂给 `pi` 编导。 | **Wave 2** |
| **#4** | **自动获取热点信息 → 优先开源或自研引擎** | 借鉴开源 **DailyHotApi / TrendRadar** 公开热榜接口结构，自研纯 Node 零重依赖 8 源热点调度引擎（抖音热榜/B站热门/微博热搜/知乎热榜/百度热搜/36氪/GitHub Trending/HackerNews + 自定义 RSS），定时落 SQLite 并按账号赛道关键词自动打分推荐借势选题。 | **Wave 3** |
| **#3 & #5** | **各渠道后台管理免 OAuth 回调 + 数据抓取优先复刻麦田** | 彻底告别痛苦且国内平台不开放的 OAuth 回调，**完整复刻麦田 `chrome-shim` + `login/doctor` + `followers` + `account-{douyin,xhs,bilibili}` 链路**：用户本人在隔离资料目录的专用 Chrome 扫码登录一次 → 系统定期体检登录态、低频只读采集本人 7 平台粉丝与作品流量 → 生成第 1/3/7 天同龄复盘与周报 + 飞书通知 + 兼容导出麦田 `publish.json` 工程目录。 | **Wave 4** |

---

## 2. 不可突破的红线与反作弊/安全/合规硬约束

> **执行合同**：DeepSeek 在任意 Wave 违反以下任意一条，该 Wave **直接判失败并必须原地返工**。

### 2.1 彻底去 Electron 与极简 2 包红线
1. **彻底清除 Electron**：重构后全仓库 `package.json`、`src/` 中**严禁**残留 `electron`、`electron-vite`、`electron-builder`、`ipcMain`、`ipcRenderer`、`contextBridge`、`safeStorage`、`BrowserWindow` 引用。
2. **严格 2 包单仓**：`packages/` 下只允许存在 `server` 与 `web` 两个目录（禁止新增第 3 包，禁止恢复 `cli` 或 `pi-extension`）。
3. **零原生 C++ 编译依赖与零重型浏览器依赖**：严禁引入 `better-sqlite3`、`canvas`、`sharp`、`puppeteer`、`playwright`（作为生产运行依赖；`@playwright/test` 仅允许作为 `devDependencies` 用于自动化 E2E 验收！）。数据库使用 Node 22.5+/24 内置 `node:sqlite`；Chromium 操控完全复刻麦田采用 **Node 内置 `WebSocket` 直连 CDP（0 运行时依赖）**！

### 2.2 合规与防风控红线（严格借鉴麦田工程纪律）
1. **严禁绕过登录、验证码、滑块或人机验证**：
   - 专用 Chromium 执行任何平台采集、解析或搜索任务时，一旦检测到登录页、扫码提示、滑块验证码、风控拦截页或异常跳转，**必须立即停止当前任务**，返回结构化状态 `status: 'needs_human_action'`，提供按钮把专用 Chrome 窗口切到前台，交由用户本人手动完成登录或验证后再继续！**严禁编写任何自动破解/点击/绕过验证码的代码**。
2. **国内平台发布坚守「只准备不代点最终发布」**：
   - 发布链路仅负责生成校验完备的麦田兼容 `publish.json` 工程目录（含 `ffprobe` faststart 检查）与多平台合规导出包，不做无授权静默代发。
3. **低频保守串行队列防风控**：
   - `ChromiumCdpDriver` 内部必须维护全局串行任务队列（同一时间只操作 1 个采集标签页）+ 平台级最小请求间隔（默认 ≥ 2500ms）+ 单次翻页/滚动上限保护（对标账号单次默认抓最近 30 条，上限可配 ≤ 100 条），小红书严格遵循麦田原则「仅读取已渲染 DOM，不私调内部签名接口」。

### 2.3 安全、隐私与反偷懒红线
1. **本机回环安全鉴权**：
   - `packages/server` 默认严格监听 `127.0.0.1`（默认端口 `8790`，严禁默认绑定 `0.0.0.0`）。
   - 启动时自动生成高熵本地访问口令 `webToken`（持久化在 `~/.mediadesk/server-secret.json`，文件权限 `0600`），所有 `/api/*` 与 `/mcp` 请求强校验 `X-MediaDesk-Token` 或 `HttpOnly SameSite=Lax` Session Cookie（使用 `crypto.timingSafeEqual`），未认证一律 `401`。
   - CDP 调试端口连接前必须复刻麦田校验逻辑：严格校验 `webSocketDebuggerUrl` 为 `ws://127.0.0.1:<port>/devtools/browser/...` 或 `ws://localhost:<port>/...`，拒绝任意非回环地址。
2. **零明文密钥与全路径 SSRF 拦截**：
   - 替代 Electron `safeStorage`：实现纯 Node `LocalSecretVault`（`packages/server/src/infra/secret-vault.ts`），使用 `AES-256-GCM` + 每条随机 12 字节 IV 加密存储所有 API Key（DeepSeek/Gemini/OpenRouter/自定义厂商/微信 AppSecret/飞书 Webhook/MCP Token）到 `~/.mediadesk/vault.enc.json`（主密钥存于同级 `0600` 权限 `.vault.key` 文件，绝不进 git、绝不写 SQLite 明文、绝不进日志、绝不回传完整明文给前端）。
   - 所有外部 URL 访问（Chromium 跳转前、`fetch`、RSS、热榜、图片下载）必须经过 `assertSafeExternalUrl`（拦截 IPv4 私网/回环、IPv6 `::1`/`fc00::/7`/`fe80::/10`、IPv4-mapped IPv6 `[::ffff:7f00:1]`）。
3. **零假数据 / 零假按钮 / 零类型逃逸**：
   - 严禁生产路径存在 `fixtureEngine`、`mockResponse`、硬编码假对标博主/假热点/假粉丝数；缺失指标严格存 `NULL` 并显示 `—`（绝不填 `0`）；仅「文案框架库」允许幂等预置 8 套真实行业结构模板（属产品内置方法论模板而非假数据）。
   - 全仓 `0` 处 `as any` / `@ts-ignore` / `@ts-expect-error` / `shell: true` / `execSync` / `eval` / `new Function`。
   - 保留 `pi` 1.8.0（`@earendil-works/pi-ai@1.8.0` + `@earendil-works/pi-agent-core@1.8.0`）作为唯一真实 LLM 与流式副驾大脑（包含 API Key 与 `models.login(providerId, 'oauth', ...)` 原生 OAuth 订阅登录）。

---

## 3. Phase 0：去 Electron 归档与极简 2 包目标架构（`packages/server` + `packages/web`）

### 3.1 Git 留底与清理操作（Wave 0 第一步）
```powershell
git status
git tag -f legacy-v5-electron HEAD
git checkout -b refactor/v6-chromium-director
```
- **迁移策略（复用精华，零重复旧代码）**：
  - 将 `packages/engine` 原地重命名/演进为 `packages/server`（`@mediadesk/server`），**100% 复用** v5 已通过测试的 `pi/`、`storage/`、`accounts/`、`projects/`、`deconstruct/`、`writing/`、`media/`、`cards/`、`publish/`、`mcp/`、`infra/`，再新增 `http/`、`browser/`、`frameworks/`、`benchmark/`、`hotspot/`、`research/`、`maitian/`。
  - 将 `packages/desktop/src/renderer` 与 `shared/types.ts` 演进为 `packages/web`（`@mediadesk/web`），**彻底删除** `packages/desktop`（连同 `electron`、`electron-vite`、`electron-builder`、Electron 主进程与 preload）以及 v4 遗留的 3 个重复旧页面（`WorkspacePage.tsx`、`StudioPage.tsx`、`RadarPage.tsx`）。

### 3.2 目标目录结构

```text
mediadesk/
├── package.json                          # scripts: dev / start / build / typecheck / lint / format:check / test / e2e
├── pnpm-workspace.yaml                   # 仅包含 packages/server 与 packages/web
├── scripts/
│   ├── launch-app.mjs                    # 一键启动：拉起 server + 自动用本机 Chrome/Edge --app=http://127.0.0.1:8790 打开独立桌面窗
│   └── start-mediadesk.bat               # Windows 双击启动器
└── packages/
    ├── server/                           # @mediadesk/server（纯 Node ≥22.5，零 Electron 依赖）
    │   └── src/
    │       ├── main.ts                   # 服务启动入口（HTTP + SSE + 静态托管 packages/web/dist + 后台定时调度）
    │       ├── index.ts                  # MediaDeskServer 门面
    │       ├── infra/                    # errors, logger, atomic-write, path-guard, ssrf, zip, secret-vault(AES-256-GCM)
    │       ├── browser/
    │       │   ├── chrome-detect.ts      # Windows/macOS/Linux 自动探测 Chrome / Edge / Chromium 可执行路径
    │       │   ├── cdp-driver.ts         # 复刻麦田：原生 WebSocket CDP 客户端、隔离 profile、串行队列、withTab、evaluate、screenshot、needs_human_action
    │       │   └── card-renderer.ts      # 用 CDP 离屏标签页 Page.captureScreenshot 批量导出 1080×1440 高清 PNG
    │       ├── pi/                       # 沿用 pi-ai@1.8.0 + pi-agent-core@1.8.0（含 OAuth + 结构化 JSON 修复 + 流式副驾）
    │       ├── storage/                  # node:sqlite（Migration v1..v4）+ 透明项目文件夹 workspace.ts
    │       ├── frameworks/               # [需求7 P0] 编导文案框架库 + 8 套内置实战框架 + 套框架生成服务
    │       ├── benchmark/                # [需求7 P0] 对标账号 CDP 低频抓取 + 指标统计 + 多账号横向对比与蓝海报告
    │       ├── deconstruct/              # 8 章节视频深度拆解 + 评论区 AI 分析 + 一键沉淀框架
    │       ├── writing/                  # 短视频 5 步工作流（套框架写稿/去AI味/合规高亮/5维爆款打分/提词与分镜）
    │       ├── resolver/                 # [需求1] 复刻麦田 Chromium CDP 分享链接/口令解析 + 官方直解 + yt-dlp/ASR
    │       ├── research/                 # [需求2] 复刻麦田 Chromium CDP 真实 DOM 正文抓取 + 多引擎搜索 / SearXNG
    │       ├── hotspot/                  # [需求4] 自研 8 源公开热榜聚合引擎 + 定时调度 + 赛道相关度打分
    │       ├── maitian/                  # [需求3&5] 复刻麦田：7 平台登录体检/弹窗扫码 + 粉丝/作品采集 + 1/3/7 天同龄复盘/周报 + 飞书通知 + publish.json 导出
    │       ├── media/                    # 沿用：ffprobe/faststart、ASR、字幕、封面生图、AI 剪辑导演、剪映草稿
    │       ├── cards/                    # 沿用：3:4 小绿书 5 套写死模板 + Obsidian 导出
    │       ├── publish/                  # 沿用：公众号 5 主题安全预览与官方 API、多平台导出包
    │       ├── mcp/                      # 沿用：可选本地 127.0.0.1 Streamable HTTP MCP Server
    │       └── http/                     # 纯 Node node:http 路由（按领域分文件，每文件 ≤260 行）+ SSE 流式通道
    └── web/                              # @mediadesk/web（React 19 + Vite + Tailwind v4，纯前端）
        └── src/
            ├── shared/types.ts           # 前后端共享 DTO 类型
            ├── lib/api.ts                # 统一 HTTP fetch + SSE EventSource 客户端（自动携带本地 Token/Cookie）
            ├── styles/{tokens,app}.css   # 沿用 v5.0 竞品级高级浅色视觉体系
            ├── components/               # Layout(4分组侧栏)、Topbar、PageHeader、CopilotDrawer(SSE流式)、Icons、TrendChart、TeleprompterModal、HumanActionBanner
            └── pages/                    # 10 大编导优先核心页 + AccountsPage + SettingsPage
```

---

## 4. 核心底座：复刻麦田的原生 WebSocket Chromium CDP 引擎与本地加密库

### 4.1 `ChromiumCdpDriver` 精确规格（`packages/server/src/browser/cdp-driver.ts`）

直接借鉴 `mdldm-maitian/src/chrome-shim.mjs` + `src/driver.mjs`，使用 TypeScript 强类型重构（零 `puppeteer`/`playwright` 运行时依赖）：

1. **浏览器自动探测（`chrome-detect.ts`）**：
   - Windows 探测顺序：用户手动配置路径 → `Google Chrome`（`ProgramFiles` / `ProgramFiles(x86)` / `LOCALAPPDATA`）→ `Microsoft Edge`（同样内置完整 Chromium 与 CDP！）→ `Chromium`；
   - macOS 探测 `/Applications/Google Chrome.app/...` 与 `Microsoft Edge.app`。
   - 检测结果在设置页清晰展示，支持手动选择可执行文件路径与「一键体检专用浏览器」。
2. **隔离实例与安全启动**：
   - 专用资料目录默认 `~/.mediadesk/chrome-profile`（与用户日常浏览器彻底隔离，不抢占日常登录态），调试端口默认 `127.0.0.1:9333`（可在设置页修改）；
   - 启动参数：`--user-data-dir=<profile>`、`--remote-debugging-port=<port>`、`--remote-debugging-address=127.0.0.1`、`--no-first-run`、`--no-default-browser-check`、`--disable-backgrounding-occluded-windows`、`--disable-renderer-backgrounding`、`--window-size=1440,960`。
   - 连接前请求 `http://127.0.0.1:<port>/json/version`（2s 超时，`redirect: 'error'`），**严格校验** `webSocketDebuggerUrl` 的协议为 `ws:`、主机为 `127.0.0.1`/`localhost`/`[::1]`、端口严格匹配、路径以 `/devtools/browser/` 开头，再用 Node 内置 `globalThis.WebSocket` 建立持久连接。
3. **核心方法契约**：
   - `ensureBrowser({ foreground?: boolean }): Promise<BrowserStatus>`：复用已运行的专用 Chrome 或冷启动；`foreground: true` 时激活窗口到前台供用户手动扫码登录或过验证码。
   - `openVisibleTab(url: string): Promise<{ tabId: string }>`：在前台打开可见标签页（用于「去登录」某平台后台或人工接管），**不自动关闭**。
   - `withTab<T>(url: string, fn: (tab: CdpTab) => Promise<T>, opts?: { waitMs?: number; timeoutMs?: number; rateLimitKey?: string }): Promise<T>`：
     - 进入全局串行队列 + 执行平台冷却等待（默认 `minIntervalMs = 2500`）；
     - 创建标签页导航前必须经 `assertSafeExternalUrl(url)` 校验（仅允许 `http:`/`https:` 或受控 `data:text/html` 仅限内部卡片渲染器）；
     - 注入统一的 `Page.javascriptDialogOpening` 自动关闭阻塞弹窗（复刻麦田防「离开此网站？」卡死）；
     - 提供 `tab.evaluate<R>(expr)`、`tab.waitFor(predicateExpr, timeoutMs)`、`tab.scrollContainer(selector?)`、`tab.captureScreenshot({ width, height, format })`、`tab.currentUrl()`；
     - `finally` 必定执行 `Target.closeTarget` 清理临时标签页，防止僵尸标签泄漏内存。
   - **人工接管检测器（`detectHumanGate(tab)` — 严禁绕过！）**：
     - 统一检测常见登录拦截（URL 含 `/login` / `passport` / `sso` 或正文出现 `扫码登录 / 手机号登录 / 请先登录 / 验证码 / 安全验证 / 请完成验证 / verify you are human`）；
     - 一旦命中立即抛出 `NeedsHumanActionError({ platform, url, reason })`（HTTP 状态返回 `{ ok: true, data: { status: 'needs_human_action', platform, url, reason } }`），前端顶部弹出清晰的「需要你手动处理：打开专用 Chrome 窗口完成登录/验证，完成后点击重试」提示条！

### 4.2 独立桌面窗口启动器（`scripts/launch-app.mjs`）
- 启动 `packages/server` 监听 `http://127.0.0.1:<port>`（默认 `8790`，若被占用自动顺延至 `8799` 并记录实际端口）；
- 轮询 `/api/health` 就绪后，调用探测到的 Chrome/Edge 启动独立无地址栏应用窗口：`spawn(chromeBin, ['--app=http://127.0.0.1:8790/?token=' + webToken, '--user-data-dir=' + appWindowProfile, '--window-size=1440,900'], { detached: true, stdio: 'ignore' })`（注意：`appWindowProfile` 独立于采集用的 `chrome-profile`，避免主窗口关闭影响后台采集进程！）；
- 同时在终端打印 `MediaDesk 已启动：http://127.0.0.1:8790`（不打印 token 明文到日志，首次打开自动种 `HttpOnly` Cookie 记住当前设备）。

---

## 5. 第一优先级（需求 7）：编导文案框架库 + 对标账号抓取与多账号横向对比分析

> **业务核心**：编导真正每天高频使用的是「**好用的叙事结构公式（文案框架）**」+「**看清同赛道对手怎么打（对标账号抓数与横向对比）**」+「**把真实事实填进框架快速产出能拍的稿子**」。这两大模块必须在 **Wave 1 最先完整跑通**！

### 5.1 编导文案框架库（`packages/server/src/frameworks/` + `FrameworksPage.tsx`）

#### 5.1.1 数据结构（严格 Zod 契约）
```ts
export const FrameworkSlotSchema = z.object({
  stepNo: z.number().int().positive(),
  name: z.string().min(1),                  // 如 '3秒反差钩子'
  pct: z.number().int().min(5).max(60),     // 时长占比（合计 100）
  roleTag: z.enum(['hook', 'pain', 'proof', 'method', 'turn', 'cta']),
  formula: z.string().min(4),               // 含 {槽位} 的可复用句式模板
  writingTips: z.string(),                  // 编导写作要点与避坑
  exampleSnippet: z.string(),               // 简短示例
});

export const CopyFrameworkSchema = z.object({
  id: z.string(),
  name: z.string().min(2),
  category: z.enum([
    'pain_reversal',   // 痛点反转
    'case_demo',       // 案例实操
    'checklist',       // 清单盘点
    'story_empathy',   // 故事共鸣
    'opinion_debate',  // 观点争议
    'store_local',     // 门店/同城引流
    'compare_review',  // 对比测评
    'long_article',    // 公众号深度长文
  ]),
  summary: z.string(),
  platformFit: z.array(z.string()).min(1),  // ['douyin','xiaohongshu','bilibili','channels','wechat']
  targetDurationSec: z.number().int().positive(),
  slots: z.array(FrameworkSlotSchema).min(3).max(7),
  requiredFacts: z.array(z.object({         // 套框架写稿前引导编导填写的真实事实槽位！
    key: z.string(),
    label: z.string(),                      // 如 '真实案例/具体数字'
    placeholder: z.string(),
    required: z.boolean(),
  })).min(2),
  constraints: z.array(z.string()),         // 硬约束（如：每8秒给一次视觉变化）
  isBuiltin: z.boolean(),
  sourceRefId: z.string().nullable(),       // 从哪条爆款拆解沉淀而来
  usageCount: z.number().int().nonnegative(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
```

#### 5.1.2 必须内置的 8 套开箱即用实战框架（`frameworks/builtins.ts`，建库时幂等种入，支持复制/修改）
1. **反差痛点 + 单案例实操法**（60–90s：反差痛点 15% → 解法承诺 15% → 单任务全程演示 40% → 边界与避坑 15% → 行动收口 15%）
2. **3 秒反常识结论 + 3 步干货清单法**（45–65s：反常识钩子 15% → 常见误区 15% → 三步实操清单 50% → 收藏互动 20%）
3. **真实踩坑故事 + 底层逻辑反转法**（60–90s：结果倒叙钩子 15% → 踩坑经过 30% → 关键转折发现 25% → 可复用原则 20% → 提问共鸣 10%）
4. **老板第一视角 + 门店真实场景转化法**（40–70s：现场冲突/提问钩子 15% → 实拍证据/操作细节 45% → 拒绝套路说明 20% → 同城定位/福利钩子 20%）
5. **高热争议观点 + 证据拆解站队法**（50–80s：鲜明立场 15% → 反方质疑 20% → 两条硬核论据 45% → 抛出二选一讨论 20%）
6. **横向对比测评 + 可验证结果演示法**（60–100s：花钱/踩坑前提 15% → 统一测试标准 15% → 逐项实测对比 45% → 适用人群结论 25%）
7. **热点借势 + 普通人行动清单法**（45–75s：热点事件一句话定性 15% → 为什么跟普通人有关 25% → 立刻能做的 3 件事 45% → 关注追更 15%）
8. **公众号深度长文四段式**（1500–2500 字：现象切入 15% → 底层根因拆解 30% → 可落地方法论 35% → 真实案例与检查清单 20%）

#### 5.1.3 核心业务逻辑闭环
- **沉淀入口**：在「视频深度拆解」报告第 6 章点击 **「沉淀为文案框架」** → 自动将 `fillBlankTemplate` + `stages` 转换为一条新 `copy_frameworks` 持久化入库并关联 `source_ref_id`。
- **套框架写稿闭环（`writing/service.ts` 新增 `generateFromFramework`）**：
  - 编导在「文案框架库」点某框架的 **「用此框架写稿 →」**（或在短视频创作台第 1 步选框架）→ 弹出或展开该框架的 **`requiredFacts` 事实填报区**（让编导填入自己的真实案例、具体数字、产品名或观点，绝不让 AI 空转瞎编！）→ 选可选账号人设 → 点击「按框架生成 3 版脚本」→ `pi` 严格按框架 `slots` 占比与公式生成 3 个不同切入角的完整分段口播稿，自动落盘 `script.md` + `versions/`，无缝进入后续去 AI 味、合规高亮修复、5 维爆款打分雷达、全屏提词器、分镜清单、3:4 贴图与剪映草稿！

### 5.2 对标账号全链路抓取与多账号横向对比分析（`packages/server/src/benchmark/` + `TrackedCreatorsPage.tsx`）

1. **多平台公开主页采集器（`benchmark/collectors.ts`，复刻麦田 CDP 保守哲学）**：
   - **B站 UP 主**：优先调免登录公开 API `api.bilibili.com/x/web-interface/card?mid=<uid>` + 专用 Chromium CDP 打开 `https://space.bilibili.com/<uid>/video` 读取近期作品列表（标题、BV 号、封面、播放、发布时间、时长）；
   - **抖音对标号**：专用 Chromium CDP 打开规范用户主页 `https://www.douyin.com/user/<sec_uid>`（或口令 302 还原后的主页），低频滚动 2–4 屏读取已渲染的昵称、抖音号、简介、IP、粉丝数、获赞总数及近期作品卡片（标题、作品 URL、点赞、发布时间）；遇登录墙/滑块立即停并返回 `needs_human_action`；
   - **小红书对标号**：专用 Chromium CDP 打开 `https://www.xiaohongshu.com/user/profile/<uid>`，严格遵守麦田保守原则「仅读已渲染 DOM，低频滚动最多 3 屏」，提取昵称、简介、粉丝/获赞与收藏、近期笔记标题/链接/赞数；遇登录墙立即返回 `needs_human_action`；
   - **YouTube 频道**：优先 YouTube Data API v3（若已配 Key）或 `yt-dlp --flat-playlist --dump-json` 或专用 Chromium 打开频道 `/videos` 读取近期作品；
   - **保底与补录**：保留 CSV 导入该博主作品表与手动编辑档案，绝不因某平台临时验证而卡死整个分析功能。
2. **单账号量化分析（确定性数学计算，0 虚构）**：
   - 复用并增强 v5.0 确定性公式：近 30 天发片数、平均更新间隔（天）、点赞/收藏/评论/分享中位数、`≥2×中位数` 爆款数与爆款率（`hits / total * 100%`）、评论点赞比、发布星期/时段分布统计；缺失指标严守 `null` 显示 `—`。
3. **全新核心能力：「多对标号横向对比矩阵 & 赛道蓝海分析」（`benchmark/compare.ts`）**：
   - 用户勾选 2–5 个对标账号（可跨平台或同平台）点击 **「横向对比分析」**：
     - **上半区（确定性量化对比表）**：按账号并排展示：平台 / 粉丝体量 / 入库样本数 / 月更频率 / 点赞中位数 / 爆款率（`≥2×中位数`）/ 评赞比 / Top 1 爆款标题；每列最高值高亮绿标。
     - **下半区（`pi` 深度横向编导诊断，严格 Zod 校验并存 `benchmark_comparisons` 表）**：
       - `commonPatterns`：该赛道共性爆款规律（标题结构、钩子模式、内容形式）；
       - `eachCreatorEdge`：每个对标号的独特护城河与可抄/不可抄点；
       - `blueOceanGaps`：赛道尚未被满足的 3–5 个内容空白与差异化切口；
       - `actionableTopics`：结合当前可选我方账号人设给出的 **5 个可直接开拍的差异化选题**（每条带推荐标题、推荐切入角、**自动匹配最合适的一套本地文案框架 ID**），支持一键「加入我的选题」或「套推荐框架直接开写」！

---

## 6. 需求 1 & 2：基于 Chromium CDP 的社交分享链接解析与 Web Search/Fetch 资料引擎

### 6.1 社交分享链接解析重构（`packages/server/src/resolver/`）
复刻麦田 Chromium CDP 真实页面渲染链路，彻底取代动不动 403/空壳的裸 HTTP 抓法：
1. **Layer 1（口令清洗）**：从整段抖音/小红书/B站/YouTube/公众号杂乱分享口令提取 URL 与标题线索（保留 v5.0 已通过单测的 5 类正则）。
2. **Layer 2（官方公开快速通道）**：B站走 `api.bilibili.com/x/web-interface/view?bvid=...`；YouTube 若有 API Key 走 Data API v3。
3. **Layer 3（主力：专用 Chromium CDP 真实渲染解析）**：
   - 调用 `cdpDriver.withTab(extractedUrl)` 让真实 Chromium 自然完成 302 跳转并渲染页面；
   - 先过 `detectHumanGate(tab)`（若遇登录/验证立即返回 `needs_human_action` 让用户点开专用 Chrome 处理，绝不绕过！）；
   - 在已渲染 DOM 中提取：`location.href` 规范长链、标题、作者名/主页链接、封面图、发布时间、赞/藏/评/转/粉丝、正文描述与可见前 30 条评论文本；
   - 若用户勾选「提取口播逐字稿」：先读页面可见字幕/公众号正文；无字幕则调用本机 `yt-dlp`（支持传入 `--cookies-from-browser` 或音频直链）抽音频送 `AsrService` 生成真实带时间戳逐字稿；
   - 保留可选第三方聚合解析 API（TikHub / 自定义端点）作为纯 HTTP 加速备选。

### 6.2 Web Fetch & Web Search 资料引擎重构（`packages/server/src/research/`）
彻底解决「Web Fetch 和 Search 抓取不到资料」的痛点：
1. **Chromium 真实 DOM 正文抓取（`fetch-page.ts`）**：
   - 先经 `assertSafeExternalUrl` 校验；
   - 优先通过专用 Chromium CDP `withTab(url, ...)` 等待 `document.readyState === 'complete'` + 主内容稳定（最多等 8s）；
   - 在页面上下文执行自研轻量 Readability 算法：剔除 `<script>/<style>/<nav>/<aside>/<footer>/广告节点`，按文字密度定位主正文容器（兼容微信公众号 `#js_content`、知乎 `.RichText`、掘金 `.markdown-body`、通用 `<article>`/`<main>`），返回 `{ canonicalUrl, title, author, publishedAt, excerpt, contentMarkdown, charCount, fetchedBy: 'chromium' }`；
   - 若专用 Chrome 未安装或临时不可用，诚实降级为安全 HTTP `fetch` 并标注 `fetchedBy: 'http_fallback'`，绝不静默返回空字符串假成功。
2. **多引擎真搜索聚合（`web-search.ts`）**：
   - 支持 3 种可自由排序的真实搜索后端（全部在设置页可视化配置与连通测试）：
     1. **专用 Chromium 真实搜索渲染（开箱零 Key 可用！）**：通过 `cdpDriver.withTab` 低频打开 Bing / DuckDuckGo HTML / 搜狗微信搜索页，解析渲染后的真实结果列表（标题、URL、摘要、来源站点）；若遇人机验证立即返回 `needs_human_action`；
     2. **开源自托管 SearXNG（设置页填 `baseUrl`，如 `http://127.0.0.1:8080`，支持 `/search?q=...&format=json`，零风控、多引擎聚合最强！）**；
     3. **DeepSeek Search / Tavily API（可选 Key 加速）**。
   - **一键「搜资料并抓取全文」**：在「资料检索与素材」页或 AI 编导副驾中，搜完结果可勾选 1–5 条一键批量调用 `fetchPageWithChromium` 提取全文存入本地参考库，直接喂给编导写稿做事实依据！

---

## 7. 需求 4：开源思路自研多源自动热点引擎与赛道打分

新建 `packages/server/src/hotspot/`（借鉴开源 **DailyHotApi / TrendRadar** 公开接口结构，纯 Node 零重依赖自研，定时落 SQLite）：

1. **8 大内置公开热点源 + 自定义 RSS/Atom（`hotspot/adapters.ts`）**：
   - `douyin_hot`（抖音热点公开榜）
   - `bilibili_hot`（B站综合热门 `api.bilibili.com/x/web-interface/popular`）
   - `weibo_hot`（微博公开热搜榜）
   - `zhihu_hot`（知乎热榜）
   - `baidu_hot`（百度热搜公开榜）
   - `kr36_flash`（36氪快讯）
   - `github_trending`（GitHub 近期飙升项目 Search API）
   - `hackernews`（Hacker News Top Stories 官方 Firebase JSON API）
   - 另无缝融合已有 `news_feeds` 自定义 RSS/Atom 订阅源。
   - 每个源独立执行 `AbortSignal.timeout(12_000)` + `assertSafeExternalUrl`；若某公开接口临时限流/改版，支持自动切到专用 Chromium 读取公开榜页或仅标记该源 `last_error`，**绝不阻断其余源，绝不编造假热点**。
2. **后台定时自动采集调度器（`hotspot/scheduler.ts`）**：
   - 设置页可配置「自动采集间隔」（关闭 / 每 30 分钟 / 每 2 小时 / 每 6 小时）与「我的赛道关键词」（逗号分隔，如 `AI, 短视频, 创业, 门店引流`）；
   - 每次拉回按 `source + title_hash` 幂等去重更新热度值与排名变化（`rankDelta`），并记录 `first_seen_at` / `last_seen_at`。
3. **编导赛道相关度打分与一键借势**：
   - 确定性规则层：按用户赛道关键词 + 当前账号人设 `audience`/`role_desc` 分词命中计算基础相关度 `0–100`，高分热点自动高亮「高匹配」标签；
   - AI 借势层：选中任意热点点 **「AI 生成 3 个借势选题」** → `pi` 结合我方账号人设与本地文案框架库推荐 3 个切入标题并指明最匹配的文案框架，一键转入「短视频创作台」套框架开写！

---

## 8. 需求 3 & 5：复刻麦田 7 平台免 OAuth 管家、本人采数、1/3/7 天复盘与 `publish.json` 导出

完整复刻 `CzzzzzzJ/mdldm-maitian` 最成熟的 4 块能力进 `packages/server/src/maitian/`：

1. **7 平台免 OAuth 登录态管理与体检（`maitian/login-doctor.ts`）**：
   - 支持平台：`bilibili`（B站）、`douyin`（抖音）、`xhs`（小红书）、`channels`（视频号）、`wechat`（公众号）、`youtube`（YouTube）、`x`（X）；支持用户在界面停用不用的平台（写入配置 `disabledPlatforms`）。
   - **一键「去登录」**：调 `cdpDriver.openVisibleTab(LOGIN_URL[platform])` 把专用 Chrome 带到前台并打开对应官方创作者后台登录页，用户自己扫码/密码登录一次，登录态持久存在 `~/.mediadesk/chrome-profile`。
   - **一键「全部体检」**：串行在专用 Chrome 中检查各启用平台的创作者后台页面，判断是 `logged_in`（已登录，读出当前账号昵称）还是 `logged_out`（掉线/未登录，附原因），结果落库 `maitian_platform_states` 并渲染到「平台登录与发布」页与「渠道总览」卡片！
2. **复刻麦田本人粉丝与作品流量采集（`maitian/collectors.ts`）**：
   - 粉丝采集（借鉴 `mdldm-maitian/src/followers.mjs`）：通过已登录的专用 Chrome 读取本人各平台创作者后台粉丝总数与平台自带历史趋势（B站/小红书/视频号等），同步写入 `maitian_follower_history` 与 `channel_daily_snapshots`（兼容 Bento 首页趋势图！）；
   - 本人作品流量采集（借鉴 `account-douyin.mjs`、`account-xhs.mjs`、`account-bilibili.mjs`）：低频串行读取本人已发布作品的播放、点赞、收藏、评论、转发，落库 `maitian_account_works`；
   - 支持配置每日自动采集时间（如每天 10:00），掉线或失败时保留上次成功数据绝不覆盖清零，也不造 0。
3. **第 1 / 3 / 7 天同龄复盘与周报 + 飞书通知（`maitian/review.ts` + `feishu.ts`）**：
   - 借鉴 `mdldm-maitian/src/review.mjs`：对已发布作品自动按发布后第 1 天 / 第 3 天 / 第 7 天汇总各平台播放占比、互动率、与上一期**同龄（第 N 天 vs 第 N 天）**涨跌幅对比，配合 `pi` 生成编导复盘结论并支持确认回写账号 `profile.md` 或关联文案框架的效果分；
   - 可选配置飞书群机器人 Webhook（加密存 `LocalSecretVault`），支持推送彩色复盘卡片、周报卡片与掉线提醒卡片（设置页带「测试发送」按钮）。
4. **兼容麦田 `publish.json` 工程目录导出与 `faststart` 校验（`maitian/publish-export.ts`）**：
   - 严格按 `mdldm-maitian/src/make-publish.mjs` v1 格式一键从项目导出完整发布工程目录：
     - `发布素材.md`（按麦田标准 `## 三、B站` / `## 四、小红书` / `## 五、抖音` / `## 六、视频号` / `## 七、YouTube` / `## 八、X` 章节排版）；
     - `publish.json`（含 `version: 1`, `id`, `name`, `video`, `durationSec`, `subtitle`, `schedule`, `covers`, `platforms`）；
     - `封面/cover-3x4.png`、`cover-4x3.png`、`cover-16x9.jpg`、`字幕.srt`；
     - **成片 `faststart`（`moov` 在文件头）校验**：借鉴麦田避坑实战，调用 `ffprobe` / 二进制读取 MP4 atom 顺序检查 `moov` 是否位于 `mdat` 之前，否则给出明确警告并支持调用本机 `ffmpeg -c copy -movflags +faststart` 一键无损修复！

---

## 9. SQLite Migration v4 完整 DDL 与统一 HTTP / SSE 接口契约

### 9.1 SQLite Migration v4（追加到 `packages/server/src/storage/db.ts`，无损兼容 v1–v3）

```sql
-- Migration v4: 编导文案框架库、对标横向对比、自动热点、麦田平台体检与复盘
CREATE TABLE IF NOT EXISTS copy_frameworks (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  platform_fit_json TEXT NOT NULL DEFAULT '[]',
  target_duration_sec INTEGER NOT NULL DEFAULT 60,
  slots_json TEXT NOT NULL,
  required_facts_json TEXT NOT NULL DEFAULT '[]',
  constraints_json TEXT NOT NULL DEFAULT '[]',
  is_builtin INTEGER NOT NULL DEFAULT 0,
  source_ref_id TEXT REFERENCES references_items(id) ON DELETE SET NULL,
  usage_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS benchmark_comparisons (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  creator_ids_json TEXT NOT NULL,
  account_id TEXT REFERENCES accounts(id) ON DELETE SET NULL,
  metrics_matrix_json TEXT NOT NULL,
  ai_report_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS hotspot_sources (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL,                         -- 'builtin_hot' | 'rss'
  adapter_key TEXT NOT NULL,                  -- 'douyin_hot'|'bilibili_hot'|'weibo_hot'|...|'rss'
  url TEXT,
  enabled INTEGER NOT NULL DEFAULT 1,
  last_fetched_at TEXT,
  last_error TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS hotspot_items (
  id TEXT PRIMARY KEY,
  source_id TEXT NOT NULL REFERENCES hotspot_sources(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  title_hash TEXT NOT NULL,
  url TEXT,
  hot_score_text TEXT,
  hot_score_num INTEGER,
  rank_now INTEGER,
  rank_delta INTEGER,
  summary TEXT NOT NULL DEFAULT '',
  relevance_score INTEGER NOT NULL DEFAULT 0, -- 赛道关键词匹配分 0..100
  matched_keywords_json TEXT NOT NULL DEFAULT '[]',
  first_seen_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  is_bookmarked INTEGER NOT NULL DEFAULT 0,
  UNIQUE(source_id, title_hash)
);

CREATE TABLE IF NOT EXISTS maitian_platform_states (
  platform TEXT PRIMARY KEY,                  -- 'bilibili'|'douyin'|'xhs'|'channels'|'wechat'|'youtube'|'x'
  enabled INTEGER NOT NULL DEFAULT 1,
  login_status TEXT NOT NULL DEFAULT 'unknown', -- 'logged_in'|'logged_out'|'unknown'|'disabled'
  account_nickname TEXT,
  last_checked_at TEXT,
  last_error TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS maitian_account_works (
  id TEXT PRIMARY KEY,
  platform TEXT NOT NULL,
  platform_item_id TEXT NOT NULL,
  title TEXT NOT NULL,
  url TEXT,
  published_at TEXT,
  views INTEGER,
  likes INTEGER,
  collects INTEGER,
  comments INTEGER,
  shares INTEGER,
  collected_at TEXT NOT NULL,
  UNIQUE(platform, platform_item_id)
);

CREATE TABLE IF NOT EXISTS episode_reviews (
  id TEXT PRIMARY KEY,
  project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
  milestone_day INTEGER NOT NULL,             -- 1 | 3 | 7 | 0(周报)
  summary_json TEXT NOT NULL,
  ai_insight_json TEXT,
  notified_feishu INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

-- 扩展 projects 记录关联的文案框架与真实事实输入
ALTER TABLE projects ADD COLUMN framework_id TEXT REFERENCES copy_frameworks(id) ON DELETE SET NULL;
ALTER TABLE projects ADD COLUMN fact_inputs_json TEXT NOT NULL DEFAULT '{}';
```

### 9.2 统一本地 HTTP REST + SSE 接口规范（取代 Electron IPC）

所有端点挂载在 `http://127.0.0.1:<port>/api/...`，统一返回 `{ ok: true, data } | { ok: false, error: { code, message, detail? } }`（`needs_human_action` 作为明确结构化业务状态返回）：

- **系统与鉴权**：`GET /api/health`、`POST /api/auth/session`（换取 `HttpOnly` Cookie）、`GET /api/info`、`POST /api/system/open-folder`（Windows `explorer` / macOS `open` 安全打开工作区子目录）、`POST /api/system/upload`（浏览器标准 `FormData` 上传本地 CSV/Excel/视频/音频文件到受控临时/项目目录，取代 Electron `dialog.showOpenDialog`！）
- **专用 Chromium 管理**：`GET /api/browser/status`、`POST /api/browser/detect`、`POST /api/browser/launch`、`POST /api/browser/open-tab`
- **编导文案框架库（P0）**：`GET/POST /api/frameworks`、`PUT/DELETE /api/frameworks/:id`、`POST /api/frameworks/from-breakdown/:refId`、`POST /api/frameworks/:id/generate-script`
- **对标账号与横向对比（P0）**：`GET/POST /api/creators`、`GET/PUT/DELETE /api/creators/:id`、`POST /api/creators/resolve-add`、`POST /api/creators/:id/sync-cdp`、`POST /api/creators/:id/import-csv`、`GET /api/creators/:id/overview`、`POST /api/creators/:id/deep-report`、`POST /api/benchmark/compare`、`GET /api/benchmark/comparisons`
- **链接解析与 Web 资料研究**：`POST /api/resolver/resolve`、`POST /api/research/search`、`POST /api/research/fetch`、`POST /api/research/save-to-references`
- **自动热点与素材选题**：`GET/POST /api/hotspots/sources`、`POST /api/hotspots/refresh`、`GET /api/hotspots/items`、`POST /api/hotspots/:id/angles`、`GET/POST /api/discover/*`、`GET/POST /api/topics/*`
- **8 章拆解、创作室、公众号与 3:4 贴图、剪辑剪映**：`POST /api/breakdown/*`、`GET/POST/PUT /api/projects/*`、`POST /api/copy/*`、`POST /api/wechat/*`、`POST /api/cards/*`（`POST /api/cards/:id/export-png` 走 CDP `captureScreenshot` 输出真 `1080×1440` PNG！）、`POST /api/media/*`
- **麦田 7 平台管家与复盘**：`GET /api/maitian/platforms`、`PUT /api/maitian/platforms/:platform`、`POST /api/maitian/login/:platform`、`POST /api/maitian/doctor`、`POST /api/maitian/collect/followers`、`POST /api/maitian/collect/works`、`GET /api/maitian/works`、`POST /api/maitian/review/generate`、`POST /api/maitian/export-publish-project`、`POST /api/maitian/feishu/test`
- **AI 副驾 SSE 流式接口**：`GET/POST /api/copilot/sessions`、`POST /api/copilot/send`（返回 `text/event-stream` 实时推 `delta` / `tool_start` / `tool_end` / `done` / `error`）、`POST /api/copilot/abort`
- **设置与本地 MCP**：`GET/PUT /api/settings/*`（含 `pi-ai` OAuth 登录交互轮询/SSE 与 `LocalSecretVault` 密钥管理）、`POST /mcp`（同进程可选启用，强校验独立 MCP Bearer Token）。

---

## 10. UI 信息架构重组（编导优先 10 大页面）与视觉规范

- **视觉体系**：完全继承 v5.0 已验证的高级冷灰石板底（`#EAEEF4`）+ 精雕白卡（`#FFFFFF`, `16–20px` 圆角 + 多层内高光阴影）+ 墨黑主按钮（`#0F172A`）+ 暖橙强调（`#EA580C` / `#FFF7ED`）+ 翡翠绿状态（`#047857` / `#ECFDF5`）+ `tabular-nums` 等宽数字 + 顶栏面包屑 + 日历页头 + 右侧默认收起 `Ctrl+L` AI 编导副驾。
- **全局人工接管横幅（`HumanActionBanner`）**：当任意 CDP 任务返回 `needs_human_action` 时，在页面顶部渲染醒目琥珀提示条（说明哪个平台需要手动登录/验证），带「把专用 Chrome 切到前台」与「我已完成，重试」两按钮。
- **左侧 4 大分组导航（10 个核心业务页 + 底部 2 个底座页，彻底清除重复旧页）**：
  1. **编导核心**（默认进入或高频首组）：
     - `文案框架库`（框架卡片网格：分类筛选 + 彩色结构占比条 + 适用平台 + 使用次数；右侧/抽屉编辑框架槽位与必填事实；主按钮「用此框架写稿 →」）
     - `对标账号分析`（Master-Detail 双栏 + 顶部「添加对标号（CDP 抓公开主页）」+ 4 个 Tab：`作品集合`、`数据概览`、`深度拆解报告`、**`横向对比矩阵`**）
     - `视频深度拆解`（口令/链接走 Chromium CDP + ASR 一键出 8 章节报告 + 5 色节奏比例尺联动 + 结构链联动 + 一键「沉淀到文案框架库」）
     - `短视频创作台`（列表库带 5 步进度条 + 5 步自由沉浸画布：第 1 步选文案框架并填真实事实 → AI 多版改写/去AI味 → 合规高亮一键修复 → 5 维爆款打分雷达 → 定稿/全屏镜像提词器/分镜清单）
  2. **热点与选题**：
     - `全网自动热点`（8 源热榜切换 + 赛道关键词高匹配筛选 + 排名升降箭头 + 一键「AI 生 3 个借势选题」与「定时采集设置」）
     - `资料检索与素材`（顶部双模式搜框：`全网搜资料(Chromium/SearXNG)` / `分享口令解析` + 一键批量抓正文入库 + 我的选题分组管理与双维分析槽）
  3. **多模态与图文**：
     - `公众号与贴图`（顶部 Tab 切「公众号排版发布」与「3:4 小绿书贴图画室」，复用全部 5 套主题与 CDP `1080×1440` PNG 导出）
     - `剪辑与剪映`（实拍 ASR 字幕 + 封面生图 + AI 剪辑导演防幻觉重排 + 剪映专业版草稿导出）
  4. **渠道与复盘（麦田链路）**：
     - `渠道总览与复盘`（Bento 首页：全渠道粉丝 Hero 卡 + 7/14/30 天趋势图 + 7 平台状态矩阵 + 第 1/3/7 天同龄复盘卡与周报）
     - `平台登录与发布`（复刻麦田「系统 → 平台」体检面板：7 平台登录态/一键弹 Chrome 扫码登录/停用开关/一键采粉丝与作品 + 导出麦田兼容 `publish.json` 工程目录与 `faststart` 检查）
  5. **底部固定**：`账号人设`、`设置`（`pi` 多厂商 Key & OAuth、专用 Chrome 路径与 CDP 端口体检、SearXNG、热点定时与赛道关键词、ASR/FFmpeg/`yt-dlp`/剪映、飞书 Webhook、本地 MCP）。

---

## 11. 分波次执行路线图与每波验收门禁（Wave 0 → Wave 5）

> **铁律**：严格按 **Wave 0 → Wave 1 → Wave 2 → Wave 3 → Wave 4 → Wave 5** 线性推进；每 Wave 完成后必须跑完第 12.1 节 PowerShell 全仓自检脚本 + 本波专项单测 + Playwright 访问真实本地服务的实测，贴出输出并单独提交 1 个干净 commit。

| Wave | 核心交付范围 | 专项验收门禁（DoD） |
| :--- | :--- | :--- |
| **Wave 0** | Git 打 `legacy-v5-electron` 标签、切 `refactor/v6-chromium-director`；彻底删除 Electron 与 `packages/desktop`；建 `packages/server` + `packages/web`；实现 `LocalSecretVault`(AES-256-GCM)、SQLite Migration v4、HTTP+SSE 本地服务鉴权、Chrome `--app` 启动器与 **麦田式 `ChromiumCdpDriver`（含 `chrome-detect` / 回环校验 / 串行队列 / `needs_human_action`）**；迁移高级浅色 UI 外壳与 SSE 副驾。 | 0 处 Electron 依赖/引用；`LocalSecretVault` 加解密单测、`cdp-driver` 协议/回环校验/人工接管单测、`server` 鉴权 401 单测全绿；Playwright 访问 `http://127.0.0.1:8790` 验证外壳渲染无错且 `1440×900` 零溢出。 |
| **Wave 1（核心优先 #7）** | **编导文案框架库**（8 套内置实战框架 + CRUD + 从拆解沉淀 + 套框架填事实生成 3 版脚本）+ **对标账号全链路抓取与横向对比分析**（CDP 公开主页采集器 + B站公开 API + 单号三视图 + **多对标号横向对比矩阵 & AI 赛道蓝海报告**）+ **短视频创作台**与框架无缝贯通（保留 5 步合规/雷达/全屏提词器）。 | 8 套内置框架幂等种入与 `slots.pct=100` 校验单测通过；对标横向对比量化矩阵与蓝海报告单测通过；Playwright 实测「选框架 → 填事实 → 跳转创作台」「多对标号勾选对比」全链路畅通并截图。 |
| **Wave 2（#1 & #2）** | 重写 **社交分享链接解析（Chromium CDP 主力 + 公开 API + `yt-dlp`/ASR）**；重写 **Web Search & Fetch 资料引擎（Chromium DOM Readability 正文抓取 + Chromium 搜索 / SearXNG / DeepSeek Search）**；升级 **视频深度拆解**（一键沉淀文案框架）与 **资料检索与素材页**。 | Readability DOM 正文提取单测、多源搜索适配器单测、CDP 链接解析与 `needs_human_action` 状态单测、SSRF 拦截单测全绿；Playwright 实测「搜资料/解析口令 → 拆解 → 一键沉淀为框架」闭环。 |
| **Wave 3（#4）** | 实现 **自研 8 源公开热点聚合引擎**（抖音/B站/微博/知乎/百度/36氪/GitHub/HN + 自定义 RSS）+ 定时调度器 + 赛道关键词打分 + AI 借势选题推荐；上线 **全网自动热点页**。 | 8 源解析适配器与单源失败隔离单测、去重与排名变化单测、赛道关键词打分算法单测全绿；Playwright 实测热点页筛选、关键词配置与一键转创作台。 |
| **Wave 4（#3 & #5）** | 完整复刻麦田 **7 平台免 OAuth 管家**：`login-doctor`（一键弹专用 Chrome 登录 + 全部体检）、`followers` & `account-works` 低频保守采集、**第 1/3/7 天同龄复盘与周报** + 飞书 Webhook 卡片推送 + 兼容导出麦田 **`publish.json`（v1）工程目录 + `faststart` 检查修复**；上线 **渠道总览与复盘** 和 **平台登录与发布** 两页。 | 麦田 `publish.json` Schema 兼容性单测、`moov` faststart 检测单测、1/3/7 天同龄对比算法单测、飞书卡片与脱敏单测全绿；Playwright 实测平台体检面板与 Bento 总览渲染。 |
| **Wave 5（收口验收）** | 迁移收口 **公众号与贴图页**（3:4 小绿书改用 `ChromiumCdpDriver` `Page.captureScreenshot` 批量导出真 `1080×1440` PNG！）、**剪辑与剪映页**、**账号人设与设置页**（含 `pi-ai` OAuth 与本地 MCP）；补齐 AI 副驾全部 v6 新工具（套框架、对标对比、搜全网、拉热点、麦田体检）；全量 **10 页 + 2 底座页 Playwright E2E 与 `docs/evidence/v6.0/` `1440×900` 截图集**；重写简洁 `README.md` 与 Windows 一键启动验证。 | 全量单测 + 全量 12 页 Playwright E2E + 真机 CDP 导出 `1080×1440` PNG 文件头与宽高字节校验 + 第 12.1 节 PowerShell 脚本 100% `PASS`。 |

---

## 12. 终极 PowerShell 反作弊自检脚本与 DeepSeek 派工提示词

### 12.1 PowerShell 全仓反作弊与工程质量门禁脚本（每 Wave 提交前必跑）

```powershell
# MediaDesk v6.0 终极反作弊与去 Electron 工程门禁脚本
$ErrorActionPreference = "Stop"

Write-Host "=== 1. 检查极简 2 包约束（仅允许 server 与 web） ==="
$pkgs = (Get-ChildItem -Directory packages | Select-Object -ExpandProperty Name | Sort-Object)
if (($pkgs -join ",") -ne "server,web") {
  throw "违背 v6.0 极简 2 包约束！当前 packages/: $($pkgs -join ', ')"
}

Write-Host "=== 2. 检查彻底去 Electron 与零原生 C++ / 重型浏览器依赖 ==="
$allPkgJson = (Get-Content package.json -Raw) + (Get-Content packages/server/package.json -Raw) + (Get-Content packages/web/package.json -Raw)
if ($allPkgJson -match '"(electron|electron-vite|electron-builder|better-sqlite3|canvas|sharp|puppeteer)"') {
  throw "检测到禁止保留或引入的依赖：$($Matches[1])"
}

Write-Host "=== 3. 扫描类型逃逸、危险执行、Electron 残留、验证码绕过与假数据 ==="
$srcFiles = Get-ChildItem -Recurse -File packages/server/src, packages/web/src -Include *.ts,*.tsx,*.css
$forbidden = @(
  @{ Name = "as any"; Pattern = '\bas\s+any\b' },
  @{ Name = "@ts-ignore"; Pattern = '@ts-ignore' },
  @{ Name = "@ts-expect-error"; Pattern = '@ts-expect-error' },
  @{ Name = "shell: true"; Pattern = 'shell\s*:\s*true' },
  @{ Name = "execSync"; Pattern = '\bexecSync\s*\(' },
  @{ Name = "Electron 残留引用"; Pattern = '(from\s+[''"]electron[''"]|window\.mediadesk|ipcRenderer|ipcMain|contextBridge|safeStorage)' },
  @{ Name = "生产假数据/敷衍提示"; Pattern = '(fixtureEngine|FixtureEngine|offlineDemo|mdesk_ping|本地副本未接入|敬请期待|用\s*CLI\s*创建)' },
  @{ Name = "竞品商业化残留"; Pattern = '(明日之星|laowangba|浙ICP备|订阅会员|邀请返利|消耗\s*\d+\s*积分)' },
  @{ Name = "禁止默认绑定公网 0.0.0.0"; Pattern = 'listen\([^)]*0\.0\.0\.0' }
)
foreach ($rule in $forbidden) {
  $hits = $srcFiles | Select-String -Pattern $rule.Pattern
  if ($hits) {
    $hits | ForEach-Object { Write-Host "$($_.Path):$($_.LineNumber): $($_.Line.Trim())" }
    throw "命中禁令规则：$($rule.Name)"
  }
}

Write-Host "=== 4. 检查前端隔离（web 禁止导入 Node 或 @mediadesk/server 运行时） ==="
$webFiles = Get-ChildItem -Recurse -File packages/web/src -Include *.ts,*.tsx
$leak = $webFiles | Select-String -Pattern 'from\s+[''"](node:|fs|path|child_process|@mediadesk/server)'
if ($leak) {
  $leak | ForEach-Object { Write-Host "$($_.Path):$($_.LineNumber): $($_.Line.Trim())" }
  throw "前端越权导入 Node/Server 模块！"
}

Write-Host "=== 5. 自动化工程门禁 ==="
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

Write-Host "=== MediaDesk v6.0 ALL CHECKS PASSED ===" -ForegroundColor Green
```

### 12.2 可直接复制给 DeepSeek 的「全流程一发到底」总派工提示词

```text
请完整阅读 `docs/REFACTOR_SPEC_v6.0_CHROMIUM_DIRECTOR.md`，严格按 **Wave 0 → Wave 1 → Wave 2 → Wave 3 → Wave 4 → Wave 5** 顺序执行 MediaDesk v6.0 彻底重构（去 Electron、转向 Chromium CDP 内核 + 复刻 `mdldm-maitian` 链路 + 优先跑通编导核心功能）。

不可突破的执行铁律：
1. **先留底再清 Electron**：Wave 0 先打 `git tag -f legacy-v5-electron HEAD`，切出 `refactor/v6-chromium-director` 分支；彻底清除 `electron`、`electron-vite`、`electron-builder` 及旧 `packages/desktop`，最终全仓只保留 `packages/server` 与 `packages/web` 两个包，严禁新增原生 C++ 依赖（`better-sqlite3`/`canvas`/`sharp`/`puppeteer`）。启动器采用 `scripts/launch-app.mjs` 拉起本地服务并用本机 Chrome/Edge `--app=http://127.0.0.1:8790` 独立桌面窗口打开。
2. **第一优先级先跑通 Wave 1（需求 7 编导核心）**：完整落地「编导文案框架库」（8 套内置实战结构框架 + CRUD + 从 8 章拆解沉淀 + 选框架填真实事实后由 `pi` 按人设生成 3 版脚本）与「对标账号全链路抓取及多账号横向对比分析」（复刻麦田专用 Chromium CDP 低频保守采集 + 量化对比矩阵 + AI 赛道蓝海报告），并与短视频 5 步画布无缝贯通。
3. **复刻麦田原生 WebSocket CDP 链路打通需求 1/2/3/5**：纯 Node 内置 `WebSocket` 实现 `ChromiumCdpDriver`（严格校验 `ws://127.0.0.1:<port>/devtools/browser/...`、串行任务队列、平台冷却间隔、遇到登录页或验证码立即停止返回 `needs_human_action` 交由用户手动处理，严禁绕过任何验证码！），依次驱动社交分享链接解析、Web Search/Fetch 真实 DOM 正文抓取、7 平台免 OAuth 登录体检与本人粉丝/作品采集、1/3/7 天同龄复盘与麦田兼容 `publish.json`（含 `faststart` 检查）导出，以及 3:4 贴图 `1080×1440` 真 PNG 截屏导出。
4. **自研 8 源自动热点引擎（需求 4）**：实现抖音/B站/微博/知乎/百度/36氪/GitHub/HN + 自定义 RSS 定时聚合、去重、排名变化追踪与赛道关键词打分，单源失败绝不阻断其余源，绝不编造假热点。
5. **安全与零妥协**：纯 Node `LocalSecretVault`（AES-256-GCM + `0600` 密钥文件）加密所有密钥，绝不落 SQLite 明文；服务默认仅监听 `127.0.0.1` + Token/Cookie 鉴权；保留 `pi` 1.8.0（含 API Key 与原生 OAuth 订阅登录）与流式 SSE 编导副驾；全仓 0 处 `as any`/`@ts-ignore`/`shell: true`/`execSync`/Electron 残留/假数据。
6. **每波硬门禁**：每个 Wave 结束必须实跑文档第 12.1 节 PowerShell 全仓反作弊脚本 + 本波单测 + Playwright 真实浏览器访问本地服务实测，贴出完整真实输出并提交 1 个干净 commit 后，才能进入下一 Wave。

全部 6 个 Wave 完成后，汇总输出：6 个 commit hash、全部单测与 E2E 输出、CDP 导出 `1080×1440` PNG 校验结果、以及 `docs/evidence/v6.0/` 下全部 12 张 `1440×900` 截图路径。现在开始执行 Wave 0。
```

### 12.3 分波次单发提示词（如需每波亲自验收再放行）

- **Wave 0**：`严格按 docs/REFACTOR_SPEC_v6.0_CHROMIUM_DIRECTOR.md 执行 Wave 0（打 legacy-v5-electron 标签、切 refactor/v6-chromium-director 分支、彻底去除 Electron 建 packages/server + packages/web、实现 LocalSecretVault、Migration v4、HTTP/SSE 鉴权、Chrome --app 启动器、麦田式原生 WebSocket ChromiumCdpDriver 与浅色 UI 外壳），跑完第 12.1 节脚本与 Playwright 实测后提交 1 个干净 commit 并暂停。`
- **Wave 1（需求 7 核心）**：`Wave 0 通过，执行 Wave 1（编导文案框架库 8 套内置框架 + 套框架填事实写稿 + 对标账号 CDP 公开主页抓取 + 多对标号横向对比矩阵与蓝海报告 + 短视频创作台打通），跑完第 12.1 节脚本与单测/E2E 提交 1 个干净 commit 后暂停。`
- **Wave 2（需求 1 & 2）**：`Wave 1 通过，执行 Wave 2（基于 Chromium CDP 重写社交分享链接解析 + Web Search/Fetch 真实 DOM 正文抓取与 SearXNG 支持 + 8 章节拆解一键沉淀框架 + 资料检索与素材页），跑完第 12.1 节脚本与单测/E2E 提交 1 个干净 commit 后暂停。`
- **Wave 3（需求 4）**：`Wave 2 通过，执行 Wave 3（自研 8 源公开热榜聚合引擎 + 定时调度 + 赛道关键词打分 + AI 借势选题推荐 + 全网自动热点页），跑完第 12.1 节脚本与单测/E2E 提交 1 个干净 commit 后暂停。`
- **Wave 4（需求 3 & 5）**：`Wave 3 通过，执行 Wave 4（复刻麦田 7 平台免 OAuth 登录体检与弹 Chrome 扫码登录 + 本人粉丝/作品低频采集 + 1/3/7 天同龄复盘与周报 + 飞书通知 + 麦田兼容 publish.json 导出与 faststart 校验 + 渠道总览与平台登录发布页），跑完第 12.1 节脚本与单测/E2E 提交 1 个干净 commit 后暂停。`
- **Wave 5（收口总验收）**：`Wave 4 通过，执行 Wave 5（收口公众号与 3:4 贴图并改用 CDP Page.captureScreenshot 导出真 1080×1440 PNG + 剪辑剪映页 + 账号人设与设置页 + 副驾全部 v6 工具 + 本地 MCP + 12 页全量 Playwright E2E 与 docs/evidence/v6.0/ 截图集 + 重写 README.md），跑完第 12.1 节脚本全绿并汇总交付证据后提交 1 个干净 commit。`
