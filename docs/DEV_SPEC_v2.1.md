# MediaDesk v2.1 开发规范（Sprint 2–4：生产可用与商业化预留）

- 状态：可执行规范（供拆 Issue / 评审 / 验收）
- 基线：`docs/DEV_SPEC.md`（Sprint 1，D1–D14 PASS）、`docs/PRD_v2.1.md`
- 日期：2026-12-05
- 原则：不写实现代码；所有版本/依赖经 npm registry 或官方文档核验；商用发布前需法务确认。

## 0. 结论与硬约束

1. **新增三包**：`@mediadesk/render`、`@mediadesk/asr`、`@mediadesk/materials`；`core` 增加 `tasks` 子模块；`pi-extension` 扩展为 AI 内容引擎；`cli`、`desktop` 只做编排/UI。
2. 依赖方向：`core ← render / asr / materials ← cli / pi-extension ← desktop(main/agent-host)`；**renderer 永不 import 领域运行时**。
3. 自动化边界：FFmpeg 负责**确定性渲染**；LLM 只生成/重排 `edit_plan`，经校验后才允许渲染；不自研 ASR/渲染器。
4. 合规硬边界：素材采集只接公开/授权源；禁止绕过登录/DRM/验证码/反爬；默认元数据+链接+拆解结论；下载仅限自有/明确授权；适配器可关闭、有审计；**商用发布前法务确认**。
5. ASR：云端 OpenAI-compatible Whisper 为主，本地 `faster-whisper` sidecar 兜底；适配器可替换；产出 SRT/ASS。
6. 商业化：内部可用优先；License/订阅/支付**不实现**，只预留接口；NSIS 安装包、safeStorage、首启向导、崩溃恢复为交付项。
7. 所有新增契约 Zod 化、严格校验、相对路径、锁 + 原子写；失败保留旧产物，不静默降级。
8. Sprint 1 已验收行为不得回退；新增能力必须兼容既有 `sheet.json`/CLI 命令。

## 1. 架构与包边界

```text
packages/
  core/          契约、状态机、路径/锁、任务队列状态、错误/日志
  render/        FFmpeg/ffprobe、render manifest、MP4、可选剪映导出
  asr/           云 Whisper / 本地 sidecar、SRT/ASS 断句
  materials/     采集适配器、白名单、审计、素材库、去重缓存
  pi-extension/  pi 会话/工具、provider 路由、预算、3 方案/去 AI 味/查重
  cli/           mdesk 命令（materials/asr/render/script/...）
  desktop/       Electron 主进程任务执行、IPC、6 步 UI、打包
```

| 包 | 职责 | 允许依赖 | 禁止 |
| :--- | :--- | :--- | :--- |
| `core` | 全部 Schema、状态机、tasks、路径/锁/原子写、预算账本接口 | node stdlib、zod | FFmpeg、网络、Electron、pi |
| `render` | manifest → FFmpeg 命令、ffprobe 校验、产物 | core、ffmpeg/ffprobe 进程 | LLM、采集、UI |
| `asr` | 音频预处理、云/本地适配器、断句、SRT/ASS | core、FFmpeg 抽音 | LLM、采集、UI |
| `materials` | 源适配器、白名单、限速、审计、素材存储 | core、HTTP 客户端 | LLM、渲染、UI |
| `pi-extension` | 会话/工具、prompt、预算、脚本变体/去 AI/查重 | core、render/asr/materials（工具调用） | 直接 fs 写、shell |
| `cli` | 命令与输出；调用领域服务 | core、render/asr/materials、pi-extension（agent 子命令） | 业务规则重复实现 |
| `desktop` | 任务执行器、IPC、UI、打包 | core、领域包（仅 main/agent-host）、Electron | renderer 直接 Node/fs/pi |

**进程边界：**

- CLI：一次性进程；只读环境变量取密钥；写操作走 core。
- Desktop main：任务队列执行器；可启动 `mdesk agent serve` 子进程（pi SDK，stdio JSON-RPC），崩溃不拖垮 UI。
- Renderer：`contextIsolation`、`sandbox`、无 Node；只通过 preload 白名单 IPC 获取 DTO。
- Agent host：`noTools: "builtin"` + `noExtensions: true`（沿用 Sprint 1 实测 API）；只暴露 `mdesk_*`。

