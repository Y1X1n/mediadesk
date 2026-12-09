# MediaDesk v5.0 竞品级全功能工作台终极架构与执行规范（DeepSeek 派工完整版）

> **文档性质**：本规范是 MediaDesk v5.0 升级的**唯一权威执行真相源**，基于当前 `refactor/v4-pi-desktop` 分支（HEAD `00ef231`）已通过验收的双包底座（`@mediadesk/engine` + `@mediadesk/desktop`、`@earendil-works/pi-ai@1.8.0`、`@earendil-works/pi-agent-core@1.8.0`、`node:sqlite`、`safeStorage`），全面对齐竞品工作台（[明日之星-工作台复刻.html](file:///e:/Documents/xwechat_files/wxid_drk8pzo6c3bm21_f94e/msg/file/2026-12/%E6%98%8E%E6%97%A5%E4%B9%8B%E6%98%9F-%E5%B7%A5%E4%BD%9C%E5%8F%B0%E5%A4%8D%E5%88%BB.html)）的视觉质感、信息架构与核心业务闭环，并融合 MediaDesk 独有的 **`pi` 编导副驾**、**实拍 ASR 与剪映草稿**、**四层 App 分享链接解析引擎**与**可选本地 MCP Server**。
> **写死原则**：8 章节视频深度拆解 Zod Schema & Prompt、3:4 小绿书贴图 5 套完整 HTML/CSS 模板与离屏高清 PNG 导出范式、短视频 5 步合规词库与 5 维打分 Schema、SQLite Migration v2 DDL、IPC 契约、6 波次门禁与 PowerShell 反作弊脚本均已在本规范中**完全写死**，严禁私自缩水或替换为占位实现。

---

## 目录

1. [升级基线、架构边界与产品全貌](#1-升级基线架构边界与产品全貌)
2. [不可突破的红线与防偷懒/防作弊合同](#2-不可突破的红线与防偷懒防作弊合同)
3. [竞品级全局视觉系统与 4 大分组外壳蓝图](#3-竞品级全局视觉系统与-4-大分组外壳蓝图)
4. [核心引擎一：四层混合 App 分享链接/口令解析 + 多平台爆款自动拉新](#4-核心引擎一四层混合-app-分享链接口令解析--多平台爆款自动拉新)
5. [核心引擎二（写死契约）：8 章节视频深度拆解 + 评论区 AI 分析](#5-核心引擎二写死契约8-章节视频深度拆解--评论区-ai-分析)
6. [核心引擎三（写死契约）：短视频 5 步合规高亮、5 维爆款雷达与全屏提词器](#6-核心引擎三写死契约短视频-5-步合规高亮5-维爆款雷达与全屏提词器)
7. [核心引擎四（写死模板与导出范式）：3:4 小绿书贴图 5 套模板与 1080×1440 PNG 导出](#7-核心引擎四写死模板与导出范式34-小绿书贴图-5-套模板与-10801440-png-导出)
8. [核心引擎五：可选本地 MCP Server 与合规官方创作者后台快捷窗口](#8-核心引擎五可选本地-mcp-server-与合规官方创作者后台快捷窗口)
9. [SQLite Migration v2 完整 DDL 与核心 IPC 通道表](#9-sqlite-migration-v2-完整-ddl-与核心-ipc-通道表)
10. [12 大核心页面 + 底座页逐页 UI 布局与业务验收规格](#10-12-大核心页面--底座页逐页-ui-布局与业务验收规格)
11. [业务逻辑精确实现蓝图（服务方法签名、确定性算法、Prompt 与跨页联动）](#11-业务逻辑精确实现蓝图服务方法签名确定性算法prompt-与跨页联动)
12. [6 波次执行路线图与每波验收门禁（Wave 1 → Wave 6）](#12-6-波次执行路线图与每波验收门禁wave-1--wave-6)
13. [全仓反作弊与工程质量门禁脚本（PowerShell）与 DeepSeek 派工词](#13-全仓反作弊与工程质量门禁脚本powershell与-deepseek-派工词)

---

## 1. 升级基线、架构边界与产品全貌

### 1.1 代码基线（严格增量升级）
- **分支与起点**：直接在 `refactor/v4-pi-desktop` 分支增量开发（保留已通过 41 项单测与 24 项 E2E 的 v4.0 引擎底座）。
- **严格 2 包单仓**：`packages/` 下只允许存在 `engine`（纯 Node/TS 核心引擎，零 Electron/React 依赖）与 `desktop`（Electron 45 + React 19 + Tailwind v4）。**严禁**新增第 3 个工作区包，**严禁**恢复 CLI 或 `pi-extension`。
- **统一 AI 底座**：所有文本推理、拆解、评论分析、合规诊断、5 维爆款打分、卡片拆解、复盘与副驾对话，全部经由 `packages/engine/src/pi/models.ts`（`@earendil-works/pi-ai@1.8.0`）与 `copilot.ts`（`@earendil-works/pi-agent-core@1.8.0`）。

### 1.2 12 大业务页面 + 2 个底座页 + 2 个全局增强能力

| 分组 | 页面 | 路由键 | 定位 |
| :--- | :--- | :--- | :--- |
| **数据中心** | 数据总览 | `home` | Bento 首页（总粉丝 Hero 卡 + 7/14/30 天 SVG 趋势图 + 7 渠道矩阵 + 近期创作） |
| **数据中心** | 超爆选题 | `discover` | 8 大栏目（抖音/小红书/GitHub/YouTube/清单/AIGC/知识大赏/低粉高赞）+ 口令解析 + 一键拉新 + 高密阅读流 |
| **数据中心** | 热门资讯 | `news` | 公开 RSS/Atom 订阅聚合 + DeepSeek 联网热点时间线，一键转选题/写稿 |
| **数据中心** | 账号数据 | `selfmedia` | 7 渠道 KPI + CSV/Excel 导入 + 快录 + 公众号/YouTube 官方同步 + AI 账号诊断 + 官方后台直达 |
| **拆解中心** | 跟踪对标博主 | `creators` | Master-Detail 双栏 + `作品集合`(TOP5置顶卡片/数据表) + `数据概览`(中位数/2×爆款柱图/评赞比榜) + `深度拆解` + 详情抽屉 |
| **拆解中心** | 视频深度拆解 | `breakdown` | 口令/视频一键入口 + 完整 8 章节结构化报告（5 色节奏比例尺联动 + 结构链联动 + 产品定制重写）+ 评论 AI 分析 |
| **文案中心** | 我的选题 | `topics` | 自定义分组目录 + 双维分析筛选（评论/拆解）+ 双槽位选题卡片网格 + 导出 CSV |
| **文案中心** | 短视频文案 | `shortcopy` | 卡片/表格双视图 + 5 步迷你进度条 + 5 步沉浸画布（输入→改写→合规高亮修复→5维爆款雷达→定稿/全屏提词器/分镜） |
| **文案中心** | 公众号文案 | `wechat` | 可折叠 3 步接入向导 + 文章库 + 5 套主题安全预览画布 + 复制富文本/ZIP/官方推草稿 |
| **文案中心** | 贴图制作 | `cards` | 3:4 小绿书多图卡片胶片检视台 + 5 套写死高颜值模板编辑画布 + Electron 离屏无头批量导出 `1080×1440` PNG |
| **制作与发布** | 剪辑与剪映 | `media` | 实拍媒体探测 + ASR 字幕编辑 + 封面生图 + AI 剪辑导演防幻觉重排 + 剪映专业版草稿一键导出 |
| **制作与发布** | 视频矩阵发布 | `publish` | 拖拽上传 + `ffprobe` 规格预检 + 首帧/竖横双封面 + 6 平台 AI 适配文案 + 官方/合规发布包 + 官方后台直达 + 复盘 |
| **底座** | 账号人设 | `accounts` | 多账号人设、口癖、违禁词、私有语料、`profile.md` 同步（全可选，零阻塞） |
| **底座** | 设置 | `settings` | 多厂商模型 + 解析服务（TikHub/自定义）+ YouTube API + DeepSeek 工具 + ASR + `yt-dlp`/FFmpeg/剪映 + 本地 MCP 开关 |
| **全局能力** | AI 编导副驾 | 右侧抽屉 | **默认收起**，`Ctrl+L` 或顶栏按钮随时滑出，感知全部 12 页上下文并调用完整工具集 |
| **全局能力** | 本地 MCP Server | 后台可选服务 | 默认关闭；设置页一键开启，仅监听 `127.0.0.1`，强 Bearer Token 校验，供 Claude Code / Codex / Cursor 读写工作台 |

---

## 2. 不可突破的红线与防偷懒/防作弊合同

> 违反以下任意一条，对应 Wave 直接判失败返工：

1. **零假数据 / 零假按钮 / 零 SaaS 收费壳**：
   - 严禁在生产代码中预置竞品素材/博主/新闻假数据、严禁 `fixtureEngine` / `mockResponse`、严禁出现竞品名称（`明日之星`、`laowangba`、`浙ICP备`、`凹印艾恩际`）、会员/积分/邀请返利或「本地副本未接入」「开发中」「用 CLI 操作」等敷衍提示。
   - 缺失数据（粉丝、点赞、收藏、评论、转发、阅读、播放）在数据库严格存 `NULL`，前端统一显示 `—`，绝不伪造 `0`，且 `NULL` 不得进入低粉高赞筛选或导致除零 `NaN`。
2. **合规与安全红线**：
   - 主窗口永远保持 `contextIsolation: true, sandbox: true, nodeIntegration: false, webSecurity: true, webviewTag: false`。
   - **合规官方创作者后台快捷窗口**：仅允许在独立安全的 `BrowserWindow` 中加载白名单内的 7 大官方创作者后台域名，**严禁调用 `executeJavaScript` 注入脚本、严禁自动化点击代发、严禁绕过登录/验证码/反爬**。
   - **密钥安全**：所有模型 Key、DeepSeek Key、TikHub/自定义解析 Token、YouTube API Key、公众号 AppSecret、本地 MCP Bearer Token 必须存 Electron `safeStorage`，绝不明文写 SQLite 或日志，绝不向渲染进程返回完整明文（除用户主动点「复制 MCP 配置」时由主进程经剪贴板受控复制或一次性明文展示）。
   - **全路径 SSRF 拦截**：所有外部请求（分享短链每一跳 302、RSS/Atom、GitHub/YouTube/第三方 API、网页抓取、封面下载）均必须经过 `assertSafeExternalUrl`（拦截 IPv4 私网/回环、IPv6 `::1`/`fc00::/7`/`fe80::/10`、IPv4-mapped IPv6 `[::ffff:7f00:1]` 及点分格式）。
   - **本地 MCP 安全边界**：严格绑定 `127.0.0.1`（禁止 `0.0.0.0`），强校验 `Authorization: Bearer <token>`（使用 `crypto.timingSafeEqual`），默认关闭；任何 MCP 写入稿件的操作必须写入新版本快照，严禁破坏性删除工作区文件。
3. **零原生 C++ 编译依赖与零类型逃逸**：
   - 严禁新增 `better-sqlite3`、`canvas`、`sharp`、`puppeteer` 等原生编译或超重依赖；3:4 卡片 `1080×1440` PNG 导出必须用 Electron 主进程离屏 `BrowserWindow` + `capturePage()`；表格导入支持 `.csv` / `.tsv` + 纯 JS `.xlsx` 解析（如需解析 `.xlsx` 仅允许零原生依赖的纯 JS 解析或 `fflate`/ZIP XML 解析）。
   - 全仓 `0` 处 `as any` / `@ts-ignore` / `@ts-expect-error` / `shell: true` / `execSync` / `eval` / `new Function`。
   - 渲染进程严禁导入 Node 内置模块、Electron 或 `@mediadesk/engine`。

---

## 3. 竞品级全局视觉系统与 4 大分组外壳蓝图

### 3.1 精确 Design Tokens（重写 `packages/desktop/src/renderer/src/styles/tokens.css`）

```css
:root {
  /* 画布与精雕表面 */
  --md-canvas: #eaeef4;
  --md-sidebar: #fdfdfc;
  --md-surface: #ffffff;
  --md-surface-2: #f8fafc;
  --md-surface-soft: #f1f5f9;
  --md-warm-paper: #faf9f5;

  /* 线条与层次 */
  --md-line: rgba(15, 23, 42, 0.09);
  --md-line-strong: rgba(15, 23, 42, 0.16);
  --md-hairline: rgba(15, 23, 42, 0.06);

  /* 文字 */
  --md-ink: #0f172a;
  --md-ink-2: #1e293b;
  --md-sub: #475569;
  --md-muted: #64748b;
  --md-placeholder: #94a3b8;

  /* 墨黑主色 + 暖橙高亮 + 翡翠绿语义 */
  --md-primary: #0f172a;
  --md-primary-hover: #1e293b;
  --md-spark: #ea580c;
  --md-spark-deep: #c2410c;
  --md-spark-soft: #fff7ed;
  --md-spark-border: rgba(234, 88, 12, 0.26);

  --md-ok: #047857;
  --md-ok-soft: #ecfdf5;
  --md-ok-border: #a7f3d0;
  --md-warn: #b45309;
  --md-warn-soft: #fffbeb;
  --md-warn-border: #fde68a;
  --md-danger: #b91c1c;
  --md-danger-soft: #fef2f2;
  --md-danger-border: #fecaca;
  --md-wechat: #07c160;

  /* 平台微标色 */
  --md-plat-douyin: #111827;
  --md-plat-xhs: #e11d48;
  --md-plat-bili: #0284c7;
  --md-plat-channels: #d97706;
  --md-plat-yt: #dc2626;
  --md-plat-wechat: #059669;
  --md-plat-github: #334155;

  /* 圆角与多层次实体阴影 */
  --md-radius-xl: 20px;
  --md-radius-lg: 16px;
  --md-radius-md: 12px;
  --md-radius-sm: 8px;
  --md-radius-pill: 999px;

  --md-shadow-card:
    inset 0 1px 0 rgba(255, 255, 255, 0.94),
    0 1px 2px rgba(15, 23, 42, 0.05),
    0 10px 26px -14px rgba(15, 23, 42, 0.09);
  --md-shadow-hover:
    inset 0 1px 0 rgba(255, 255, 255, 0.96),
    0 4px 12px -2px rgba(15, 23, 42, 0.07),
    0 18px 36px -16px rgba(15, 23, 42, 0.13);
  --md-shadow-btn:
    inset 0 1px 0 rgba(255, 255, 255, 0.18),
    0 2px 6px rgba(15, 23, 42, 0.18);
  --md-shadow-modal:
    0 24px 56px -16px rgba(15, 23, 42, 0.2),
    0 4px 12px -2px rgba(15, 23, 42, 0.08);

  /* 字体与壳层尺寸 */
  --md-font-sans: "PingFang SC", "HarmonyOS Sans SC", "Microsoft YaHei", "Segoe UI", system-ui, sans-serif;
  --md-font-mono: "GeistMono", "JetBrains Mono", "Cascadia Mono", Consolas, ui-monospace, monospace;
  --md-ease: cubic-bezier(0.22, 1, 0.36, 1);
  --md-sidebar-w: 232px;
  --md-sidebar-collapsed-w: 68px;
  --md-topbar-h: 56px;
  --md-copilot-w: 380px;
}
```

### 3.2 壳层结构与视觉规范（`1440×900` 与 `1280×800` 零横向溢出）
- **左导航栏（`232px`，可折叠至 `68px`）**：
  - 顶部品牌区：极简几何 SVG 标识 + `MediaDesk` + 副标 `发现 · 拆解 · 创作` + 折叠按钮。
  - 4 个清晰分组（组标题 `11px` `#64748B`，组间 `1px solid var(--md-hairline)` 分割线）：
    - `数据中心`：数据总览 / 超爆选题（带条数） / 热门资讯 / 账号数据
    - `拆解中心`：跟踪对标博主 / 视频深度拆解
    - `文案中心`：我的选题（带条数） / 短视频文案（带条数） / 公众号文案 / 贴图制作（带条数）
    - `制作与发布`：剪辑与剪映 / 视频矩阵发布
  - 底部固定区：`账号人设`、`设置`、本地 MCP 运行态微指示（仅开启时显绿点 `MCP :端口`）。
  - 严禁火焰粒子 `<canvas>`、`animate-pulse`、浮夸渐变气泡。
- **顶栏（`56px`）**：
  - 左：面包屑（常规页：`工作空间 / 当前页`；沉浸画布页：`工作空间 / 父栏目 / 当前文档` + 返回按钮）。
  - 右：可选账号上下文切换下拉（`全部账号` / 具体账号人设）+ 模型连通态胶囊（点直达设置）+ `AI 副驾 (Ctrl+L)` 切换按钮。
- **日历式页头（常规列表页显示，沉浸画布页隐藏）**：
  - 左：紧凑日历块（`48×52px` 白卡圆角 `12px`，顶栏小字月份如 `12月`，中大字日号如 `9`，底小字星期如 `周三`）+ 分类眉标（如 `拆解中心`）+ `24px` 墨黑标题 + 一行清晰功能副标题。
  - 右：该页 1–2 个核心主操作按钮。
- **AI 编导副驾（默认收起）**：`copilotOpen` 初始为 `false`，点顶栏按钮或按 `Ctrl+L` 平滑滑出 `380px` 右侧面板，实时注入当前页面路由、选中项目/拆解报告/博主/贴图上下文。

---

## 4. 核心引擎一：四层混合 App 分享链接/口令解析 + 多平台爆款自动拉新

### 4.1 四层分享链接解析引擎（`packages/engine/src/resolver/`）

所有带 URL/分享口令粘贴框的页面（超爆选题、视频深度拆解、跟踪对标博主、我的选题）统一调用 `engine.resolver.resolve(rawInput, { extractTranscript?: boolean, fetchComments?: boolean })`。

#### Layer 1：分享口令清洗与 SSRF 安全 302 还原（`share-text.ts` + `redirect.ts`）
- **口令解析必须通过以下 5 类真实测试样例**：
  1. 抖音口令：`7.89 复制打开抖音，看看【某某的作品】今天教你一个AI神技 https://v.douyin.com/iRNBxyz1/ e@O.kP` → 提取 `https://v.douyin.com/iRNBxyz1/` + `hintTitle: "今天教你一个AI神技"` + 302 还原 `douyin.com/video/<id>`。
  2. 小红书口令：`54 阿康发布了一篇小红书笔记 😆 abc 😆 http://xhslink.com/a/xyz123，复制本条信息，打开【小红书】App` → 提取 `http://xhslink.com/a/xyz123` + 302 还原 `xiaohongshu.com/explore/<noteId>`。
  3. B站口令：`【用AI做一个面试教练-哔哩哔哩】 https://b23.tv/abc1234` → 提取 `hintTitle` + 302 还原 `BV...`。
  4. YouTube：`https://youtu.be/dQw4w9WgXcQ` / `https://www.youtube.com/shorts/xxx` → 提取 11 位 `videoId`。
  5. 公众号：`https://mp.weixin.qq.com/s/...` → 识别为 `wechat`。
- **302 跳转安全**：最多跟踪 5 跳，使用 `redirect: 'manual'`，**每一跳在请求前必须调用 `assertSafeExternalUrl(nextUrl)`**。

#### Layer 2：官方 / 公开免费直解（零额外付费 Key，开箱即用）
- **B站（`bilibili.ts`）**：`GET https://api.bilibili.com/x/web-interface/view?bvid=${itemId}`（取标题、UP主、头像、封面、时长、播/赞/藏/评/转、简介）；UP 主主页走 `GET https://api.bilibili.com/x/web-interface/card?mid=${uid}`。
- **YouTube（`youtube.ts`）**：
  - 未配 YouTube API Key 时：走公开 `https://www.youtube.com/oembed?url=...&format=json` 取标题/作者/封面；
  - 已配 YouTube Data API v3 Key 时：调用 `https://www.googleapis.com/youtube/v3/videos?part=snippet,statistics,contentDetails&id=${itemId}&key=${key}` + 频道接口取精准播放/点赞/评论/订阅粉丝/ISO8601 时长！
- **公众号文章（`wechat-article.ts`）**：安全抓取 HTML，提取 `msg_title` / `og:title`、`nickname`、`og:image`、发布时间与 `#js_content` 清洗后纯文本（直接作为 `transcript`, `transcriptSource: 'article_body'`）。

#### Layer 3：可选第三方合规聚合解析 API（抖音 / 小红书秒出全量赞藏粉 + 评论 + 无水印音视频）
设置页配置 `parserProvider: 'off' | 'tikhub' | 'custom'`（密钥存 `safeStorage`）：
- **`tikhub` 模式**（默认 `https://api.tikhub.io`，`Authorization: Bearer <token>`）：
  - 抖音单视频：`/api/v1/douyin/web/fetch_one_video_by_share_url?share_url=...`
  - 抖音评论：`/api/v1/douyin/web/fetch_video_comments?aweme_id=...&count=50`
  - 抖音博主与作品：`/api/v1/douyin/web/handler_user_profile` + `/api/v1/douyin/web/fetch_user_post_videos`
  - 小红书笔记与评论：`/api/v1/xiaohongshu/web/get_note_info_v2` + `/api/v1/xiaohongshu/web/get_note_comments`
  - 小红书博主与作品：`/api/v1/xiaohongshu/web/get_user_info` + `/api/v1/xiaohongshu/web/get_user_notes`
  - 拿到无水印音视频直链且 `extractTranscript: true` 时，下载临时音频（上限 50MB + SSRF 校验）送 `AsrService` 生成真实逐字稿并自动清理临时文件。
- **`custom` 通用端点模式**：向用户配置的 `itemEndpointUrl` / `creatorEndpointUrl` 发送 `POST { rawInput, url, canonicalUrl, platform, kind, fetchComments }` + 自定义鉴权头，接收符合 `ResolvedContentItem` / `ResolvedCreatorProfile` JSON 契约的数据，不锁任何厂商。

#### Layer 4：本机 `yt-dlp` + `ffmpeg` + ASR 兜底 & 诚实降级确认弹窗（`ytdlp.ts`）
- `desktop/src/main/tool-detect.ts` 新增自动探测 `yt-dlp`（支持设置页手动指定路径与重新检测）。
- 未配置第三方解析但检测到 `yt-dlp` 时：通过 `execFile(ytDlpPath, ['--dump-single-json', '--no-playlist', '--no-warnings', canonicalUrl], { timeout: 30_000 })` 拉取元信息；需要口播时通过 `yt-dlp -x --audio-format mp3 --max-filesize 50M` 抽取音频交由 `AsrService` 转写。
- **诚实降级（`status: 'partial'`）**：若受平台风控且未配第三方解析与 `yt-dlp`，尝试安全读取 OG 标签 / DeepSeek Fetch，保留口令提取的标题、平台与规范 URL，在 `missingHints` 写明原因，前端弹出**「解析结果确认与接续弹窗」**，一键提供：①「拖入本地视频走 ASR 提取口播」②「粘贴口播文本立即拆解」③「先保存基础信息入库」。

### 4.2 超爆选题 8 大栏目自动拉新引擎（`packages/engine/src/radar/discover-sync.ts`）

在「超爆选题」页顶部提供 8 大栏目 Tab，并内置一键「拉取最新爆款」真实拉新器（**首次打开不静默发网，由用户点击拉新触发**）：

| 栏目键 | 栏目名称 | 真实拉新数据源（零假数据） |
| :--- | :--- | :--- |
| `douyin` | 抖音爆款 | 第三方聚合解析搜索（若已配） / DeepSeek 联网搜抖音爆款 / 分享口令与 CSV 导入 |
| `xiaohongshu` | 小红书爆款 | 第三方聚合解析搜索（若已配） / DeepSeek 联网搜小红书爆款 / 分享口令与 CSV 导入 |
| `github` | GitHub 项目 | **GitHub 官方公开 API** `GET https://api.github.com/search/repositories?q=created:>=<14天前>+stars:>=50&sort=stars&order=desc&per_page=30`（可选填 GitHub Token 提高限额；映射 stars→点赞、forks→收藏，零 Key 直接可用！） |
| `youtube` | YouTube | **YouTube Data API v3** `search.list` + `videos.list`（按关键词/近期高热视频，配 Google API Key 即可全量拉回真实封面/播放/点赞/评论/时长） |
| `checklist` | 清单类视频 | 自动筛选库内标题含数字清单特征（如 `3步/5个/10款/清单/合集/盘点`）的作品，或用 DeepSeek 搜清单类爆款 |
| `aigc` | AIGC | 自动按分类 `AIGC / AI视频 / AI生图` 过滤，并支持 DeepSeek 搜 AIGC 近期案例 |
| `zhishi` | 知识大赏 | 自动按高藏赞比（`collects / likes >= 0.5` 且非空）精选干货知识类素材 |
| `lowfan` | 低粉高赞 | 严格筛选 `fans IS NOT NULL AND fans < 5000 AND likes IS NOT NULL AND likes >= 500` 的黑马爆款 |

---

## 5. 核心引擎二（写死契约）：8 章节视频深度拆解 + 评论区 AI 分析

> **严禁缩水**：`packages/engine/src/deconstruct/deep-report.ts` 必须严格使用下列 Zod Schema 校验 `pi` 的结构化 JSON 输出，失败自动做一次 JSON 修复重试，绝不返回残缺对象。

### 5.1 完整 `DeepBreakdownReportSchema`（一字不差写死）

```ts
import { z } from 'zod';

export const BreakdownStageColorSchema = z.enum([
  '#f97316', // 橙 = 开场钩子
  '#a855f7', // 紫 = 痛点铺垫
  '#3b82f6', // 蓝 = 核心主体
  '#ef4444', // 红 = 反转避坑
  '#10b981', // 绿 = 结尾收口
]);

export const DeepBreakdownReportSchema = z.object({
  // 一、核心结论（先给判断）
  coreConclusion: z.object({
    viralMechanism: z.string().min(10),       // 爆款核心机制
    bestActionsToCopy: z.string().min(10),    // 最值得抄的动作
    forbiddenBoundaries: z.string().min(10),  // 不能照搬的合规/事实边界
    transcriptSourceLabel: z.string().min(2), // 如 '真实口播ASR' / '官方字幕' / '手工逐字稿' / '文章正文'
  }),

  // 二、量化基本面与时长分配
  quantitative: z.object({
    totalChars: z.number().int().nonnegative(),
    durationSec: z.number().int().positive(),
    durationLabel: z.string(),                // 如 '02:19'
    speechRateCharsPerSec: z.number().positive(),
    sentenceCount: z.number().int().positive(),
    avgCharsPerSentence: z.number().int().positive(),
    isDurationEstimated: z.boolean(),
    basisNote: z.string(),                    // 明确说明测量/估算依据，声明不编造帧差与响度
  }),

  // 三、文案架构与表达机制精读
  copyArchitecture: z.object({
    archetypeTag: z.string(),                 // 如 '痛点实操型'
    flowChainText: z.string(),                // 如 '反差痛点→单案例实操→产物与边界→SOP复盘→价值升华'
    overview: z.string(),
    openingHook: z.object({
      hookType: z.string(),                   // 如 '反差痛点钩'
      quote: z.string(),
      analysis: z.string(),
      catalogExpectation: z.string(),
    }),
    transitions: z.object({
      techniqueTag: z.string(),               // 如 '复读/追问'
      items: z.array(z.object({
        fromTo: z.string(),
        sentence: z.string(),
        whyItWorks: z.string(),
      })).min(2),
    }),
    metaphorsAndCases: z.object({
      styleTag: z.string(),
      mainMetaphor: z.string(),
      runningExample: z.string(),
      teasingBoundary: z.string(),
      goldenQuotes: z.array(z.string()).min(1),
    }),
    toneAndCompliance: z.object({
      toneFingerprint: z.string(),
      concreteNumbers: z.array(z.string()),
      complianceRisks: z.array(z.string()).min(1),
    }),
  }),

  // 四、全片逐字稿与句子地图（必须 5 段，pct 合计 100）
  stages: z.array(z.object({
    id: z.string(),                           // 'stage-1' .. 'stage-5'
    rangeLabel: z.string(),                   // '00:00 - 00:37'
    pct: z.number().int().min(5).max(60),     // 百分比整数，前端直接作 flex-basis
    name: z.string(),                         // '开场钩子' 等
    kind: z.string(),                         // '反差痛点钩' / '层层递进'
    roleTag: z.enum(['hook', 'body', 'cta']), // 用于「全部 / 钩子 / 转化」筛选
    color: BreakdownStageColorSchema,
    purpose: z.string(),                      // 这段干什么
    transcriptSegment: z.string().min(10),    // 逐字稿原文片段
    timeMarks: z.array(z.object({
      time: z.string(),                       // '00:04'
      note: z.string(),
    })).min(1),
    reusableStructureTip: z.string(),
  })).min(3).max(6),

  // 五、视觉构件与拍摄建议
  visualAndShots: z.object({
    formatSummary: z.string(),                // 如 '真人口播 + 录屏步骤 + 关键卡片'
    pacingAdvice: z.string(),
    subtitleAndAudioRule: z.string(),
    shots: z.array(z.object({
      title: z.string(),
      timeRange: z.string(),
      visualSpec: z.string(),
    })).min(3),
  }),

  // 六、可复用填空模板（{槽位}）
  fillBlankTemplate: z.object({
    templateName: z.string(),
    steps: z.array(z.object({
      stepName: z.string(),
      secRange: z.string(),
      patternWithSlots: z.string(),           // 必须含 {槽位} 占位
      functionNote: z.string(),
    })).min(3),
    hardConstraints: z.array(z.string()).min(2),
  }),

  // 七、定位差异化升级与分段结构
  differentiation: z.object({
    boundAccountName: z.string().nullable(),
    upgradeActions: z.array(z.string()).min(2),
    structureNodes: z.array(z.string()).min(3).max(6), // 与第八章 newScriptSegments 一一对应！
    shootingPlaybooks: z.array(z.object({
      label: z.string(),                      // '拍法 1' / '拍法 2' / '拍法 3'
      suitableScene: z.string(),
      howToShoot: z.string(),
      hookAndConversion: z.string(),
    })).length(3),
  }),

  // 八、直接开拍 · 新逐字稿
  readyToShoot: z.object({
    recommendedTitle: z.string(),
    customProductPrompt: z.string().nullable(), // 若用户做了产品定制重写则记录产品词
    totalChars: z.number().int().positive(),
    estimatedDurationLabel: z.string(),
    segments: z.array(z.object({
      no: z.string(),                         // '01' .. '05'
      name: z.string(),
      timeRange: z.string(),
      charCount: z.number().int().positive(),
      directorCue: z.string(),                // 机位/画面提示
      spokenText: z.string().min(10),
    })).min(3).max(6),
  }),
});
```

### 5.2 必须写死的两个交互联动机制（前端 `VideoBreakdownReportView.tsx`）
1. **第四章「5 色节奏比例尺」联动**：
   - 顶部横向条按每个 `stage.pct` 渲染 `style={{ flex: \`0 0 ${stage.pct}%\`, background: stage.color }}`；
   - 点击任意色段 → 设置 `activeStageId = stage.id`，调用 `stageRefs.current[stage.id]?.scrollIntoView({ behavior: 'smooth', block: 'center' })`，并给对应段落卡片加 `is-highlighted` 暖橙描边高亮 `1.8s`；
   - 上方筛选胶囊切换 `全部 / 钩子 (roleTag==='hook') / 转化 (roleTag==='cta')` 实时过滤第四章段落，且提供「复制纯文本逐字稿」。
2. **第七章「结构链」联动第八章「新逐字稿」**：
   - 第七章渲染横向按钮链 `01 节点 → 02 节点 → ...`；
   - 点击第 `i` 个结构节点 → 设置 `activeScriptIdx = i`，自动平滑滚动到第八章对应索引的 `segments[i]` 卡片并高亮描边！
3. **第八章「按我的产品一键重写」与四大跳转闭环**：
   - 输入框填入自己的产品/行业/门店（如「同城私房烘焙店引流」），点击「按我的产品重写逐字稿」→ 调用 `engine.deconstruct.rewriteBreakdownScript(reportId, { productContext, accountId })` 经 `pi` 重写 `readyToShoot` 并持久化更新。
   - 4 个直达动作按钮全部真实接通：
     - `一键复制新稿` → 复制完整口播稿至剪贴板
     - `下载提词稿 .txt` → 保存 `teleprompter.txt` 或直接打开全屏提词器
     - `送入短视频文案画布 →` → 创建新 `project`（`origin_mode: 'breakdown'`）写入 `script.md` 并直接跳转「短视频文案」沉浸画布
     - `去做 3:4 贴图` → 用本报告新稿自动初始化一份 6 张 `card_deck` 并直达「贴图制作」画布！

### 5.3 评论区 AI 分析 Schema（`CommentAnalysisSchema`）
```ts
export const CommentAnalysisSchema = z.object({
  sampleCount: z.number().int().positive(),
  painPoints: z.array(z.object({
    keyword: z.string(),
    frequencyHint: z.string(),
    representativeQuote: z.string(),
    angleOpportunity: z.string(),
  })).min(2),
  unansweredQuestions: z.array(z.object({
    question: z.string(),
    audienceIntent: z.string(),
    suggestedVideoTitle: z.string(),
  })).min(1),
  controversies: z.array(z.string()),
  recommendedTopics: z.array(z.object({
    title: z.string(),
    hook: z.string(),
    whyItWorks: z.string(),
  })).length(3),
});
```

---

## 6. 核心引擎三（写死契约）：短视频 5 步合规高亮、5 维爆款雷达与全屏提词器

### 6.1 过审合规扫描引擎（`packages/engine/src/writing/compliance.ts`）
- **双层检测（本地确定性词库秒扫 + `pi` 语境深度复核）**：
  - 本地内置 5 大合规高危词库（JSON 规则模块，零延迟）：
    1. `extreme`（极限/绝对化）：`最全、全网第一、全网最低、绝对、100%、百分百、顶级、国家级、唯一、永久、彻底根治、零风险、包过、必涨`
    2. `traffic_diversion`（站外硬导流）：`加微信、加V、私信领、主页加群、扫码进群、点击左下角加我、VX、微信号、扣1发链接`
    3. `income_promise`（夸大收益承诺）：`躺赚、日入过万、月入十万、稳赚不赔、暴富、无脑赚钱、轻松翻倍`
    4. `medical_claim`（医疗/功效违规）：`包治、根治、抗癌、防癌、减肥神效、降三高、一抹就好`
    5. `account_taboo`（当前关联账号人设自定义的 `taboo_words`）
  - 返回精确字符区间 `{ id, start, end, matchedText, category, severity: 'high'|'medium', reason, safeReplacement }`；
  - 支持点击「AI 深度语境合规扫描」调用 `pi` 识别隐性夸大断言与替用户下结论的话术并给出更自然的替换句；
  - 前端正文预览区用高亮 `<mark>` 精准标红/标黄所有命中区间，右侧列清单支持**单条一键替换**或**全部一键安全修复**（修复前自动保存版本快照）。

### 6.2 5 维爆款打分 Schema 与 SVG 雷达图（`packages/engine/src/writing/viral-score.ts`）
```ts
export const ViralScoreSchema = z.object({
  totalScore: z.number().int().min(0).max(100),
  gradeLabel: z.enum(['待打磨', '可发布', '潜力爆款', '高爆款潜质']),
  estimatedSec: z.number().int().positive(), // 按 3.8 字/秒实算
  dimensions: z.object({
    hookPower: z.object({ score: z.number().int().min(0).max(100), comment: z.string() }),      // 黄金前3秒钩子
    infoDensity: z.object({ score: z.number().int().min(0).max(100), comment: z.string() }),    // 信息密度与干货值
    emotionArc: z.object({ score: z.number().int().min(0).max(100), comment: z.string() }),     // 情绪反差与节奏
    oralFluency: z.object({ score: z.number().int().min(0).max(100), comment: z.string() }),    // 口语顺滑与去AI味
    conversionCta: z.object({ score: z.number().int().min(0).max(100), comment: z.string() }),  // 互动转化引导
  }),
  actionableFixes: z.array(z.object({
    dimension: z.string(),
    issue: z.string(),
    suggestion: z.string(),
  })).min(2).max(5),
});
```
- 前端用纯手写轻量 SVG 渲染正五边形 5 维雷达图（零 `echarts`/`chart.js` 重依赖），并附「按诊断建议一键优化一版」按钮。

### 6.3 全屏滚屏提词器模式（`TeleprompterModal.tsx`）
- 在短视频画布第 5 步及 8 章节拆解页均可一键打开：
  - 深色护眼全屏层（`#0B0F17` 背景 + `#F8FAFC` 高对比大字，中央红橙阅读准星线）；
  - 实时控制栏：字号滑块（`28px–72px`）、滚动速度（`1–10` 档，`requestAnimationFrame` 平滑滚动）、**水平镜像翻转**（适配专业分光玻璃提词器硬件）、行距切换、播放/暂停（快捷键 `Space`）、速度微调（`↑/↓`）、重头开始（`R`）、退出（`Esc`）。

---

## 7. 核心引擎四（写死模板与导出范式）：3:4 小绿书贴图 5 套模板与 1080×1440 PNG 导出

### 7.1 卡片数据结构（`packages/engine/src/cards/types.ts`）

```ts
export type CardThemeId =
  | 'editorial_paper'  // 纸感杂志（暖白纸底 + 墨黑衬线标题 + 陶橙序号）
  | 'swiss_minimal'    // 瑞士极简（纯白网格 + 粗黑分割线 + 极简序号）
  | 'warm_spark'       // 暖橙笔记（奶油底 + 暖橙高亮胶囊 + 清爽要点框）
  | 'ink_tech'         // 墨黑极客（深石墨黑底 + 银白文字 + 橙绿代码风高亮）
  | 'clean_tutorial';  // 清爽教程（雾蓝白底 + 步骤编号卡片 + 清晰层次）

export interface CardSlide {
  id: string;
  index: number;                              // 1..N (渲染为 P01..P0N)
  kind: 'cover' | 'step' | 'list' | 'quote' | 'summary';
  kicker: string;                             // 页眉小标（如 'STEP 01 · 核心痛点'）
  heading: string;                            // 主标题（≤24字）
  body: string;                               // 精简正文
  bullets: string[];                          // 要点列表（0–5条）
  highlightBox: string;                       // 可选金句/提示高亮块
  imageDataUrl?: string | null;               // 预览/导出内嵌的本地生成配图（安全 data URL）
  imageRelPath?: string | null;               // 工作区相对路径
  footnote: string;                           // 底部角注（如账号名或合集名）
}
```

### 7.2 写死的 5 套 3:4 卡片自包含 HTML/CSS 渲染规范（`packages/engine/src/cards/templates.ts`）

> **硬性要求**：前端实时预览（`iframe srcDoc` 缩放适配）与主进程离屏导出 `1080×1440` PNG **必须调用同一个 `renderCardSlideHtml(slide, themeId, totalCount)` 函数**，确保预览与导出的 PNG **100% 像素一致**！所有文本严格经 `escapeHtml()` 转义，禁止加载任何远程字体或外部 URL。

```ts
// packages/engine/src/cards/templates.ts — 必须按此 5 套主题配色与版式完整实现
export const CARD_THEMES: Record<CardThemeId, {
  name: string;
  desc: string;
  bg: string;
  cardBg: string;
  ink: string;
  sub: string;
  accent: string;
  accentSoft: string;
  border: string;
  isDark: boolean;
}> = {
  editorial_paper: {
    name: '纸感杂志',
    desc: '暖米纸底 · 出版级留白与陶橙点缀',
    bg: '#F7F4EE',
    cardBg: '#FFFDF9',
    ink: '#1C1917',
    sub: '#57534E',
    accent: '#C96442',
    accentSoft: '#F9ECE6',
    border: '#E5DFD5',
    isDark: false,
  },
  swiss_minimal: {
    name: '瑞士极简',
    desc: '高对比黑白秩序 · 醒目序号与粗横线',
    bg: '#FFFFFF',
    cardBg: '#F8FAFC',
    ink: '#0F172A',
    sub: '#475569',
    accent: '#0F172A',
    accentSoft: '#E2E8F0',
    border: '#CBD5E1',
    isDark: false,
  },
  warm_spark: {
    name: '暖橙笔记',
    desc: '小绿书爆款干货风 · 奶油底配暖橙高亮',
    bg: '#FFFBF5',
    cardBg: '#FFFFFF',
    ink: '#1E293B',
    sub: '#475569',
    accent: '#EA580C',
    accentSoft: '#FFF7ED',
    border: '#FED7AA',
    isDark: false,
  },
  ink_tech: {
    name: '墨黑极客',
    desc: '深石墨黑 · 适合 AI 工具与效率教程',
    bg: '#0F172A',
    cardBg: '#1E293B',
    ink: '#F8FAFC',
    sub: '#CBD5E1',
    accent: '#FB923C',
    accentSoft: 'rgba(251, 146, 60, 0.16)',
    border: 'rgba(248, 250, 252, 0.14)',
    isDark: true,
  },
  clean_tutorial: {
    name: '清爽教程',
    desc: '淡雾灰底 · 清晰步骤卡与翡翠绿提示',
    bg: '#F1F5F9',
    cardBg: '#FFFFFF',
    ink: '#0F172A',
    sub: '#475569',
    accent: '#047857',
    accentSoft: '#ECFDF5',
    border: '#CBD5E1',
    isDark: false,
  },
};
```

- **单卡固定逻辑画布尺寸**：`width: 540px; height: 720px; box-sizing: border-box; padding: 40px 36px 32px;`（离屏按 `deviceScaleFactor: 2` 截取即为标准高清 `1080×1440` 3:4 竖图！）。
- **版式区隔**：
  - `kind === 'cover'`（封面卡）：超大 `38px` 标题（`line-height: 1.25`）+ 醒目 `kicker` 顶部胶囊 + 居中配图槽（如有配图）或装饰分隔线 + 底部副标题与角注。
  - `kind === 'step' | 'list' | 'quote' | 'summary'`（内容卡）：顶栏左侧 `kicker` + 右侧等宽页码 `P02 / 06`；中部 `26px` 标题 + 精炼正文 + 编号要点卡片列表（每条白/暗底微卡片带圆角 `10px`）+ 底部高亮总结框 `highlightBox` + 页脚角注。

### 7.3 Electron 离屏无头 `1080×1440` PNG 批量导出范式（`packages/desktop/src/main/card-exporter.ts`）

```ts
// 严禁引入 canvas/sharp/puppeteer；直接复用 Electron 内置 Chromium 离屏渲染
// 1. 创建隐藏 BrowserWindow:
//    width: 540, height: 720, useContentSize: true, show: false,
//    webPreferences: {
//      offscreen: true, sandbox: true, contextIsolation: true,
//      nodeIntegration: false, webSecurity: true, javascript: false
//    }
// 2. 拦截 session 网络请求，仅允许 data: URL，杜绝任何外部请求
// 3. 对每张卡片：loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`)
//    等待 did-finish-load + 1 帧渲染后，调用:
//    const image = await win.webContents.capturePage({ x: 0, y: 0, width: 540, height: 720 });
//    const png = image.resize({ width: 1080, height: 1440, quality: 'best' }).toPNG();
//    （或通过 force-device-scale-factor=2 / CSS zoom: 2 在 1080x1440 离屏窗口直截真 2x 清晰 PNG！）
//    最佳高清晰度方案：直接创建 width: 1080, height: 1440 的 offscreen BrowserWindow，
//    在 HTML 根部施加 `transform: scale(2); transform-origin: 0 0; width: 540px; height: 720px;`，
//    capturePage() 直接产出无缩放失真的 1080×1440 真视网膜级 PNG！
// 4. 用 atomicWriteFile 写入 <workspace>/cards/<date>_<slug>/P01.png ... P0N.png，同时写出 deck.md
// 5. 完成后务必在 finally 中 win.destroy() 防止内存泄漏
```

---

## 8. 核心引擎五：可选本地 MCP Server 与合规官方创作者后台快捷窗口

### 8.1 可选本地 MCP Server（`packages/engine/src/mcp/server.ts`）
- **定位**：参考竞品开放平台，允许用户在本机开启后，让 Claude Code / Codex / Cursor 等外部 AI 客户端直接读写 MediaDesk 本地工作台。
- **架构与安全红线**：
  - 使用纯 Node `node:http` 实现标准 **MCP Streamable HTTP（JSON-RPC 2.0）**（`POST /mcp`，处理 `initialize`、`notifications/initialized`、`tools/list`、`tools/call`），**零额外第三方重型依赖**。
  - 严格监听 `127.0.0.1`（默认端口 `18765`，可在设置页修改 `1024–65535`）。
  - 首次开启时用 `crypto.randomBytes(24).toString('hex')` 生成本地 Bearer Token 存入 `safeStorage`，每个请求强制校验 `Authorization: Bearer <token>`（`timingSafeEqual`）。
  - **默认关闭**；设置页提供「启用本地 MCP Server」开关、运行状态指示、重置 Token、以及「一键复制 MCP 客户端 JSON 配置」按钮。
- **暴露的 8 个真实 MCP 工具**：
  1. `mediadesk_list_references`（按平台/关键词/低粉查询超爆选题库）
  2. `mediadesk_resolve_link`（解析抖音/小红书/B站/YouTube/公众号分享口令）
  3. `mediadesk_list_topics`（按分组查询我的选题）
  4. `mediadesk_get_breakdown`（读取某条视频的 8 章节深度拆解报告）
  5. `mediadesk_list_projects`（列出短视频/公众号文案草稿）
  6. `mediadesk_read_script`（读取某项目当前主稿）
  7. `mediadesk_save_draft_version`（写入新版本快照到指定项目，**绝不直接覆写未保存人工稿**）
  8. `mediadesk_create_card_deck`（根据文案创建 3:4 贴图草稿供桌面端预览导出）

### 8.2 合规官方创作者后台快捷窗口（`packages/desktop/src/main/portal-window.ts`）
- 在「数据总览」「账号数据」「视频矩阵发布」页，点击对应平台的「打开官方后台 ↗」按钮，经 IPC `portal:open` 校验平台白名单后打开独立安全 `BrowserWindow`：
  - **严格 URL 白名单（7 大官方创作者中心）**：
    - `wechat`: `https://mp.weixin.qq.com/`
    - `xiaohongshu`: `https://creator.xiaohongshu.com/`
    - `douyin`: `https://creator.douyin.com/`
    - `channels`: `https://channels.weixin.qq.com/`
    - `bilibili`: `https://member.bilibili.com/`
    - `youtube`: `https://studio.youtube.com/`
    - `x`: `https://x.com/`
  - **安全配置**：`partition: 'persist:creator-portals'`（本机持久化登录态方便用户自己免重复登录），`sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true`；**严禁向该窗口注入任何 JS 脚本、严禁自动化操作页面 DOM 或代发内容**，所有登录、查看数据与最终发布完全由用户本人手动操作完成。

---

## 9. SQLite Migration v2 完整 DDL 与核心 IPC 通道表

### 9.1 SQLite Migration v2（追加到 `packages/engine/src/storage/db.ts`）

严格按下列 `version: 2` 迁移执行（确保已有 v1 数据库无损升级，新建数据库依次跑 v1→v2）：

```sql
ALTER TABLE references_items ADD COLUMN platform TEXT NOT NULL DEFAULT 'web';
ALTER TABLE references_items ADD COLUMN category TEXT NOT NULL DEFAULT '待分类';
ALTER TABLE references_items ADD COLUMN cover_url TEXT;
ALTER TABLE references_items ADD COLUMN duration_sec INTEGER;
ALTER TABLE references_items ADD COLUMN collects INTEGER;
ALTER TABLE references_items ADD COLUMN status TEXT NOT NULL DEFAULT 'active';
ALTER TABLE references_items ADD COLUMN comment_analysis_json TEXT;
ALTER TABLE references_items ADD COLUMN deep_breakdown_json TEXT;

ALTER TABLE projects ADD COLUMN platform TEXT NOT NULL DEFAULT 'douyin';
ALTER TABLE projects ADD COLUMN origin_mode TEXT NOT NULL DEFAULT 'manual';
ALTER TABLE projects ADD COLUMN copy_step TEXT NOT NULL DEFAULT 'input';
ALTER TABLE projects ADD COLUMN compliance_json TEXT;
ALTER TABLE projects ADD COLUMN viral_score_json TEXT;

CREATE TABLE IF NOT EXISTS news_feeds (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  url TEXT NOT NULL UNIQUE,
  category TEXT NOT NULL DEFAULT 'AI资讯',
  enabled INTEGER NOT NULL DEFAULT 1,
  last_fetched_at TEXT,
  last_error TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS news_items (
  id TEXT PRIMARY KEY,
  feed_id TEXT REFERENCES news_feeds(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  url TEXT NOT NULL UNIQUE,
  source_name TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT '精选资讯',
  published_at TEXT NOT NULL,
  fetched_at TEXT NOT NULL,
  is_bookmarked INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS tracked_creators (
  id TEXT PRIMARY KEY,
  platform TEXT NOT NULL,
  uid TEXT,
  name TEXT NOT NULL,
  profile_url TEXT,
  avatar_url TEXT,
  ip_location TEXT,
  bio TEXT NOT NULL DEFAULT '',
  tags_json TEXT NOT NULL DEFAULT '[]',
  followers INTEGER,
  total_likes INTEGER,
  total_works INTEGER,
  deep_report_json TEXT,
  last_synced_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS creator_works (
  id TEXT PRIMARY KEY,
  creator_id TEXT NOT NULL REFERENCES tracked_creators(id) ON DELETE CASCADE,
  platform_item_id TEXT,
  title TEXT NOT NULL,
  url TEXT,
  cover_url TEXT,
  published_at TEXT,
  duration_sec INTEGER,
  views INTEGER,
  likes INTEGER,
  collects INTEGER,
  shares INTEGER,
  comments INTEGER,
  transcript TEXT,
  breakdown_json TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_creator_work_dedup
  ON creator_works(creator_id, platform_item_id) WHERE platform_item_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS topic_collections (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS topic_collection_items (
  collection_id TEXT NOT NULL REFERENCES topic_collections(id) ON DELETE CASCADE,
  reference_id TEXT NOT NULL REFERENCES references_items(id) ON DELETE CASCADE,
  added_at TEXT NOT NULL,
  PRIMARY KEY (collection_id, reference_id)
);

CREATE TABLE IF NOT EXISTS card_decks (
  id TEXT PRIMARY KEY,
  project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
  account_id TEXT REFERENCES accounts(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  deck_type TEXT NOT NULL DEFAULT 'cards',
  theme_id TEXT NOT NULL DEFAULT 'editorial_paper',
  publish_status TEXT NOT NULL DEFAULT 'unpublished',
  cards_json TEXT NOT NULL DEFAULT '[]',
  export_dir_rel_path TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS channel_accounts (
  id TEXT PRIMARY KEY,
  account_id TEXT REFERENCES accounts(id) ON DELETE SET NULL,
  platform TEXT NOT NULL,
  handle_name TEXT NOT NULL,
  platform_uid TEXT,
  profile_url TEXT,
  followers INTEGER,
  total_reads INTEGER,
  total_plays INTEGER,
  diagnosis_json TEXT,
  last_synced_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS channel_daily_snapshots (
  id TEXT PRIMARY KEY,
  channel_account_id TEXT NOT NULL REFERENCES channel_accounts(id) ON DELETE CASCADE,
  stat_date TEXT NOT NULL,
  followers INTEGER,
  new_followers INTEGER,
  reads INTEGER,
  plays INTEGER,
  created_at TEXT NOT NULL,
  UNIQUE(channel_account_id, stat_date)
);
```

### 9.2 新增 IPC 命名空间清单（全部走统一 `IpcResult<T>` 信封，主进程每文件 ≤ 260 行）
- `analytics:*`（`getOverview`, `listChannelAccounts`, `upsertChannelAccount`, `deleteChannelAccount`, `recordSnapshot`, `importSnapshotsCsv`, `syncOfficialChannel`, `diagnoseChannel`）
- `resolver:*`（`resolveInput`, `getConfig`, `saveConfig`, `testParser`）
- `discover:*`（`syncChannel`, `setItemStatus`, `exportCsv`, `analyzeComments`）
- `news:*`（`listFeeds`, `upsertFeed`, `deleteFeed`, `refreshFeeds`, `searchHot`, `listItems`, `toggleBookmark`, `toTopic`）
- `creators:*`（`list`, `getDetail`, `addFromUrl`, `addManual`, `update`, `delete`, `syncWorks`, `importWorksCsv`, `generateDeepReport`, `breakdownWork`）
- `breakdown:*`（`list`, `get`, `runFromInput`, `runFromLocalVideo`, `runFromText`, `rewriteForProduct`, `exportMarkdown`, `sendToCopy`, `sendToCards`）
- `topics:*`（`listCollections`, `createCollection`, `updateCollection`, `deleteCollection`, `listItems`, `assignToCollection`, `removeFromCollection`）
- `copy:*`（`scanCompliance`, `applyComplianceFixes`, `scoreViral`, `optimizeByScore`, `setCopyStep`）
- `cards:*`（`listDecks`, `getDeck`, `createDeck`, `generateSlides`, `updateDeck`, `deleteDeck`, `renderPreviewHtml`, `exportPngBatch`, `exportMarkdown`）
- `portal:*`（`openOfficialPortal`）
- `mcp:*`（`getStatus`, `saveConfig`, `start`, `stop`, `rotateToken`, `copyClientConfig`）

---

## 10. 12 大核心页面 + 底座页逐页 UI 布局与业务验收规格

1. **`HomeOverviewPage`（数据总览）**：顶区双栏 Bento（左总粉丝 Hero 卡 + 右 7/14/30 天 SVG 折线趋势图，维度切换 每日新增/总粉丝/阅读/播放）+ 中区 7 渠道账号矩阵（含一键打开官方后台/导入 CSV/快录）+ 底区近期创作与发布动态。
2. **`DiscoverMaterialsPage`（超爆选题）**：顶部全宽分享口令解析框 + 8 大栏目来源 Tab（带实时条数与一键「拉取最新」）+ 折叠分类胶囊 + 搜索/排序（综合/低粉高赞/粉丝/点赞/收藏/发布时间）/不合适/垃圾篓/导出 CSV + 竞品高密阅读流（序号+封面+标题外链+作者日期+赞藏粉+加入选题/评论AI分析/视频拆解/不合适）。
3. **`HotNewsPage`（热门资讯）**：分类胶囊 + 刷新订阅 + DeepSeek 联网热点 + RSS 管理弹窗（内置 5 路默认公开 AI/科技源）+ 左侧时间块时间线列表 + 原文/加入选题/去写稿。
4. **`SelfMediaDataPage`（账号数据）**：总览/作品明细切换 + 导入 CSV/Excel + 快录今日数据 + 同步公众号/YouTube 官方数据 + 4 KPI 卡 + 平台胶囊 + 单账号趋势图与一键 **AI 账号诊断** + 一键打开官方后台。
5. **`TrackedCreatorsPage`（跟踪对标博主）**：顶部平台单选 + 主页链接/口令解析控制台 + Master-Detail 双栏（左 296px sticky 目录 + 右大牌数据头卡 & Sparkline + 3 Tab：`作品集合`[卡片 TOP5 置顶 / 详细数据表双视图 + 右侧作品详情抽屉]、`数据概览`[30 天发布数/中位数/≥2×爆款绿色柱状图/爆款清单 & 评赞比 Top5]、`深度拆解报告`）。
6. **`VideoBreakdownPage`（视频深度拆解）**：入口页（口令粘贴框 + 拖本地视频/粘口播 + 最新拆解 Hero 大卡 + 历史库）与全屏 8 章节详情报告页（完全按 §5 渲染 8 大模块、5 色比例尺滚动联动、结构链高亮联动新逐字稿、产品定制重写、评论区 AI 分析 Tab、导出 `.md`、转文案/提词器/贴图）。
7. **`MyTopicsPage`（我的选题）**：分组目录（全部/未分组/自定义分组增删改）+ 双维分析状态下拉筛选（全部/双项完成/仅评论/仅拆解/待分析）+ 排序 + 双槽位选题卡片网格（左评论分析槽 + 右选题拆解槽 + 粉/赞/藏/藏赞比 4 格数据 + 分组芯片 + 转写稿）。
8. **`ShortVideoCopyPage`（短视频文案）**：列表页（状态胶囊 全部/创作中/待过审修复/已定稿 + 卡片/表格切换 + 每卡 5 步迷你进度条 + 字数/秒数/爆款分）与 5 步沉浸自由画布（输入 → AI 多版改写与去 AI 味 → 合规高亮扫描修复 → 5 维爆款打分雷达与优化 → 定稿/全屏滚动提词器/拍摄清单/直达剪映与贴图）。
9. **`WechatCopyPage`（公众号文案）**：可折叠 3 步公众号接入向导（`0/3→3/3` 自动高亮进度）+ 文章库 + 双栏安全排版画布（5 套主题 `sandbox=""` iframe 预览 + 6 标题/摘要/2.35:1 封面 + 复制富文本/导出 ZIP/官方 API 推草稿）。
10. **`CardsStudioPage`（贴图制作）**：严格对标竞品胶片检视台双栏（筛选/新建 4·6·8 张卡弹窗 + 左 310px 目录 + 右 3:4 分镜相纸胶片预览）与多图编辑画布（左分镜调序/AI 拆卡 + 中 5 套写死模板实时预览 + 右内容与配图编辑 + 顶栏一键批量导出 `1080×1440` 真视网膜 PNG 与 Obsidian Markdown）。
11. **`MediaEditPage`（剪辑与剪映）**：全面接入 v5.0 卡片质感，支持从短视频定稿一键带入，保留媒体探测、ASR 字幕编辑、多比例封面生图、AI 剪辑导演防幻觉重排与剪映专业版草稿导出。
12. **`VideoPublishPage`（视频矩阵发布）**：顶部 `发布台 / 发布记录与复盘` + 6 平台芯片 + 3 张规格提示卡 + 拖拽导入视频（自动 `ffprobe` 预检 + 自动截首帧）+ 竖横双封面 + 6 平台 AI 适配文案字数预检 + 一键生成合规导出包 & 打开官方创作者后台 + 24h/72h 复盘分析回写账号 `profile.md`。
13. **`AccountsPage` & `SettingsPage`**：全面融入 v5.0 视觉；设置页完整涵盖多厂商模型（含测试连接）、解析服务（TikHub/自定义 + 测试）、YouTube Data API、DeepSeek 工具、ASR、`yt-dlp`/FFmpeg/剪映探测、工作区目录、以及**本地 MCP Server 开关与一键复制客户端 JSON 配置**。

---

## 11. 业务逻辑精确实现蓝图（服务方法签名、确定性算法、Prompt 与跨页联动）

> **本章目的**：杜绝「前端画了壳、后端逻辑写漏或写错算法」。DeepSeek 必须严格按下列文件布局、服务签名、确定性数学/文本算法、Prompt 模板与跨页数据流实现全部业务逻辑，并在对应 `packages/engine/test/*.test.ts` 中逐项单测覆盖。

### 11.1 `MediaDeskEngine` 新增服务挂载总表（`packages/engine/src/index.ts`）

在保留 v4.0 现有服务的基础上，新增并挂载以下 7 个业务服务 + 1 个可选 MCP 控制器，全部共用同一个 `db`、`workspace`、`models`、`credentials` 与 `asr`：

| 文件路径 | 导出类 & 挂载名 | 核心方法签名（必须全部真实实现） |
| :--- | :--- | :--- |
| `engine/src/analytics/service.ts` | `AnalyticsService` (`engine.analytics`) | `getOverview(metric, rangeDays)`、`listChannelAccounts()`、`upsertChannelAccount(input)`、`deleteChannelAccount(id)`、`recordSnapshot(input)`、`importSnapshotsCsv(csvText)`、`syncOfficialChannel(channelAccountId)`、`diagnoseChannel(channelAccountId)` |
| `engine/src/resolver/service.ts` | `LinkResolverService` (`engine.resolver`) | `parseShareText(rawInput)`、`resolve(rawInput, opts)`、`resolveCreator(rawInput)`、`testParserConfig()` |
| `engine/src/radar/discover-sync.ts` | 集成进 `RadarService` (`engine.radar`) | `syncColumn(columnKey, opts)`、`listMaterials(filter)`、`setMaterialStatus(id, status)`、`exportMaterialsCsv(filter)`、`analyzeComments(refId, pastedText?)` |
| `engine/src/news/service.ts` | `NewsService` (`engine.news`) | `ensureDefaultFeeds()`、`listFeeds()`、`upsertFeed(input)`、`deleteFeed(id)`、`refreshFeeds(feedIds?)`、`searchHotNews(query)`、`listItems(filter)`、`toggleBookmark(id)`、`sendToTopic(newsId)`、`sendToShortCopy(newsId)` |
| `engine/src/creators/service.ts` | `CreatorsService` (`engine.creators`) | `list(filter)`、`getDetail(creatorId)`、`addFromUrl(url)`、`addManual(input)`、`update(id, patch)`、`delete(id)`、`syncWorks(creatorId)`、`importWorksCsv(creatorId, csvText)`、`computeOverview(creatorId, metric, query?)`、`generateDeepReport(creatorId)`、`breakdownWork(workId)` |
| `engine/src/topics/service.ts` | `TopicsService` (`engine.topics`) | `listCollections()`、`createCollection(name, desc)`、`updateCollection(id, patch)`、`deleteCollection(id)`、`listTopics(filter)`、`assignToCollection(refId, collectionId)`、`removeFromCollection(refId, collectionId)` |
| `engine/src/cards/service.ts` | `CardsService` (`engine.cards`) | `listDecks(filter)`、`getDeck(id)`、`createDeck(input)`、`generateSlides(deckId, sourceText, count)`、`updateDeck(id, patch)`、`deleteDeck(id)`、`renderSlideHtml(slide, themeId, total)`、`exportMarkdown(deckId)` |
| `engine/src/mcp/server.ts` | `LocalMcpServer` (`engine.mcp`) | `start(config)`、`stop()`、`status()`、`rotateToken()`、`buildClientConfigSnippet()` |

同时扩展现有两个服务：
- `engine/src/deconstruct/deep-report.ts`（挂在 `engine.deconstruct`）：`runDeepBreakdown(input)`、`rewriteBreakdownForProduct(refId, productContext, accountId?)`、`exportBreakdownMarkdown(refId)`、`sendBreakdownToCopy(refId)`、`sendBreakdownToCards(refId)`。
- `engine/src/writing/compliance.ts` & `viral-score.ts`（挂在 `engine.writing`）：`scanCompliance(projectId, text, useAi?)`、`applyComplianceFixes(projectId, content, fixIds)`、`scoreViral(projectId)`、`optimizeByScore(projectId)`、`setCopyStep(projectId, step)`。

### 11.2 必须严格写死的 7 项确定性业务算法（绝不交给 LLM 瞎算）

1. **量化基本面与时长计算（`deconstruct/deep-report.ts`）**：
   - `totalChars` = 去除空白与标点后的有效汉字/字母数字计数（由 TS 实算，**禁止让 LLM 编造字数**）；
   - `sentenceCount` = 按 `[。！？!?;\n]+` 切分后的非空句数，`avgCharsPerSentence = Math.max(1, Math.round(totalChars / sentenceCount))`；
   - 若外部解析或 `ffprobe` 提供了真实 `durationSec`，设 `isDurationEstimated = false`；否则按口播均速 `4.2` 字/秒估算 `durationSec = Math.max(10, Math.round(totalChars / 4.2))` 且 `isDurationEstimated = true`；
   - `stages[].pct` 经 LLM 输出后必须执行归一化校验：若总和不等于 `100`，按比例缩放并把差值补到最大段，确保前端比例尺严格占满 `100%` 不溢出不留白。
2. **合规词高亮替换防索引偏移算法（`writing/compliance.ts`）**：
   - 本地正则扫描合并当前账号 `taboo_words` 生成命中数组 `{ id, start, end, matchedText, category, severity, reason, safeReplacement }`；
   - 按 `start` 升序排列并消除重叠区间（若两区间重叠保留优先级更高或更长者）；
   - 执行批量「一键安全修复」时，**必须按 `start` 降序（从文本末尾往开头）逐条切片替换** `text.slice(0, hit.start) + hit.safeReplacement + text.slice(hit.end)`，彻底避免前段替换后导致后续 `start/end` 错位；替换前必须调用 `projects.saveScript(..., { forceSnapshot: true, label: '合规修复前备份' })`。
3. **对标博主中位数与 `≥2×` 爆款算法（`creators/service.ts`）**：
   - 仅纳入目标指标 `!== null && Number.isFinite(val)` 的作品样本；样本为空时所有统计返回 `null`（UI 显 `—`）；
   - `median(vals)`：升序后奇数取 `a[mid]`，偶数取 `Math.round((a[mid - 1] + a[mid]) / 2)`；
   - `hitThreshold = median > 0 ? median * 2 : null`；爆款判定 `hitThreshold !== null && val >= hitThreshold`；倍率 `median > 0 ? Number((val / median).toFixed(1)) : null`；
   - 评论/点赞比：`sumLikes > 0 ? Number(((sumComments / sumLikes) * 100).toFixed(1)) : null`；
   - 近 30 天发片数：基于 `published_at` 与当前本地日期差 `<= 30 * 86400_000` 统计。
4. **Bento 首页趋势图日期轴生成（`analytics/service.ts`）**：
   - 生成连续 `rangeDays`（7 / 14 / 30）天 `YYYY-MM-DD` 日期序列；
   - 对每一天按平台汇总已记录的快照值；**某天没有任何渠道快照时，该日值必须返回 `null`（SVG 折线图在该点断开或虚线跨越，严禁补 0 制造虚假暴跌）**；
   - `totalFollowers` 取各渠道账号最新一条非空 `followers` 之和（全部为空时返回 `null`）。
5. **零依赖纯 TS RSS 2.0 & Atom XML 解析器（`news/rss.ts`）**：
   - 默认内置 5 条可一键启用的公开科技/AI 订阅源（均为官方稳定公开源）：
     - OpenAI News: `https://openai.com/news/rss.xml`
     - Hugging Face Blog: `https://huggingface.co/blog/feed.xml`
     - TechCrunch AI: `https://techcrunch.com/category/artificial-intelligence/feed/`
     - The Decoder: `https://the-decoder.com/feed/`
     - Hacker News Frontpage: `https://hnrss.org/frontpage`
   - 纯 TS 解析器必须同时兼容 RSS 2.0（`<item>` + `<title>` / `<link>` / `<description>` / `<pubDate>`）与 Atom（`<entry>` + `<title>` / `<link href="..."/>` / `<summary>` / `<updated>`），正确剥离 `<![CDATA[...]]>`、HTML 标签与常见 HTML 实体（`&amp;`/`&lt;`/`&gt;`/`&quot;`/`&#39;`），按 `url` 去重入库；单个源超时（12s）或 403/5xx 时仅写入该源的 `last_error`，**绝不阻断其余订阅源刷新**。
6. **CSV / Excel 导入统一容错引擎（`radar/import.ts` + `analytics/service.ts` + `creators/service.ts`）**：
   - 完整支持 RFC 4180 多行引号字段 CSV、UTF-8 BOM 剥离、常见中英文表头别名映射（如 `标题/title`、`点赞/点赞数/likes`、`粉丝/粉丝数/fans/followers`、`收藏/收藏数/collects`、`链接/url`、`发布时间/published_at`）；
   - 中文数量单位自动解析：`3.7万` → `37000`、`1,234` → `1234`、`""` / `"—"` / `"-"` / `"未知"` → **`null`**（绝不转 0！）；
   - 若用户选择 `.xlsx` 文件，用轻量纯 JS 解压 ZIP + 读取 `xl/sharedStrings.xml` 与 `xl/worksheets/sheet1.xml`（直接复用已有的轻量 ZIP 能力，零原生编译依赖）转成二维表再走同一校验管道。
7. **严格 JSON 输出提取与自动修复（`deconstruct` / `writing` / `cards` / `creators` 共用）**：
   - 在 `packages/engine/src/pi/structured.ts` 封装 `completeStructuredJson<T>({ models, schema, systemPrompt, userPrompt, signal })`：
     1. 调 `models.completeSimple` 获取文本；
     2. 自动提取首个合法 JSON 块（兼容 ```json ... ``` 围栏与首尾解释文本）→ `JSON.parse` → `schema.safeParse`；
     3. 若解析或 Zod 校验失败，**自动携带精确 Zod 错误路径发 1 次修正请求**要求模型只输出修正后的纯 JSON；
     4. 仍失败则抛可读结构化错误 `ERR_AI_SCHEMA_INVALID`，绝不回落假数据。

### 11.3 写死的核心 AI Prompt 模板（`packages/engine/src/prompts/`）

- **`prompts/deep-breakdown.ts`（8 章节视频深度拆解）**：
  - System Prompt 明确角色为「10 年短视频编导与内容总监」，要求严格输出符合 `DeepBreakdownReportSchema` 的唯一 JSON 对象；
  - 强约束：① 严禁编造未测量的 30fps 帧差/LUFS 响度；② 第四章 `stages` 必须完整覆盖原始逐字稿、不得删减捏造原文，且 5 段 `pct` 合计 100；③ 第六章模板必须包含 `{槽位}` 变量；④ 第七章 `structureNodes` 与第八章 `readyToShoot.segments` 长度必须完全一致以便前端点击高亮联动；⑤ 如传入了账号人设（role/audience/catchphrases/tabooWords），第七、八章必须按该人设做差异化升级并严格避开 `tabooWords`。
- **`prompts/cards.ts`（3:4 小绿书多图拆卡）**：
  - System Prompt 要求将源稿拆成 `count`（4/6/8）张高信息密度小绿书知识卡片 JSON 数组：第 1 张固定 `kind: 'cover'`（主标题 ≤ 18 字极具点击欲、副标题点明收益），中间卡为 `step` 或 `list`（每卡 ≤ 120 字、3–4 条精炼短要点，杜绝大段文字溢出 `540×720` 画布），最后 1 张固定 `kind: 'summary'`（行动清单 + 互动收尾）。

### 11.4 跨页面端到端业务流转契约（全局 `AppContext` 导航状态联动）

所有跨页跳转按钮必须通过 `navigateWithIntent(targetPage, intent)` 完成无缝带参直达，严禁跳过去一片空白让用户重新找：

| 起点页面与按钮 | 后端写操作 | 跳转目标页与自动定位状态 |
| :--- | :--- | :--- |
| `超爆选题` / `热门资讯` 点「加入选题」 | 写入 `references_items`（如需）+ `topic_collection_items` | 刷新侧栏「我的选题」角标数，Toast 附「去查看」直达 `topics` |
| `超爆选题` / `我的选题` / `跟踪对标博主` 点「视频拆解」 | 若已有 `deep_breakdown_json` 直接读取；否则载入该条目的 `transcript`/链接启动拆解 | 跳转 `breakdown` 并自动打开该条目的 8 章节详情视图（若缺口播自动弹出补录/拖视频 ASR 弹窗） |
| `视频深度拆解` 第八章点「送入短视频文案画布 →」 | 调 `breakdown:sendToCopy` 新建 `projects`（`origin_mode='breakdown'`）并落盘 `script.md` + 初始版本快照 | 跳转 `shortcopy` 并直接进入该项目的 5 步沉浸画布（步骤 2） |
| `视频深度拆解` / `短视频文案` 点「去做 3:4 贴图」 | 调 `cards:createDeck` + `cards:generateSlides` 基于当前稿件生成 6 张 3:4 卡片 | 跳转 `cards` 并直接打开该贴图作品的编辑画布 |
| `短视频文案` 第 5 步点「送去剪辑与剪映」 | 确保 `script.md`、`teleprompter.md`、`shot_list.md` 已落盘 | 跳转 `media` 并自动选中同一 `projectId` |
| `短视频文案` 第 5 步点「送去视频矩阵发布」 | 保持 `projectId` 上下文 | 跳转 `publish` 并自动预选该项目填充文案 |
| `数据总览` / `账号数据` / `视频矩阵发布` 点「打开官方后台 ↗」 | 调 `portal:openOfficialPortal(platform)`（白名单校验） | 打开/聚焦独立安全 `BrowserWindow` 直达对应官方创作者中心 |

---

## 12. 6 波次执行路线图与每波验收门禁（Wave 1 → Wave 6）

> **铁律**：每个 Wave 单独 1 个干净 commit；必须跑通第 13.1 节 PowerShell 全仓门禁脚本 + 该 Wave 专项单测与 Playwright Electron 真机实测后再进入下一 Wave。

| Wave | 交付内容 | 专项验收门禁（DoD） |
| :--- | :--- | :--- |
| **Wave 1** | SQLite Migration v2；v5.0 视觉 Token 与 4 分组外壳（12 页路由 + 面包屑 + 日历页头 + 默认收起 `Ctrl+L` 副驾）；**数据总览 Bento 首页**；**账号数据页**（CSV/Excel 导入 + 快录 + 公众号/YouTube 同步 + AI 诊断）；合规官方后台快捷窗口（`portal-window.ts`）；**设置页**新增解析服务、YouTube API、`yt-dlp` 探测。 | Migration v1→v2 单测全绿；空/有数据 Bento 趋势图无 NaN 无假 0；Playwright `1440×900` 截图确认新外壳零溢出、默认无副驾挤占。 |
| **Wave 2** | **四层混合分享链接解析引擎**（口令提取、每跳 SSRF、B站/YouTube/公众号直解、TikHub/自定义解析、`yt-dlp`+ASR 与诚实 `partial` 弹窗）；**超爆选题页**（8 大栏目 + GitHub/YouTube/DeepSeek/聚合一键拉新 + 高密阅读流）；**热门资讯页**（RSS/Atom + DeepSeek 热点）；**跟踪对标博主页**（Master-Detail + TOP5 卡片/表格 + 数据概览 2× 绿色柱状图 + 深度拆解 + 详情抽屉）。 | 5 类真实格式口令提取 & SSRF 拦截单测通过；GitHub/B站/YouTube 适配单测通过；博主中位数与 `≥2×` 爆款计算单测通过；Playwright 实测 3 页渲染与交互。 |
| **Wave 3** | **视频深度拆解工作台**（写死的 `DeepBreakdownReportSchema` 8 章节引擎 + 5 色节奏比例尺点击滚动定位 + 第七章结构链联动第八章高亮 + 按产品一键重写 + 评论区 AI 分析 Tab + 导出 `.md`）；**我的选题页**（自定义分组管理 + 双维分析状态筛选 + 4 格数据双槽位卡片）。 | 8 章节 Zod 校验、比例尺百分比、Markdown 导出单测通过；Playwright 真机实测比例尺定位、结构链高亮联动、分组增删与双维筛选。 |
| **Wave 4** | **短视频文案页**（卡片/表格双视图 + 5 步迷你进度条 + 5 步自由画布：5 类合规词高亮一键修复 + 5 维爆款打分 SVG 雷达图 + 全屏滚动镜像提词器 + 拍摄清单）；**公众号文案页**（可折叠 3 步向导 + 全屏安全预览画布）；**3:4 贴图制作画室**（胶片检视台 + 写死的 5 套 HTML/CSS 模板画布 + AI 拆卡 + Electron 离屏无头 Chromium 批量导出真 `1080×1440` PNG）。 | 合规词偏移定位与 5 维打分单测通过；**Playwright 真机验证导出真实 `1080×1440` PNG 落盘并校验 PNG 签名与宽高字节**；全屏提词器与公众号 XSS 回归全绿。 |
| **Wave 5** | **剪辑与剪映页**、**视频矩阵发布台**（含 `ffprobe` 预检 + 自动首帧 + 竖横双封面 + 6 平台导出包 + 复盘回写）、**账号人设页** 视觉与交互全面融入 v5.0；实现**可选本地 MCP Server**（`127.0.0.1` Streamable HTTP + Bearer Token + 8 工具 + 设置页开关与一键复制配置）；AI 编导副驾补齐全部 v5.0 新工具。 | 本地 MCP 鉴权拦截（无 Token/错 Token 必返 401）、`initialize`/`tools/list`/`tools/call` 全套单测通过；视频首帧提取与发布包校验和单测通过。 |
| **Wave 6** | **全量 12 页 + 底座页 Playwright Electron E2E 回归**；保存 12+ 张 `1440×900` 真实运行截图至 `docs/evidence/v5.0/`；验证 `pnpm --filter @mediadesk/desktop dist:dir` Windows 打包产物实启动无白屏且 `node:sqlite`/安全存储/离屏 PNG 导出均正常；同步更新简洁清晰的 `README.md`；终极 PowerShell 反作弊脚本全绿。 | 全套单测 + 全部 E2E + Windows 打包启动实测 + 第 13.1 节脚本 100% `PASS`。 |

---

## 13. 全仓反作弊与工程质量门禁脚本（PowerShell）与 DeepSeek 派工词

### 13.1 终极 PowerShell 反作弊自检脚本（每 Wave 提交前必跑）

```powershell
# MediaDesk v5.0 终极反作弊与工程质量门禁脚本
$ErrorActionPreference = "Stop"

Write-Host "=== 1. 检查极简 2 包单仓约束 ==="
$pkgs = (Get-ChildItem -Directory packages | Select-Object -ExpandProperty Name | Sort-Object)
if (($pkgs -join ",") -ne "desktop,engine") {
  throw "违背极简 2 包约束！当前 packages/: $($pkgs -join ', ')"
}

Write-Host "=== 2. 扫描类型逃逸、危险执行、竞品残留、自动化越权与假功能 ==="
$srcFiles = Get-ChildItem -Recurse -File packages/engine/src, packages/desktop/src -Include *.ts,*.tsx,*.css
$forbidden = @(
  @{ Name = "as any"; Pattern = '\bas\s+any\b' },
  @{ Name = "@ts-ignore"; Pattern = '@ts-ignore' },
  @{ Name = "@ts-expect-error"; Pattern = '@ts-expect-error' },
  @{ Name = "shell: true"; Pattern = 'shell\s*:\s*true' },
  @{ Name = "execSync"; Pattern = '\bexecSync\s*\(' },
  @{ Name = "禁止启用 webviewTag 或向后台注入脚本"; Pattern = '(webviewTag\s*:\s*true|executeJavaScript\s*\()' },
  @{ Name = "生产假数据/敷衍提示"; Pattern = '(fixtureEngine|FixtureEngine|offlineDemo|mdesk_ping|本地副本未接入|本地演示不会真的|需要联网，本地|敬请期待|待\s*PUB2|用\s*CLI\s*创建)' },
  @{ Name = "竞品品牌与商业化收费壳残留"; Pattern = '(明日之星|laowangba|浙ICP备|凹印艾恩际|订阅会员|邀请返利|消耗\s*\d+\s*积分)' },
  @{ Name = "违禁火焰动效/浮夸样式"; Pattern = '(nav-bubble-fire|cb-tab-flame|msf-flame-canvas|animate-pulse)' },
  @{ Name = "本地 MCP 禁止绑定公网 0.0.0.0"; Pattern = 'listen\([^)]*0\.0\.0\.0' }
)
foreach ($rule in $forbidden) {
  $hits = $srcFiles | Select-String -Pattern $rule.Pattern
  if ($hits) {
    $hits | ForEach-Object { Write-Host "$($_.Path):$($_.LineNumber): $($_.Line.Trim())" }
    throw "命中禁令规则：$($rule.Name)"
  }
}

Write-Host "=== 3. 检查渲染进程隔离 ==="
$rendererFiles = Get-ChildItem -Recurse -File packages/desktop/src/renderer -Include *.ts,*.tsx
$leak = $rendererFiles | Select-String -Pattern 'from\s+[''"](node:|fs|path|child_process|electron|@mediadesk/engine)'
if ($leak) {
  $leak | ForEach-Object { Write-Host "$($_.Path):$($_.LineNumber): $($_.Line.Trim())" }
  throw "渲染进程越权导入主进程/Node/Engine！"
}

Write-Host "=== 4. 检查零原生 C++ 新增依赖 ==="
$pkgJson = (Get-Content packages/engine/package.json -Raw) + (Get-Content packages/desktop/package.json -Raw)
if ($pkgJson -match '"(better-sqlite3|canvas|sharp|puppeteer)"') {
  throw "禁止引入需本地 C++ 编译或超重依赖：$($Matches[1])"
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

Write-Host "=== MediaDesk v5.0 ALL CHECKS PASSED ===" -ForegroundColor Green
```

### 13.2 可直接复制给 DeepSeek 的「全流程一发到底」总派工提示词

```text
请完整阅读 `docs/REFACTOR_SPEC_v5.0.md`，基于当前 `refactor/v4-pi-desktop` 分支增量升级，严格按 **Wave 1 → Wave 2 → Wave 3 → Wave 4 → Wave 5 → Wave 6** 顺序交付 MediaDesk v5.0 竞品级全功能工作台。

不可妥协的核心硬要求：
1. 保持极简 2 包单仓（`packages/engine` + `packages/desktop`），继续使用 `@earendil-works/pi-ai@1.8.0` + `@earendil-works/pi-agent-core@1.8.0` + `node:sqlite` + Electron `safeStorage`，严禁新增原生 C++ 依赖（`better-sqlite3`/`canvas`/`sharp`/`puppeteer`），严禁恢复 CLI 或 `pi-extension`。
2. 严守第 2 节全部红线：零假数据/fixture、零假按钮、零竞品品牌名与收费积分壳、0 处 `as any`/`@ts-ignore`/`shell: true`/`execSync`；主窗口保持 `webviewTag: false`，合规官方创作者后台仅在独立安全 `BrowserWindow` 打开白名单 URL 且严禁 `executeJavaScript` 注入脚本；本地 MCP 仅监听 `127.0.0.1` 且强 Bearer Token 校验；缺失指标严格存 `NULL` 显示 `—`。
3. 严格落地文档中已写死的全部高难契约，禁止缩水：
   - 第 3 节竞品级浅色视觉 Tokens（`#EAEEF4` 冷灰底 + `#FFFFFF` 精雕白卡 + `#0F172A` 墨黑 + `#EA580C` 暖橙 + `#047857` 翡翠绿 + 等宽 `tabular-nums` + 4 分组可折叠侧栏 + 面包屑顶栏 + 日历页头 + 默认收起 `Ctrl+L` AI 副驾）。
   - 第 4 节四层混合 App 分享链接/口令解析引擎 + 8 大栏目自动拉新（GitHub 公开 API / YouTube Data API v3 / 公开 RSS / TikHub 或自定义解析端点 / 本机 `yt-dlp`+ASR / 诚实 `partial` 降级弹窗）。
   - 第 5 节完整 8 章节视频深度拆解（严格使用 `DeepBreakdownReportSchema`、5 色节奏比例尺点击滚动定位、结构链点击高亮联动新逐字稿、按产品一键重写、评论区 AI 分析）。
   - 第 6 节短视频 5 步自由画布（5 类合规词库高亮定位一键修复 + 5 维爆款打分 SVG 雷达图 + 全屏滚动镜像提词器 + 直通剪映草稿）。
   - 第 7 节 3:4 小绿书多图卡片画室（完整实现 5 套写死 HTML/CSS 模板 + Electron 主进程离屏 `1080×1440` `capturePage()` 无损真 PNG 批量导出，且由 Playwright 真机校验导出的 PNG 文件头与 1080×1440 尺寸）。
   - 第 8 节可选本地 MCP Server（纯 `node:http` Streamable HTTP + 8 个工具 + 设置页开关与一键复制客户端 JSON 配置）与 7 平台官方创作者后台快捷窗口。
   - 第 11 节业务逻辑精确实现蓝图（`MediaDeskEngine` 全部 7 个新服务与方法签名、7 项确定性数学/文本算法如倒序合规替换与纯 TS RSS/Atom 解析器、统一 `completeStructuredJson` 自动修复器、完整 Prompt 模板与跨页带参联动流转）。
4. 每个 Wave 完成后必须实跑第 13.1 节 PowerShell 全仓自检脚本 + 本波专项单测与 Playwright Electron 真机实测，贴出真实执行输出并提交 1 个干净 commit 后，才能进入下一 Wave。

全部 6 个 Wave 完成后，汇总输出：6 个 commit hash、全部单测与 E2E 输出、Windows `dist:dir` 打包启动实测结果、以及 `docs/evidence/v5.0/` 下全部 12+ 张 `1440×900` 截图路径。现在开始执行 Wave 1。
```
