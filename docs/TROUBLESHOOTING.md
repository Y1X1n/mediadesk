# 故障排查手册

- 基线：`main` @ `e693190`
- 先跑：`mdesk doctor --root <工作区> --json`（或 `node packages/cli/dist/main.js doctor ...`）
- 约定：退出码 `0` 成功、`1` 用户/领域、`2` 用法、`3` 环境/配置、`4` 冲突/锁、`5` 外部/模型、`6` 内部/IO。错误码以 `packages/core/src/errors.ts` 为准，**不得静默改名**。

## 1. 快速分诊

| 症状 | 先查 | 大概率原因 |
| :--- | :--- | :--- |
| 所有命令失败 | `node -v`、`mdesk doctor` | Node 版本、工作区根、配置 |
| 单命令失败 | `--json` 的 `error.code` | 参数/契约/锁 |
| 桌面空白/报错 | 主进程日志、`doctor` | 工作区根、IPC 入参、数据非法 |
| 外部调用失败 | key 是否存在、网络 | 401/429/超时 |

## 2. 环境

### `MD_ENV_NODE`（退出 3）

- 需要 Node `>=22.19.0`（CI 用 24）。
- `node -v` 检查；用 `.nvmrc` 切换；Windows 注意 PATH 中多个 Node。

### `MD_ROOT_MISSING` / `MD_ROOT_NOT_WRITABLE`（退出 3）

- 根解析优先级：`--root` > `MEDIADESK_ROOT` > `~/.mediadesk/workspace`。
- 确认目录存在且当前用户可写；不要在只读盘/受控目录运行。
- 开发/测试统一用 `--root ./sandbox`，避免污染真实工作区。

### 构建/类型错误

- 首次先 `pnpm build`（TypeScript project references）。
- `pnpm typecheck` 失败：先 build 再 typecheck；检查是否跨包 import 了未导出符号。

## 3. 配置与密钥

### `MD_CFG_MISSING` / `MD_CFG_INVALID`（退出 3）

- 需要 `<root>/config/providers.json`；可从 `config/providers.example.json` 复制。
- `schema_version` 必须与当前 Schema 匹配（v3 示例在旧 Schema 下会判非法，见 §8）。
- `task_routing` 的 `channel:model` 必须引用已存在通道。

### `MD_CFG_SECRET_LITERAL`（退出 3）

- 配置里出现 `api_key`/`token`/`secret` 字面值。
- 改为 `api_key_env` 变量名；密钥放环境变量或 safeStorage。

### `MD_MODEL_ROUTE_INVALID` / `MD_MODEL_NOT_FOUND`（退出 5）

- 路由格式必须是 `channel:model_id`，channel 必须在 `auth_channels` 中。
- 模型 ID 写错/供应商无此模型：改成实际存在的 ID（示例中的 `your-*-model` 是占位）。

### 密钥不生效

- 环境变量名大小写敏感；Windows 用 `set` 检查。
- OAuth：`~/.mediadesk/pi-agent/auth.json`；不读取 `~/.pi/agent`。
- 不要把 key 写进 JSON、日志或提交记录。

## 4. 路径与锁

### `MD_PATH_ABSOLUTE` / `MD_PATH_ESCAPE` / `MD_PATH_INVALID`（退出 1）

- 业务 JSON 只接受工作区相对 POSIX 路径。
- 禁止盘符、反斜杠、`..`、NUL、Windows 保留名（CON/PRN/AUX/NUL/COM1-9/LPT1-9）、尾随空格/点。
- 外部输入文件（如 `--file`）可以是绝对路径，但**不会**写入 JSON。

### `MD_LOCK_BUSY`（退出 4）

- 账号/制片单被其他进程占用；等待或确认无残留进程。
- 锁文件 `workspaces/{id}/.lock`、`sheets/{id}/.lock`；**不会回收存活进程的锁**。
- 崩溃残留：确认进程不存在后删除锁文件；`doctor` 的 `lock.stale` 会报告数量。

### `MD_IO_ATOMIC`（退出 6）

- 原子写失败（磁盘满/权限/杀软占用）。
- 检查磁盘空间与目录权限；Windows 上临时文件重命名偶发 `EPERM`，重试即可。

### `MD_SCHEMA_INVALID`（退出 1）

- 手工编辑 JSON 破坏契约；按报错的 `details.issues` 修复。
- 不要用默认值掩盖缺字段；修复后重新读取。

## 5. 账号 / 语料 / 制片单

| 错误码 | 处理 |
| :--- | :--- |
| `MD_ACC_INVALID_ID` | ID 必须 3–32 位 `^[a-z][a-z0-9_]{2,31}$`；`a1` 不合法 |
| `MD_ACC_NOT_FOUND` | 先 `account init` |
| `MD_ACC_EXISTS` | 已存在；换 ID 或复用 |
| `MD_CORPUS_INPUT` | `--file`/`--text` 二选一 |
| `MD_CORPUS_ENCODING` / `MD_CORPUS_TOO_LARGE` | UTF-8、≤5MB、无 NUL |
| `MD_SHEET_FRAMEWORK_NOT_FOUND` | framework 必须是 `public_pool/frameworks/` 下存在的路径 |
| `MD_SHEET_CORPUS_NOT_FOUND` | corpus 必须属于当前账号 |

## 6. 模型 / 预算