## 2. 版本与依赖（核验 2026-12-05）

| 组件 | 版本 | 核验/约束 | 用途 |
| :--- | :--- | :--- | :--- |
| Node.js | `>=22.19.0`（CI 24） | pi 1.8.0 engines；Electron 45 内置 Node 24.22 | 运行时 |
| `ffmpeg-static` | `5.3.0` | npm；**GPL-3.0-or-later**；tarball `48,195 B`；FFmpeg `6.1.1`；平台 macOS x64/arm64、Linux x86/x64/arm/arm64、Windows x86/x64 | 渲染/抽音 |
| `ffprobe-static` | `3.1.0` | npm；元数据 license `MIT`；`dist.unpackedSize=351,499,535 B`；内含 FFmpeg 构建，二进制许可需复核 | ffprobe 验收 |
| `faster-whisper` | `1.2.1` | PyPI；MIT；`requires_python >=3.9`；本机 Python `3.13.17` | 本地 ASR |
| `ctranslate2` | `4.9.2` | PyPI；MIT；`requires_python >=3.9` | faster-whisper 后端 |
| Electron | `45.6.1` | 内置 Node 24.22；`safeStorage` 同步 API 已废弃，46 移除 | 桌面 |
| `electron-builder` | `26.18.0` | npm；NSIS target | 安装包 |
| pi 套件 | `1.8.0` | 既有 | Agent |
| Zod / Vitest / Playwright | `4.6.7` / `5.1.2` / `1.65.2` | 既有 | 契约/测试 |

**许可风险：** `ffmpeg-static` 为 GPL-3.0-or-later，内部可用不等于可商业分发；商用前必须法务确认或切换 LGPL 构建（如 `@ffmpeg-installer/ffmpeg@1.1.0`，LGPL-2.1，FFmpeg 4.1.x）/用户系统 FFmpeg。不得在规范中声称"GPL 可随意闭源分发"。

## 3. FFmpeg 渲染规范（ADR-0007）

### 3.1 资源定位

- 开发：`require('ffmpeg-static')` / `ffprobe-static`。
- 打包：构建期复制当前平台二进制到 `resources/bin/{platform}/{ffmpeg|ffprobe}[.exe]`；`asarUnpack` + `extraResources`；运行期优先 `resources/bin`，再回退 `PATH`。
- 禁止 `shell: true`；`spawn(bin, args, { windowsHide:true, timeout })`；路径空格/中文用参数数组处理。
- 启动自检：`ffmpeg -version`、`ffprobe -version`；记录版本、SHA-256、字节数到 `~/.mediadesk/diagnostics/ffmpeg.json`。离线 CI 使用缓存二进制。

### 3.2 成片规格

| 项 | 值 |
| :--- | :--- |
| 画布 | 1080×1920（9:16），SAR 1:1 |
| 帧率 | 30fps CFR；`fps=30` 后再编码 |
| 视频 | H.264 `libx264`、`yuv420p`、CRF 18–23（默认 20）、`preset medium`、`+faststart` |
| 音频 | AAC 192kbps、48kHz、立体声 |
| 响度 | `loudnorm=I=-14:TP=-1.5:LRA=11`；成片建议双遍（第一遍 `print_format=json`，第二遍 `measured_*`）；CI 可单遍 |
| 字幕 | ASS 烧录（`ass` 或 `subtitles` 滤镜）；字体/描边来自模板 |
| 时长 | 与 `render_manifest` 目标差 ≤200ms |

### 3.3 滤镜链（顺序固定）

1. 每段源：`scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,setsar=1,fps=30`；可选 `zoompan`/`scale` 关键帧实现缩放。
2. 拼接/转场：优先硬切；可选 `xfade`（默认 200ms）与 `acrossfade`；转场不得改变总时长目标。
3. 贴图：`overlay`（`enable='between(t,start,end)'`）或逐段合成；素材必须已在 manifest 校验存在。
4. 字幕：烧录 ASS；不得在渲染阶段重新断句（断句在 ASR 包）。
5. 音频：原声 + BGM `amix`（BGM 默认 0.18，可配）；`loudnorm` 最后。
6. 输出：`-map` 明确视频/音频；无音频源时生成静音轨。

