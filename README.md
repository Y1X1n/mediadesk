# MediaDesk v5.1

以 `pi` 1.8.0 为真实 AI 大脑的**纯 Electron 桌面创作工作台**：从选题雷达、对标拆解、口播写稿、5 维爆款打分，到 3:4 贴图、公众号排版、视频发布预检与多平台导出，再到真实数据复盘与本地 MCP 接入。

全仓只有两个包：

| 包 | 职责 |
| :--- | :--- |
| `packages/engine` | 纯 Node/TS 引擎：`pi-ai` / `pi-agent-core` 模型与副驾、`node:sqlite` 索引、透明项目文件夹、选题/拆解/文案/贴图/媒体/发布能力、本地 MCP Server |
| `packages/desktop` | Electron 45 + React 19：安全沙箱主进程、preload 强类型 IPC、v5 浅色工作台 UI、流式 AI 副驾 |

> 旧 v3.x 代码保留在 `legacy-v3` 标签；工作树与最终交付不包含 CLI、`pi-extension` 或碎片化包。

## 环境要求

- Node.js ≥ 22.19（开发机验证于 Node 24 / pnpm 12）
- pnpm 12
- Windows 10/11（当前验收平台）；macOS / Linux 未做安装包验收

FFmpeg / ffprobe、剪映专业版草稿目录与外部 MCP 客户端均为**可选**：
- 未检测到 FFmpeg 时，仍可导入媒体、手动编辑字幕、生成纯 JSON 剪映草稿；检测到后自动读取精确时长/分辨率，并支持首帧双封面与音频转写；
- 未配置剪映目录时仍可导出完整草稿文件夹，由你手动复制；
- MCP Server 默认关闭，启用后仅监听 `127.0.0.1`。

## 快速开始

```bash
pnpm install
pnpm dev                     # Electron 开发模式（自动启动主进程与前端）
```

首次打开后进入「设置」页：
1. 在厂商卡片填入任一 API Key（DeepSeek / Gemini / OpenRouter / OpenAI / Anthropic，或自行添加 OpenAI 兼容端点）；
2. 点击「测试连接」确认可用；
3. 在「默认模型分配」里选择主力对话模型（其余可跟随默认）。

之后可直接新建项目写稿，或让 AI 副驾（`Ctrl+L`）流式生成并真实调用工具落盘。

## 常用命令

```bash
pnpm typecheck               # 全仓类型检查
pnpm lint                    # ESLint（含 as any / @ts-ignore 等禁令）
pnpm test                    # Vitest：引擎、迁移、MCP、安全与导出单测
pnpm build                   # 编译 engine + 打包 desktop 三进程
pnpm e2e:desktop             # 全量 Playwright Electron E2E
pnpm format:check            # Prettier 检查
powershell -File scripts/gate-v5.ps1   # v5.0 第 13.1 节完整门禁
```

安装目录包（不生成安装器）：

```bash
pnpm --filter @mediadesk/desktop dist:dir
node packages/desktop/scripts/verify-packaged.mjs
```

产物在 `packages/desktop/release/win-unpacked/`。

## v5 页面

| 分组 | 页面 | 能力 |
| :--- | :--- | :--- |
| 数据中心 | 数据总览 | 渠道聚合 KPI、趋势、渠道矩阵、近期创作与发布动态 |
| 数据中心 | 超爆选题 | 8 栏目素材雷达、分享口令解析、低粉爆款筛选、CSV 导出 |
| 数据中心 | 热门资讯 | 5 路公开 RSS/Atom、收藏、转选题、去写稿 |
| 数据中心 | 账号数据 | 7 平台渠道账号、CSV/Excel 快照导入、趋势与 AI 诊断 |
| 拆解中心 | 选题与拆解 | 参考库导入、单条/批量拆解、角度库与一键建项目 |
| 拆解中心 | 视频深度拆解 | 8 章节报告、5 色比例尺、钩子筛选、产品重写、评论洞察 |
| 拆解中心 | 跟踪对标博主 | 博主 CRUD、作品 CSV、中位数与 2× 爆款柱图、同步 |
| 文案中心 | 项目工作台 | 看板/列表双视图、阶段切换、项目透明文件夹 |
| 文案中心 | 创作室 | Markdown 自动保存、版本比对、3 版流式生成、去 AI 味、提词稿/拍摄清单 |
| 文案中心 | 我的选题 | 分组管理、拆解/评论双维筛选、加入分组 |
| 文案中心 | 短视频文案 | 5 步合规画布、精确区间高亮、5 维雷达、镜像提词器 |
| 文案中心 | 公众号文案 | 5 套主题安全预览、复制富文本 / ZIP / 官方 API 推草稿 |
| 文案中心 | 贴图制作 | 5 套 3:4 模板、AI 拆卡、1080×1440 离屏 PNG 真导出 |
| 制作与发布 | 剪辑与素材 | 媒体导入、ASR 字幕、封面生成、AI 剪辑导演、剪映草稿 |
| 制作与发布 | 发布与复盘 | 视频 ffprobe 预检 + 首帧竖横封面、6 平台导出包、发布记录与复盘回写 |
| 底座 | 账号与人设 | 多账号 CRUD、`profile.md` 同步与私有语料 |
| 底座 | 设置 | 模型与密钥、DeepSeek/ASR/解析服务、本地工具、MCP Server、工作区 |

## 本地 MCP Server