| 错误码 | 处理 |
| :--- | :--- |
| `MD_BUDGET_EXCEEDED` | 日限额用尽；调整 `budget_guard` 或次日重试 |
| `MD_SCRIPT_GENERATION_FAILED` | 模型/网络失败；重试；旧稿保留 |
| `MD_SCRIPT_DEAI_FAILED` | 去 AI 味失败；检查黑名单/QA 输出 |
| `MD_SCRIPT_DEDUP_FAILED` | 查重失败；检查同组脚本可读性 |
| `MD_SCRIPT_VARIANT_NOT_FOUND` | 选定的变体不存在；重新生成 |
| `MD_REWRITE_FINALIZE_LOCKED` | 定稿被锁；等待或确认无并发 |
| `MD_REWRITE_ENGINE_FAILED` | 改写引擎失败；看日志中的原因 |

## 7. ASR / 字幕 / 渲染

### ASR

| 错误码 | 处理 |
| :--- | :--- |
| `MD_ASR_CONSENT_REQUIRED` | 上传前需显式同意 |
| `MD_ASR_BUDGET` | `daily_asr_minutes` 用尽 |
| `MD_ASR_INPUT` | 音频格式/时长不合法 |
| `MD_ASR_AUTH_FAILED` | key 无效/过期 |
| `MD_ASR_RATE_LIMITED` | 429；降低并发/退避 |
| `MD_ASR_TIMEOUT` | 超时；重试或缩短音频 |
| `MD_ASR_FFMPEG` | 找不到 ffmpeg/抽音失败 |
| `MD_ASR_OUTPUT_INVALID` | 返回结构异常；保留 `request_id` 排查 |
| `MD_ASR_FALLBACK_LOCAL` | 云失败且本地不可用（v2.3 已取消本地 faster-whisper，改 DeepSeek ASR） |

### 字幕

| 错误码 | 处理 |
| :--- | :--- |
| `MD_SUBTITLE_INVALID` | 输入段非法（时间/文本） |
| `MD_SUBTITLE_OUTPUT` | 输出写入失败；检查路径/权限 |

### 渲染（v3.0 默认禁用）

| 错误码 | 处理 |
| :--- | :--- |
| `MD_RENDER_FFMPEG_MISSING` / `MD_RENDER_FFPROBE_MISSING` | 二进制缺失；检查 `resources/bin` 或 PATH |
| `MD_RENDER_VALIDATION` | manifest 校验失败（时间戳/素材/时长） |
| `MD_RENDER_TIMEOUT` / `MD_RENDER_FAILED` | 渲染失败；保留中间件后重试 |

> v3.0 不提供视频生成；渲染/剪映入口应返回 `MD_CAPABILITY_DISABLED`（退出 2）。若仍可执行，检查 `features.video_render` 配置。

## 8. 平台接入错误

| 平台/码 | 处理 |
| :--- | :--- |
| 微信 `40164` | 出口 IP 不在白名单；补充当前公网 IP，管理员扫码 |
| 微信 `40125` | AppSecret 错误/重置；核对空格后更新 |
| 微信 `40013` | AppID 非公众号（可能填了小程序） |
| 微信 `45009` | 当日接口上限；停止高频重试 |
| 微信 `53503/53504/53505` | 草稿检查未过/需官网操作 |
| 微信 `MD_WECHAT_LIMIT` | 标题/正文/图片超限（32/20k/1MB） |
| 微信 `MD_WECHAT_IMAGE` | 图片格式/体积不合规 |
| YouTube `quotaExceeded` | 日配额用尽；次日或申请提额 |
| YouTube `invalid_grant` | OAuth 失效；重新授权 |
| X `429` | 速率限制；按 `x-rate-limit-reset` 退避 |
| 抖音权限错误 | 未获批 `video.create`；申请或走导出包 |
| B 站 403 | 能力未授权/应用未通过 |
| 小红书/视频号 | 无公开发布 API；只导出包+人工 |

详见 `docs/GUIDE_PLATFORMS.md`。

## 9. 打包与桌面

| 现象 | 处理 |
| :--- | :--- |
| 安装包启动白屏 | 检查 `out/` 产物与 CSP；开发/生产路径不同 |
| 密钥读取失败 | safeStorage 异步 API；Windows 需 app ready 后调用 |
| Linux `basic_text` | 无密钥库，明文保护；UI 应告警 |
| 桌面数据不刷新 | 检查 `--root` 与主进程一致；IPC 入参 Zod 校验 |
| E2E 抢焦点 | 无头/`show:false`；不要打开可见窗口 |
| 卸载后工作区丢失 | 卸载不应删除 `~/.mediadesk/workspace`；检查安装器脚本 |

## 10. 收集诊断

```bash
# 脱敏诊断（不含密钥/音频/正文）
mdesk doctor --root <root> --json > doctor.json
node -e "console.log(process.version, process.platform, process.arch)"
```

- 日志（均在应用状态目录下）：
  - `logs/tasks/<taskId>.jsonl`：任务日志；
  - `logs/script-dedup-audit.jsonl`：查重审计；
  - `logs/materials-audit.jsonl`：素材审计；
  - `logs/radar-audit.jsonl`：雷达审计。
  - 没有统一日志聚合与自动轮转；请按文件自行归档/清理。
- 提交问题时附：命令、退出码、`error.code`、脱敏日志片段；**不要**附 key、音频、成片、用户原文。