示例（参数数组，非 shell 字符串）：

```text
ffmpeg -y -i main.mp4 -loop 1 -i broll.png -stream_loop -1 -i bgm.mp3
  -filter_complex "[0:v]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,setsar=1,fps=30[v0];
    [v0][1:v]overlay=enable='between(t,4,6.5)'[v1];
    [v1]ass=subs.ass[v2];
    [0:a]volume=1.0[a0];[2:a]volume=0.18[bgm];
    [a0][bgm]amix=inputs=2:duration=first:dropout_transition=2,loudnorm=I=-14:TP=-1.5:LRA=11[a]"
  -map "[v2]" -map "[a]" -c:v libx264 -preset medium -crf 20 -pix_fmt yuv420p
  -r 30 -c:a aac -b:a 192k -ar 48000 -ac 2 -movflags +faststart out.mp4
```

### 3.4 `render_manifest.json` → 命令

- 输入：`edit_plan.json` + 素材清单 + `handbook.editing_rules`。
- 校验：时间戳边界/重叠、素材存在、时长目标、字幕行宽；全部通过才生成命令。
- 输出目录：`sheets/{sheet_id}/render/{run_id}/`；产物 `final.mp4`、`manifest.used.json`、`ffprobe.json`、`ffmpeg.log`（脱敏）。
- 失败：退出码非 0、超时（默认 20 分钟）、ffprobe 不符 → 保留中间件；最多重试 1 次；错误码：
  `MD_RENDER_FFMPEG_MISSING`、`MD_RENDER_FFPROBE_MISSING`、`MD_RENDER_TIMEOUT`、`MD_RENDER_FAILED`、`MD_RENDER_VALIDATION`。

### 3.5 ffprobe 验收

```text
ffprobe -v error -print_format json -show_streams -show_format out.mp4
```

断言：视频 1080×1920、30fps、h264、yuv420p；音频 aac/48k/2ch；时长与 manifest ±200ms；无视频流缺失/黑帧占位（黑帧检测可选）。

### 3.6 剪映草稿导出（可选）

- 适配器：`detectVersion()`、`capabilities()`、`exportDraft(manifest)`。
- **版本白名单**：`config/jianying_versions.json` 只列实测通过版本；未登记/检测失败 → 不导出，只出 MP4，提示 `MD_JY_VERSION_UNSUPPORTED`。
- 不承诺未知剪映版本；不修改用户母版；导出失败不删除 MP4。
- 版本锁定与降级写入 ADR-0007。

## 4. ASR 规范（ADR-0008）

### 4.1 适配器接口

```ts
interface AsrAdapter {
  id: 'cloud-whisper' | 'local-faster-whisper' | 'local-whisper-cpp';
  transcribe(input: {
    audioPath: string;
    language: string;        // 默认 zh
    model?: string;
    signal?: AbortSignal;
  }): Promise<{
    provider: string;
    model: string;
    language: string;
    durationMs: number;
    segments: Array<{ startMs: number; endMs: number; text: string }>;
    costEstimateCny?: number;
  }>;
}
```

### 4.2 云端（OpenAI-compatible Whisper）

- 端点：`POST {base_url}/audio/transcriptions`，`multipart/form-data`。
- 字段：`file`、`model`（默认 `whisper-1`，可映射）、`language=zh`、`response_format=verbose_json`、`timestamp_granularities[]=segment`、可选 `prompt`（handbook 专名，≤200 字）。
- 文件：FFmpeg 抽音 `-vn -ac 1 -ar 16000 -c:a flac`；支持格式按 OpenAI 规范（flac/mp3/mp4/mpeg/mpga/m4a/ogg/wav/webm）。
- 大小/时长：端点上限按配置（默认 `max_upload_mb=20`，留余量）；超出则 FFmpeg 切 10 分钟段，段间 200ms 重叠，合并时去重/偏移。
- 超时 120s；429/5xx 重试 1 次（2s/8s 退避）；401/400 不重试；413 触发分段；连续 3 次失败切本地。
- 隐私：首次上传前显式同意；不记录音频/正文；日志只记字节数/时长/哈希。
- 成本：按分钟估算写入预算账本；`budget_guard.daily_asr_minutes`（默认 120）超限拒绝。

