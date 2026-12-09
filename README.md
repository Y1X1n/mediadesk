# MediaDesk v4.0

以 `pi` 1.8.0 为真实 AI 大脑的**纯 Electron 桌面创作工作台**：从选题参考、爆款拆解、口播写稿、去 AI 味、提词稿与拍摄清单，到语音转写字幕、封面配图、AI 剪辑导演、剪映草稿导出，再到公众号排版发布与多平台导出、数据复盘。

全仓只有两个包：

| 包 | 职责 |
| :--- | :--- |
| `packages/engine` | 纯 Node/TS 引擎：`pi-ai` / `pi-agent-core` 模型与副驾、SQLite 索引、透明项目文件夹、雷达/拆解/写稿/媒体/发布能力 |
| `packages/desktop` | Electron 45 + React 19：安全沙箱主进程、preload 强类型 IPC、极简浅色三栏 UI 与流式 AI 编导副驾 |

> 旧 v3.x 代码完整保留在 `legacy-v3` 标签中，仅作查阅；工作树与最终交付不包含 CLI、`pi-extension` 或任何碎片化包。

## 环境要求

- Node.js ≥ 22.19（开发机验证于 Node 24 / pnpm 12）
- pnpm 12
- Windows 10/11（当前验收平台）；macOS / Linux 未做安装包验收

FFmpeg / ffprobe 与剪映专业版草稿目录均为**可选**：
- 未检测到 FFmpeg 时，仍可导入媒体、手动编辑字幕、生成纯 JSON 剪映草稿；
- 检测到时会自动读取精确时长、分辨率，并支持从视频抽取音轨做 ASR。

## 快速开始

```bash
pnpm install
pnpm dev                     # Electron 开发模式（自动启动主进程与前端）
```

首次打开后进入「设置」页：
1. 在厂商卡片填入任一 API Key（DeepSeek / Gemini / OpenRouter / OpenAI / Anthropic，或自行添加 OpenAI 兼容端点）；
2. 点击「测试连接」确认可用；
3. 在「默认模型分配」里选择主力对话模型（其余可跟随默认）。

之后无需建账号、填人设或走审批流：直接新建项目写稿，或让右侧 AI 编导副驾（`Ctrl+L`）流式生成、真实调用工具落盘。

## 常用命令

```bash
pnpm typecheck               # 全仓类型检查
pnpm lint                    # ESLint（含 as any / @ts-ignore 等禁令）
pnpm test                    # engine 单元测试（vitest）
pnpm build                   # 编译 engine + 打包 desktop 三进程
pnpm e2e:desktop             # 构建后 Playwright 启动 Electron 做 E2E
pnpm format:check            # Prettier 检查
powershell -File scripts/gate.ps1   # 第 8 节完整反作弊与质量门禁
```

安装目录包（不生成安装器）：

```bash
pnpm --filter @mediadesk/desktop dist:dir
node packages/desktop/scripts/verify-packaged.mjs   # 启动 release/win-unpacked/MediaDesk.exe 实测
```

产物在 `packages/desktop/release/win-unpacked/`。

## 数据与安全

- **索引**：`<workspace>/mediadesk.db`，使用 Electron 内置 `node:sqlite`（已由 Playwright 实启动验证），9 张精简表 + 幂等迁移。
- **透明文件层**：项目均落在工作区 `projects/<日期>_<短ID>_<标题>/`，包含 `script.md`、`versions/`、`teleprompter.md`、`shot_list.md`、`media/`、`edit_plan.json`、`exports/`，可直接用外部编辑器或资源管理器打开。
- **密钥**：API Key 与公众号 AppSecret 仅经 Electron `safeStorage` 加密后保存到用户数据目录；主进程只向界面返回 `{ configured, maskedKey }`。日志对 key/token/secret/authorization 及 URL 内嵌凭据统一脱敏。
- **防覆盖**：AI 生成内容一律先写入 `versions/`，由用户点击「应用到主稿」才覆盖；保存主稿携带 `expectedUpdatedAt`，检测外部修改并提示重新加载或保留。
- **抓取防护**：仅允许 http/https；拦截私网、回环、链路本地与 IPv4-mapped IPv6（如 `::ffff:7f00:1`），重定向逐跳复检。
- **渲染进程隔离**：`contextIsolation` / `sandbox` / 无 Node 集成；仅通过 preload 暴露的强类型 `window.mediadesk` 通信。

## 功能地图

| 页面 | 能力 |
| :--- | :--- |
| 工作台 | 看板 / 列表双视图、自由拖拽或下拉修改阶段、新建项目 |
| 创作室 | Markdown 编辑与自动保存、历史版本、3 版切入角流式生成、去 AI 味扫描与重写、提词稿/拍摄清单与提词器预览 |
| 选题与拆解 | CSV/JSON 幂等导入（空指标为 null）、安全网页抓取、DeepSeek 搜索、结构化爆款拆解、角度库与一键建项目 |
| 剪辑与素材 | 媒体导入与可选 ffprobe、DeepSeek/Whisper ASR、时间轴字幕与 SRT、封面/配图生成、AI 剪辑导演与剪映草稿导出 |
| 发布与复盘 | 公众号 5 套主题安全预览、复制富文本 / HTML+ZIP / 官方 API 推草稿、多平台合规导出包、真实数据复盘与账号手册回写 |
| 账号与人设 | 多账号 CRUD、`profile.md` 同步与私有语料目录 |
| 设置 | 厂商与密钥、默认模型、DeepSeek 工具、ASR、本地媒体工具、工作区 |

## 验证与证据

- 单元测试覆盖：SQLite 迁移、原子写与版本防覆盖、路径穿越、SSRF（含 IPv4-mapped IPv6）、密钥脱敏、Agent 工具循环、CSV 空指标/幂等、去 AI 味保护、ASR 请求头与空响应、SRT 往返、剪辑时间码幻觉校验、剪映草稿完整性、XSS 净化、公众号 token 刷新重试、复盘回写等。
- Playwright Electron E2E 覆盖全部 7 页与核心主流程，截图见 `docs/evidence/v4.0/`。
- 架构与执行规范见 `docs/REFACTOR_SPEC_v4.0.md`。