设置页底部「本地 MCP Server（可选）」：
1. 勾选启用并保存，首次启用自动生成 48 位随机 Token（经 `safeStorage` 加密落盘）；
2. 点「复制客户端 JSON」把含明文 Token 的配置写入本机剪贴板（不会通过渲染层返回明文）；
3. 点「重置 Token」立即让旧 Token 失效。

安全边界：只监听 `127.0.0.1`，仅接受 `POST /mcp`，所有请求使用 `crypto.timingSafeEqual` 校验 Bearer Token；无 Token/错误 Token 一律 401。支持 `initialize`、`tools/list`、`tools/call`。

8 个真实工具：`list_references`、`resolve_link`、`list_topics`、`get_breakdown`、`list_projects`、`read_script`、`save_draft_version`、`create_card_deck`。全部读写工作区真实数据，草稿只写入 `versions/` 或新建贴图，不覆盖主稿。

## OAuth 2.0 与 7 渠道账号

首页「7 渠道矩阵」的卡片直接打开 `ChannelConnectModal`：

- **YouTube / X / 抖音开放平台 / B站开放平台**：标准 OAuth 2.0 + PKCE（`S256`）授权，仅监听 `127.0.0.1` 临时端口；`state` 防 CSRF；授权完成后自动拉取真实账号名、头像、粉丝/播放/订阅数据并写入今日快照。
- **B站**：无需 OAuth，填数字 UID 或 `space.bilibili.com/<mid>` 即可通过官方公开 `api.bilibili.com/x/web-interface/card` 同步昵称、头像、粉丝与获赞。
- **微信公众号**：AppID / AppSecret 一键校验并同步总粉丝；凭据仅经 safeStorage 加密保存。
- **小红书 / 视频号**：诚实说明官方未向个人桌面开放 OAuth 读数接口，支持主页链接、手动建档、CSV/Excel 与官方后台联动。
- OAuth token 只存 `safeStorage` 凭据层，绝不写 SQLite 明文；到期前 5 分钟支持自动刷新。
- 每个渠道可关联一个「账号与人设」，首页、账号数据页与账号人设页三处状态一致。

官方后台窗口允许 Google/B站/抖音/小红书/微信官方 SSO 登录域名跳转，但仍保持 `webviewTag:false` 且不调用 `executeJavaScript`。`portal:sessionStatus` 只检查 `persist:creator-portals` 分区 Cookie 是否存在，向界面返回纯布尔值，不读取或回传 Cookie 内容。

模型层接入 `pi-ai` 原生 OAuth：支持 OAuth 的厂商卡片显示「OAuth 订阅登录」，凭据类型为 `oauth` 时按 `OAuth 已授权` 展示，可一键退出。

## 数据与安全

- **索引**：`<workspace>/mediadesk.db`，使用 Electron 内置 `node:sqlite`（打包产物已实启动验证），Migration v2 含 9 张 v5 新表，幂等迁移。
- **透明文件层**：项目落在 `projects/<日期>_<短ID>_<标题>/`，包含 `script.md`、`versions/`、`teleprompter.md`、`shot_list.md`、`media/`、`edit_plan.json`、`exports/`。
- **密钥**：API Key、公众号 AppSecret、解析 Token 与 MCP Token 仅经 Electron `safeStorage` 加密后保存；主进程只返回遮罩。日志统一脱敏。
- **防覆盖**：AI 生成内容先写 `versions/`，用户点击「应用到主稿」才覆盖；保存主稿带 `expectedUpdatedAt` 冲突检测。
- **抓取防护**：仅 http/https；拦截私网、回环、链路本地与 IPv4-mapped IPv6；重定向逐跳复检。
- **渲染隔离**：`contextIsolation` / `sandbox` / 无 Node 集成；官方后台独立窗口开启 `webviewTag:false` 且禁止 `executeJavaScript`。

## 验证与证据

- 单元测试：SQLite Migration v3、原子写与版本防覆盖、路径穿越、SSRF、密钥脱敏、Agent 工具循环、MCP 401/initialize/tools list/call、Token 轮换、PKCE/state/OAuth loopback、B站公开主页同步、首帧双封面、CSV 空指标、ASR、SRT、剪映草稿、XSS 净化、公众号 token 重试、复盘回写等。
- Playwright Electron E2E：58 项覆盖 v4 回归 + v5.0 五波主流程与 17 页全量走查；v5.1 新增 7 项 OAuth/渠道弹窗/会话状态专项；截图位于 `docs/evidence/v5.0/final/` 与 `docs/evidence/v5.1/`。
- 打包实测：`docs/evidence/v5.0/final/packaged-launch.json`（`node:sqlite`、safeStorage、1080×1440 PNG 全部通过）。
- 真实 DeepSeek 冒烟结果：`docs/evidence/v5.0/wave3/real-smoke.json`（连接、8 章节、产品重写、评论分析；证据只含遮罩 Key）。
- 架构与执行规范见 `docs/REFACTOR_SPEC_v5.0.md`。

## 已知边界

- 抖音/小红书真实数据依赖可选 TikHub 或自定义合规解析服务；未配置时只做官方可得信息与诚实 partial 提示。
- 公众号推草稿与 YouTube 数据同步需要真实账号凭据，当前仅完成协议与错误路径验证，未用生产账号发布。
- 外部 MCP 客户端（Claude Desktop / Cursor 等）需手动粘贴客户端 JSON；本仓库已完成协议级连通与鉴权测试，未逐一验收第三方客户端版本。