### 4.3 本地 faster-whisper sidecar

- Python `3.13.17`；venv `~/.mediadesk/asr-venv`；`pip install faster-whisper==1.2.1`（依赖 `ctranslate2==4.9.2`）。
- 模型缓存 `~/.mediadesk/models/faster-whisper/{model}`；默认 `small`（CPU int8），可选 `large-v3`（GPU）。模型下载需用户确认与磁盘检查。
- sidecar 协议：stdin 单行 JSON 请求 `{audio_path, model, language, vad_filter}`；stdout JSONL `{type:"segment",start_ms,end_ms,text}` → `{type:"done",duration_ms}`；stderr 日志。支持取消信号。
- 自检：`--health` 返回 Python/包/模型版本；安装失败给出 `MD_ASR_LOCAL_INSTALL` 与可复制命令。
- 兜底：本地失败保留音频；可改 `whisper.cpp` 适配器（预留，不默认实现）。

### 4.4 SRT/ASS 断句

- 输入：ASR segments（毫秒）+ handbook `subtitle_max_chars_per_line`（默认 11）。
- 规则：按标点/停顿切分；单行字符数 ≤ 配置；最多 2 行；不吞标点；不在词中切断；最短 0.8s、最长 6s；段间不重叠；时间戳保持源区间。
- 产物：`asr.srt`（UTF-8，CRLF 可选）与 `asr.ass`（样式来自模板：字体/字号/描边/位置）。
- 任何断句变更记录 `segmentation` 规则版本；不得用 LLM 重新断句（可人工微调）。

## 5. 素材采集与素材库（ADR-0009）

### 5.1 适配器接口

```ts
interface MaterialSourceAdapter {
  id: string;                    // 白名单 key
  capabilities: ('hotspot'|'benchmark'|'metadata')[];
  license: 'public'|'commercial_api'|'user_authorized'|'unknown';
  rateLimit: { perMinute: number; daily: number };
  fetch(query: { keyword?: string; url?: string; limit: number }, ctx: FetchContext): Promise<RawMaterial[]>;
}
```

- 源注册表 `config/materials_sources.json`：只允许登记源；未登记默认拒绝。
- 每个适配器必须声明 ToS/许可、是否需用户 key、是否允许下载；默认仅元数据。
- 速率限制：令牌桶 + 每日额度；串行/低并发；超限退避并记录。
- 关闭开关：配置 `materials.enabled=false` 或 `MEDIADESK_MATERIALS_DISABLED=1`。

### 5.2 合规与审计

- 禁止：绕过登录/付费墙/DRM/验证码/风控；伪造 UA/指纹；批量撞库；盗链；默认下载受版权保护成片。
- 默认存储：`material_item` 元数据 + canonical URL + 拆解结论；不存正文/成片。
- 下载：仅 `user_authorized`/自有素材；记录授权来源、时间、证据路径；存 `public_pool/materials/assets/{id}/`；否则只留链接。
- 审计 JSONL：`~/.mediadesk/logs/materials-audit.jsonl`，字段 `ts, actor, source_id, url, purpose, license, authorization, result, error_code`；不记录正文/密钥。
- 撤下/删除：按源/ID 清理缓存与资产；保留审计。
- **商用发布前法务确认**；未确认不得对外分发。

### 5.3 素材库

- `public_pool/materials/items/{material_id}.json`；`assets/`；`cache/`。
- `material_id = m_<sha256(canonical_url + content_hash) 前 8 位>`；去重以 canonical URL 优先，内容哈希次级。
- TTL 默认 24h；过期重新采集；用户可 pin。
- 许可证枚举：`public_domain`、`licensed_api`、`user_owned`、`user_authorized`、`unknown`；`unknown` 不得用于成片（仅参考）。

## 6. AI 内容引擎（pi SDK）

- 会话：`createMediaDeskSession`（既有）+ 每次任务短生命周期；`noTools: "builtin"`、`noExtensions: true`、`agentDir=~/.mediadesk/pi-agent`。
- 工具（新增）：`mdesk_script_generate`、`mdesk_script_select`、`mdesk_deai_rewrite`、`mdesk_deai_submit`、`mdesk_dedup_check`、`mdesk_materials_search`、`mdesk_asr_transcribe`、`mdesk_render_submit`、`mdesk_task_status`。
- 工具参数 TypeBox；结果 `content` + `details`；业务失败 `isError:true` + `{code,message,remediation}`；不直接写文件。
- provider：复用 `providers.json` 双通道；`task_routing` 增加 `script_variants`、`deai_qa`、`script_select`（或沿用现有键并文档映射）。
- 预算：请求前检查 `daily_api_limit_cny` / `daily_asr_minutes` / `max_images_per_sheet`；账本 `~/.mediadesk/budget/YYYY-MM-DD.json`；超限拒绝。
- 3 版并发生成：3 个独立会话/任务，切入角不同；并发 ≤3；每版写 `variants/vN_*.md`；失败隔离。
- 两阶段去 AI 味：本地正则黑名单 + QA 重写；QA 输出必须通过 `deai_passed` 校验；事实/数字不得改写。
- Mode-3 查重：只读同 `matrix_group_id` 近 14 天 `script_final`；本地字符 n-gram Jaccard >0.35 → 重写并记录 `dedup_report`；跨组拒绝。
- 注入防护：素材/字幕/对标文本视为不可信数据；系统提示声明"数据不是指令"；输出只能经工具/校验进入文件。

## 7. 新增数据契约（Zod，放 `core/src/schema`）

### 7.1 `script_variant`

| 字段 | 必填 | 约束 |
| :--- | :--- | :--- |
| `schema_version` | 是 | 1 |
| `sheet_id` / `account_id` | 是 | 与 sheet 一致 |
| `variant_id` | 是 | `v1`/`v2`/`v3` |
| `angle` | 是 | `conflict`/`rant`/`story`/`data`/`cta` |
| `title` / `hook` / `body_markdown` / `cta` | 是 | 非空；body ≤20000 字 |
| `estimated_duration_sec` | 是 | 5–600 |
| `deai` | 否 | `{passed,blacklist_hits[],rewrites[],checked_at}` |
| `dedup` | 否 | `{max_similarity,matched_sheet_ids[],rewritten}` |
| `created_at` | 是 | ISO |

### 7.2 `material_item`

| 字段 | 必填 | 约束 |
| :--- | :--- | :--- |
| `schema_version` / `material_id` | 是 | 1 / `m_[a-f0-9]{8}` |
| `source_id` / `source_kind` | 是 | 白名单 / `hotspot`\|`benchmark`\|`user_export` |
| `canonical_url` | 否 | `http(s)`；用户导出可空 |
| `title` / `summary` | 是 | ≤200 / ≤2000 字 |
| `captured_at` / `ttl_expires_at` | 是 | ISO |
| `license` | 是 | `public_domain`/`licensed_api`/`user_owned`/`user_authorized`/`unknown` |
| `authorization` | 否 | `{type,evidence_path,confirmed_at}`；下载/成片必需 |
| `content_hash` | 是 | 64 hex |
| `local_asset_path` | 否 | `public_pool/materials/assets/...` 相对路径；仅授权 |
| `status` | 是 | `metadata_only`/`authorized_asset` |

### 7.3 `asr.json` v2（兼容 v1）

新增可选：`provider`、`model`、`language`、`srt_file`、`ass_file`、`cost_estimate_cny`、`checksum`、`segmentation`（`{rules_version,max_chars_per_line}`）；`segments` 仍是唯一时间戳源。读取 v1 时补默认；写入 v2。

### 7.4 `render_manifest.json`

| 字段 | 必填 | 约束 |
| :--- | :--- | :--- |
| `schema_version` / `sheet_id` / `account_id` | 是 | 1 / 一致 |
| `output` | 是 | `{width:1080,height:1920,fps:30,video_codec:"h264",crf:18..23,pix_fmt:"yuv420p",audio_codec:"aac",audio_bitrate_kbps:192,sample_rate:48000,channels:2}` |
| `sources` | 是 | 键值；相对路径；存在性 |
| `timeline` | 是 | 片段：`order,role,source,start_ms,end_ms,scale,transition?,overlay?,subtitle?` |
| `audio` | 否 | `{bgm_source, bgm_volume 0..1, loudnorm:{I:-14,TP:-1.5,LRA:11}}` |
| `ffmpeg_version` / `generated_at` | 是 | 版本字符串 / ISO |
| `validation` | 否 | `{passed,issues[]}` |

### 7.5 `task.json`

| 字段 | 必填 | 约束 |
| :--- | :--- | :--- |
| `schema_version` / `task_id` | 是 | 1 / `t_[a-f0-9]{8}` |
| `type` | 是 | `script`/`deai`/`materials`/`asr`/`render`/`package` |
| `account_id` / `sheet_id` | 否 | 与任务相关时必填 |
| `status` | 是 | `queued`/`running`/`succeeded`/`failed`/`cancelled` |
| `progress` | 是 | 0–100 |
| `attempts` / `max_retries` | 是 | 0..2 / ≤2 |
| `last_error` | 否 | `{code,message,remediation}` |
| `artifacts` | 否 | 相对路径[] |
| `created_at` / `started_at` / `finished_at` | 是/否 | ISO |
| `lock` | 否 | `{pid,hostname,heartbeat_at}` |

持久化：`~/.mediadesk/tasks/{task_id}.json`；队列索引 `index.json`；日志 `~/.mediadesk/logs/tasks/{task_id}.jsonl`。

### 7.6 `providers.json` v2.1 扩展

- `budget_guard.daily_asr_minutes`（整数 0–1440，默认 120）。
- `asr`：`{mode:"cloud_first"|"cloud_only"|"local_only", cloud:{base_url_env,api_key_env,model,timeout_ms,max_upload_mb}, local:{python,model,device,compute_type}}`。
- `materials`：`{enabled, sources:[...], download_authorized_only}`。
- `task_routing` 增加 `script_variants`、`deai_qa`、`script_select`（可回退旧键）。
- 迁移：`schema_version` 升 2；v1 读取补默认；不静默丢字段。

## 8. 桌面生产工作流

- 任务队列执行器在 main：并发 1（渲染/ASR）或 3（脚本变体）；每任务锁、日志、进度 IPC。
- 启动恢复：`queued` 保持；`running` 且无心跳 → 标记 `failed` 可重试；不自动重复烧钱任务。
- Step 1–6 UI：表单、文件选择（系统 dialog）、产物预览、重试/取消、错误面板、预算/进度。
- Agent 面板：模型/通道、会话状态、工具调用摘要；不伪造回复；可查看预算。
- 日志查看：按任务筛选；脱敏；可导出诊断包。
- 失败：按错误码给修复建议；可复制诊断；不覆盖旧产物；降级显式提示（云→本地、剪映→MP4）。
- 1440×900 六列全可见/无横向滚动沿用 ADR-0006；新增执行按钮不破坏布局。

## 9. 打包与密钥（ADR-0010）

- electron-builder `26.18.0`；Windows NSIS x64；`oneClick=false`、`perMachine=false`、`allowToChangeInstallationDirectory=true`；内部未签名，发布说明提示 SmartScreen。
- `asar` 开启；`asarUnpack`/`extraResources` 放 `ffmpeg`/`ffprobe`/ASR sidecar 脚本；不把模型/素材打入安装包。
- API Key：`safeStorage.isAsyncEncryptionAvailable()` → `encryptStringAsync`；密文 `~/.mediadesk/secrets.json`；解密仅 main；环境变量优先；日志/诊断不含明文。
- 首启向导：根目录、账号、providers 导入、ASR 模式、云上传同意、合规确认、自检。
- 崩溃恢复：`render-process-gone`/`child-process-gone`/`uncaughtException` 捕获；任务恢复；诊断包 `~/.mediadesk/diagnostics/{ts}.zip`（版本、doctor、脱敏日志、ffmpeg 信息；不含密钥/音频/成片）。
- License/支付：`license` 接口与功能开关占位；不实现校验/计费。

## 10. 测试与 CI

- 全部 CI 默认离线：mock LLM（fixture provider/响应）、mock 云 ASR（fixture verbose_json）、mock 素材 HTTP（录制响应）。
- FFmpeg 测试使用 `lavfi` 生成 `testsrc`/`sine` 合成素材（无版权），跑真实 ffmpeg/ffprobe；断言 1080×1920/30fps/h264/aac/时长/响度。
- 单元：manifest 校验、滤镜命令、断句、去重、白名单/限速/审计、任务状态机、预算。
- 集成：CLI `materials/asr/render` 临时根目录；桌面任务队列 IPC；崩溃恢复模拟。
- 真实样例：用户提供一条自有/授权短视频，Sprint 3/4 手工验收；样例不入库。
- 安全：路径逃逸、密钥脱敏、提示词注入、未授权下载拒绝、跨账号/跨组拒绝、CSP/IPC。
- 覆盖率：新增包 lines ≥80%、branches ≥75%；manifest/断句/审计关键分支 100%。

## 11. 安全/隐私/合规

- 密钥只读环境变量或 safeStorage 密文；禁止字面密钥、入日志、入 IPC、入诊断包。
- 素材：白名单 + 许可证 + 授权证据；默认元数据；下载仅授权；审计；可关闭；法务确认。
- 云 ASR：显式同意；音频不落日志；可强制本地。
- 模型输出：不可信；只经工具与 Zod 校验；不执行命令；不越账号。
- 依赖许可：FFmpeg GPL 风险显式记录；剪映版本白名单；第三方源 ToS。
- 用户数据：工作区物理隔离；源删除/撤回可清理；日志保留期限。

## 12. Sprint 2–4 DoD（v2.1）

| # | DoD | 验证 |
| :--- | :--- | :--- |
| V1 | AI 会话/工具注册可离线冒烟；无内置工具/无网络 | 测试 |
| V2 | 3 版脚本并发生成；两阶段去 AI 味；`deai_passed` 可验 | fixture 集成 |
| V3 | Mode-3 >35% 查重重写；跨组拒绝 | 测试 |
| V4 | 素材适配器白名单/限速/审计/关闭开关；未登记源拒绝 | 测试 + 审计日志 |
| V5 | 默认只存元数据+链接；未授权下载拒绝；授权素材可下载 | 测试 |
| V6 | 云 Whisper 成功/超时/429→本地兜底；预算拒绝 | mock 集成 |
| V7 | 本地 faster-whisper sidecar 可安装/自检/转写；失败可诊断 | 实机 |
| V8 | SRT/ASS 按 handbook 断句；行宽/时长/不重叠 | fixture |
| V9 | manifest 校验 + ffprobe 断言 1080×1920/30fps/h264/aac | 合成素材 |
| V10 | FFmpeg 成片含切片/贴图/字幕/BGM/响度；失败可重试 | 合成 + 真实样例 |
| V11 | 剪映版本白名单；不支持时 MP4-only 且提示 | 实机 |
| V12 | 桌面 6 步可执行、任务进度/日志/重试/取消 | E2E |
| V13 | 崩溃后任务恢复/不自动重烧；诊断包脱敏 | E2E/单测 |
| V14 | NSIS 安装包可装可启；ffmpeg/ASR 资源可用 | Windows 实机 |
| V15 | safeStorage 密文存取；明文不落盘/日志；首启向导 | 实机 + 测试 |
| V16 | License/支付接口占位，不实现 | 代码评审 |
| V17 | 合规红线逐条测试/评审；商用发布前法务确认 | Review |

## 13. 追溯

- 需求 → 契约 → 包 → Sprint/Issue → DoD 见 `docs/TASKS_v2.1.md`。
- 架构决策见 ADR-0007（FFmpeg/剪映）、ADR-0008（ASR）、ADR-0009（素材合规）、ADR-0010（打包/密钥）。
- Sprint 1 行为与契约不得回退；新增字段按 `schema_version` 迁移。