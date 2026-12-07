# MediaDesk v2.3 开发规范：DeepSeek 工具 API 接入

- 状态：可执行规范（供拆 Issue / 评审 / 验收）
- 基线：`main` @ `b0df574`；v2.1（Sprint 2–4）、v2.2（Parity）规范已建
- 依据：用户已确认边界；DeepSeek 官方接口事实（2026-12 核验，见 §1）；ADR-0015
- 原则：**LLM 不锁厂商**；DeepSeek 只承担工具类 API；不写实现代码；不改 Sprint 1 已验收行为

## 0. 结论与硬约束

1. **文本 LLM 保持多通道**：`providers.task_routing` 的 4 项语义不变，通道仍支持 `openai` OAuth / OpenAI-compatible API / Anthropic；v2.3 不把任何 LLM 任务绑定到 DeepSeek。
2. **DeepSeek 只做工具**：ASR / TTS / OCR / Search / Fetch / 文件解析。`deepseek_tools` 是独立通道，不进入 `task_routing`。
3. **本地 faster-whisper 取消**：v2.1 §4.3 的 Python sidecar 方案作废，Issue #23 改派为 DeepSeek ASR（不关单）。`whisper.cpp` 仅保留适配器位，不实现。
4. **ASR 无时间戳**：DeepSeek ASR 只返回整段文本 + `duration_ms`。精确时间轴只能来自剪映原生识别字幕。二者在 `asr.json` 用 `timing_mode` 区分，UI/CLI 必须明示"估算"。
5. **无图像生成 API**：不接 DeepSeek 生图；保留可选 OpenAI 兼容图像通道且默认关闭；无配置时用本地 SVG 模板封面（2.35:1 / 3:4）。
6. **成本可算**：每次工具调用按官方单价写账本；预算分项在请求前拒绝，不静默降级。
7. **密钥**：只从环境变量或 Electron `safeStorage` 读取；日志/诊断/UI/IPC 不含 key、音频、正文。
8. **合规**：ASR/TTS 上传前必须显式同意；不把用户音频/正文用于训练；Search/Fetch 只访问公开/授权内容，不绕过登录/DRM/验证码/反爬。

## 1. 已核验的官方事实（不得改写）

| 能力 | 端点 | 关键限制 | 计费 |
| :--- | :--- | :--- | :--- |
| ASR | `POST https://api.deepseek.com/v1/tools/asr` | multipart `file`；仅 16-bit PCM WAV 或 Ogg Opus；WAV 采样率 8000/16000/22050/24000/32000/44100/48000；单/双声道（只识别左声道）；≤8 MiB；上传 ≤10 min；音频时长 ≤120 s；**无语言参数（自动识别）**；返回 `{request_id,text,duration_ms}`，**无时间戳/分段** | 0.78 元/小时（5 折 0.39） |
| TTS | `/v1/tools/tts` | 文本合成语音（字段以官方文档为准） | 3 元/万字符（5 折 1.5） |
| OCR | `/v1/tools/ocr` | 图片/文档文字识别（字段以官方文档为准） | 1.5 元/千页 |
| Search | `/v1/tools/search` | 联网检索（字段以官方文档为准） | 5 元/千次**成功** |
| Fetch | `/v1/tools/fetch` | 抓取指定 URL 内容（字段以官方文档为准） | 5 元/千次**成功** |
| 文本模型 | OpenAI 与 Anthropic 双协议兼容 | `deepseek-flash`（支持视觉理解）、`deepseek-v4-pro` | 按 token（本规范不纳入工具预算） |
| 图像生成 | **不存在** | — | — |

**ASR 错误码**：`400` 请求非法、`408` 超时、`413` 体积/时长超限、`429` 限流、`503` 服务不可用、`504` 网关超时。**每账号并发上限 50**。

**待核验项（不得臆造）**：TTS/OCR/Search/Fetch 的请求字段、响应结构、文件大小/页数上限、是否支持批量。v2.3-3/4 的 Issue 必须先完成官方文档核验并把结论写回本文件 §4/§5，再实现。

## 2. providers v3 Schema

### 2.1 兼容策略

- `schema_version: 3`；**读**兼容 1/2（缺失字段补默认），**写**统一 3。
- `auth_channels`、`task_routing`、`asr`（v2.1 云端字段）、`materials` 结构不变；v3 只新增 `deepseek_tools` 与 `budget_guard` 可选分项。
- v1/v2 文档读取后不自动改写；`mdesk doctor` 提示"可升级到 v3"，不强制。
- **迁移**：`parseProviders` 接受 1/2/3；`schema_version < 3` 且无 `deepseek_tools` 时，工具能力全部 `disabled`，UI 显示"未配置 DeepSeek 工具"。

### 2.2 `deepseek_tools`

| 字段 | 必填 | 约束 | 默认 |
| :--- | :--- | :--- | :--- |
| `base_url` | 否 | `https://` 或 `${ENV}`；不得含控制字符 | `https://api.deepseek.com` |
| `api_key_env` | 否 | `^[A-Z][A-Z0-9_]+$` | `DEEPSEEK_API_KEY` |
| `enabled` | 否 | boolean；总开关 | `false` |
| `timeout_ms` | 否 | 5 000–600 000 | `120000`（ASR 用 `asr.timeout_ms` 覆盖） |
| `asr.enabled` | 否 | boolean | `false` |
| `asr.timeout_ms` | 否 | 10 000–600 000 | `180000` |
| `asr.max_upload_mb` | 否 | 1–8 | `8` |
| `asr.max_seconds` | 否 | 1–120 | `120` |
| `asr.slice_seconds` | 否 | 30–120；必须 ≤ `max_seconds` | `115` |
| `asr.overlap_ms` | 否 | 0–2 000 | `1000` |
| `asr.concurrency` | 否 | 1–8（官方账号级 50，本地保守） | `2` |
| `asr.retry` | 否 | 0–3 | `2` |
| `tts.enabled` | 否 | boolean | `false` |
| `tts.voice` / `tts.format` | 否 | 字符串；取值以官方文档为准 | `default` / `mp3` |
| `tts.max_chars_per_request` | 否 | 1–5 000 | `2000` |
| `ocr.enabled` | 否 | boolean | `false` |
| `search.enabled` | 否 | boolean | `false` |
| `fetch.enabled` | 否 | boolean | `false` |
| `fetch.allowed_schemes` | 否 | 数组，仅 `https` | `["https"]` |
| `fetch.deny_private_hosts` | 否 | boolean；拒绝内网/回环地址 | `true` |

**禁止**：`api_key` 字面值（沿用 `MD_CFG_SECRET_LITERAL`）；`base_url` 指向非 `https`（生产）。

### 2.3 `budget_guard` v3 扩展

| 字段 | 必填 | 约束 | 默认 | 含义 |
| :--- | :--- | :--- | :--- | :--- |
| `daily_api_limit_cny` | 是 | 0–100000 | — | 文本 LLM 日限额（既有） |
| `max_images_per_sheet` | 是 | 0–20 | — | 单 sheet 图片上限（既有） |
| `daily_asr_minutes` | 否 | 0–1440 | `120` | ASR 分钟数（既有，v3 继续生效） |
| `daily_text_cny` | 否 | 0–10000 | 继承 `daily_api_limit_cny` | 文本 LLM 独立上限（可选细分） |
| `daily_tts_chars` | 否 | 0–1 000 000 | `20000` | TTS 字符数 |
| `daily_ocr_pages` | 否 | 0–100 000 | `200` | OCR 页数 |
| `daily_search_calls` | 否 | 0–100 000 | `200` | Search 成功次数 |
| `daily_fetch_calls` | 否 | 0–100 000 | `200` | Fetch 成功次数 |

单位换算（写死常量，便于审计）：

- ASR：`cny = minutes × 0.78 / 60`；折扣价 `×0.5`，由 `billing.discount: boolean` 控制（默认 false）。
- TTS：`cny = chars × 3 / 10000`。
- OCR：`cny = pages × 1.5 / 1000`。
- Search/Fetch：`cny = successes × 5 / 1000`。

### 2.4 统一账本

- 路径：`~/.mediadesk/budget/tools-YYYY-MM-DD.json`（本地日期）。
- 结构：`{schema_version:1, date, limits:{...}, used:{asr_minutes, tts_chars, ocr_pages, search_calls, fetch_calls, cny_by_tool}, reservations:[], usage:[]}`。
- **迁移**：ASR 既有 `asr-YYYY-MM-DD.json` 只读兼容；首次写入 v3 账本时把当日 ASR 用量并入，旧文件保留不再更新。
- 预留/结算/退回：`reserve → commit | rollback`，`reservation_id` 幂等；超时 15 分钟自动回收。
- 请求前检查；超限返回 `MD_DS_TOOLS_BUDGET` 并给出"剩余额度/重置时间"，不静默降级。

## 3. ASR：无时间戳的确定性处理

### 3.1 音频规整（FFmpeg）

```text
ffmpeg -y -i <input> -vn -ac 1 -ar 16000 -c:a pcm_s16le -f wav <out.wav>
```

- 强制 **16 kHz / 单声道 / 16-bit PCM WAV**：满足官方格式与采样率白名单，且规避"只识别左声道"的歧义。
- 若输入为 Ogg Opus 且无需切片，可直接上传；一旦需要切片一律先转 WAV（避免 Opus 重编码边界失真）。
- 体积核算：`16000 × 2 B × 115 s ≈ 3.68 MiB < 8 MiB`，因此 **115 s 上限先于 8 MiB 生效**；若未来提高采样率，切片秒数必须按 `min(120, floor(8MiB / (rate×2)))` 重算。

### 3.2 切片

- `slice_seconds = 115`（可配，≤120），`overlap_ms = 1000`。
- 第 i 片：`start = i × (slice_seconds×1000 − overlap_ms)`，`duration = min(slice_seconds×1000, total − start)`。
- 切片用 FFmpeg `-ss`/`-t` + 重采样，逐片落盘临时目录；单片必须 ≤8 MiB 且 ≤120 s，否则报 `MD_DS_ASR_SLICE_INVALID`。
- 并发受 `asr.concurrency` 限制（默认 2，官方账号级 50）。
- 临时文件在任务结束（成功/失败/取消）后清理；失败保留清单与哈希，不保留音频。

### 3.3 请求与重试

```http
POST /v1/tools/asr
Authorization: Bearer $DEEPSEEK_API_KEY
Content-Type: multipart/form-data; boundary=...
file=@part-000.wav
```

- **不发送** `language`/`model`/`prompt` 参数（官方无语言参数；自动识别）。
- 响应：`{request_id, text, duration_ms}`。`text` 为空且 `duration_ms>0` 视为成功但无语音，记录 `empty=true`。
- 重试矩阵：

| 状态 | 处理 |
| :--- | :--- |
| 400 | 不重试；`MD_DS_ASR_BAD_REQUEST`，附 `request_id` |
| 408 / 504 | 退避重试（1s、4s），最多 `asr.retry` 次 |
| 413 | 不原样重试；按 0.5 倍缩短该片并重切，最多 2 次；仍失败 `MD_DS_ASR_TOO_LARGE` |
| 429 | 读 `Retry-After`（缺省 5s）退避，最多 2 次；仍失败 `MD_DS_ASR_RATE_LIMITED` |
| 503 | 退避重试，最多 2 次 |
| 网络错误/超时 | 计入重试；超时按 `asr.timeout_ms` |
| 401/403 | 不重试；`MD_DS_AUTH` |

- 取消：`AbortSignal` 传播到 fetch 与 FFmpeg；已完成的片保留，未完成不提交账本（预扣退回）。

### 3.4 文本拼接

1. 按片偏移顺序拼接；相邻片做 **最长公共后缀/前缀** 去重（重叠 1 s 的重复字词）。
2. 去重阈值：公共片段 ≥2 字符且 ≤30 字符；超过 30 字符视为异常，保留原文并记 `merge_warning`。
3. 拼接后做轻量清洗：合并多余空白、统一全角标点、去掉片首尾孤立的标点；**不改写用词**。
4. 记录 `parts: [{index, offset_ms, duration_ms, chars, request_id}]`。

### 3.5 时间轴估算（`timing_mode: "estimated"`）

**目标**：在没有时间戳的前提下，产出可用于字幕排版的近似时间轴，并让用户清楚知道它是估算。

算法（`char-weight-v1`）：

1. 每个片段的可用时长 = `duration_ms`（官方返回值；缺失时用切片时长）。
2. 字符权重：CJK 汉字/假名/谚文 `1.0`；ASCII 字母/数字 `0.5`；空白 `0.25`；标点 `0.5`；emoji/其他 `1.0`。
3. 逐片把时长按权重比例分配给字符，得到每字符的 `[t_start, t_end)`。
4. 按标点（`，。！？；、,.!?;` 与换行）切句；每句时间 = 首字符起点 → 末字符终点。
5. 约束：单句最短 300 ms、最长 8 000 ms；超过 8 000 ms 按字符权重再切；切分点不得落在词中（CJK 按字、ASCII 按词边界）。
6. 片间：后片起点 = `offset_ms`；若与前句重叠，前句截断到后片起点。
7. 输出 `asr.json`：

```json
{
  "schema_version": 3,
  "timing_mode": "estimated",
  "timing_source": "deepseek-asr/char-weight-v1",
  "timing_confidence": "low",
  "segments": [{ "start_ms": 0, "end_ms": 1840, "text": "…", "timing": "estimated" }],
  "parts": [{ "index": 0, "offset_ms": 0, "duration_ms": 115000, "chars": 312 }]
}
```

**精确模式**（剪映识别字幕）：`timing_mode: "exact"`、`timing_source: "jianying/asr"`、`timing_confidence: "high"`、段级 `timing: "exact"`。两种模式共用同一 `segments` 结构，消费方只认 `timing_mode`。

### 3.6 下游约束（硬规则）

- `edit_plan` 生成：`timing_mode=estimated` 时**默认禁止**基于估算边界做精确切片；降级为"整条主轨 + 字幕烧录"，或要求 `allow_estimated_timing: true` 且人工确认后才允许切片。
- 字幕：SRT/ASS 允许生成，但文件头/日志/UI 必须标注"估算时间轴，请人工校对"。
- 状态机：`4_shot_asr` 允许以 estimated 进入，但 `5_edited` 的 `validation` 必须记录 `timing_mode`；estimated 不得宣称"音画精确对齐"。
- UI/CLI：`mdesk sheet asr` 输出与桌面徽标必须显示 `估算时间轴`，并提供"改用剪映字幕"入口。

## 4. TTS

> **官方核验（2026-12-07，来源 https://api-docs.deepseek.com/api/tts/ 与 /guides/tts/）**：
> - `POST /v1/tools/tts`，JSON body：`text`（必填，≤10,000 **计费字符**，body ≤64 KiB）、
>   `voice_id`（`stella` 女 / `tide` 男，默认 `stella`）、`format`（`wav` 默认 / `pcm` 为 24 kHz 16-bit 单声道裸流）、
>   `filter_markdown`（默认 true）。无 language 参数（自动检测）。
> - 响应：音频流（`audio/wav` / `audio/pcm`）；单请求 ≤30 分钟音频。
> - 错误：400（无可读文本/内容审核）、429（并发，账号级 ≤50）、503（忙）、504（合成超时）。
> - 计费：每 1 万字符 $0.45（限时 5 折 $0.225）；**中文按 2 计费字符，其他按 1**。
> - 官方**不支持 mp3**，故 MediaDesk 侧 `tts.format` 取 `wav|pcm`（历史默认 `mp3` 需迁移）；`tts.voice` 取 `stella|tide`（`default` 映射为 `stella`）。
> - 流式 WebSocket（`wss://`）与断点续传/变速**不在本 Issue 范围**。

- 端点：`POST {base_url}/v1/tools/tts`；鉴权 `Bearer`。
- 输入：`text`（≤ `tts.max_chars_per_request`，且 ≤官方 10,000 计费字符）、`voice_id`、`format`、`filter_markdown`；超长按标点切分（句末→逗号→硬切），逐段合成后拼接（记录段数）。
- 输出：音频文件落 `sheets/{id}/prep/tts/{run}/`，`render_manifest.audio.voiceover` 引用相对路径。
- 超时 120 s；429/5xx 退避重试 ≤2；400 不重试；并发 ≤2。
- 计费：按**计费字符数**（中文×2）；失败不计费（以成功响应为准）；账本 `tts_chars`。
- 降级：无 key/未启用 → 按钮禁用并提示"未配置 DeepSeek TTS"；不静默改用其他厂商。
- 同意：首次上传文本前显式同意；日志只记字符数与哈希。
- 实现：`packages/deepseek-tools/src/tts.ts`（`synthesizeSpeech` / `splitForTts` / `billedChars`）；CLI `mdesk tools tts`。

## 5. OCR / Search / Fetch

> **OCR 官方核验（2026-12-07，来源 https://api-docs.deepseek.com/api/ocr/ 与 /guides/ocr/）**：
> - `POST /v1/tools/ocr`，`multipart/form-data`：`file`（二进制，带文件名）、`purpose`（`text_recognition` | `rich_layout_recognition`）；其他字段 → 400。
> - 支持 PDF / Word(DOC/DOCX) / PowerPoint(PPT/PPTX) / 图片(PNG/JPEG/WebP/GIF/BMP/TIFF)；按实际内容识别格式。
> - 上限：文件 ≤100 MiB（超 → 413）；≤1,000 页；上传 ≤120 s；总时长 ≤180 s（超 → 408/504）。
> - 响应 JSON：`{id, object:"ocr.result", created, purpose, page_count, pages:[{index,text,finish_reason}], usage}`；识别页含 `<｜ref｜>`/`<｜box｜>` 坐标 token（0–1000 归一化）。
> - 错误：400/402/408/413/429/500/503/504；识别已开始时状态 200，失败时 body 含 `error` 对象（须检查）。
> - 计费：每 1,000 页 $0.225；按成功识别 `page_count` 计费，失败/超时不计费。
> - **Search/Fetch 未在本 Issue 核验/实现**（v2.3-4）。

- **OCR**：`POST /v1/tools/ocr`；输入本地图片/PDF/Office（PDF 先本地解析页数用于预算/上限预检，≤1000 页）；输出按页文本（`text` + `finish_reason`）；落 `public_pool/materials/ocr/{id}.json`；不覆盖原图。计费按成功页数；失败不计费。
- **Search**：`POST /v1/tools/search`；输入 query + 条数上限；输出结果列表（标题/URL/摘要）；仅存元数据与链接，不存正文；成功才计费。作为雷达/拆解的辅助源，受 ADR-0012 白名单约束。
- **Fetch**：`POST /v1/tools/fetch`；输入 URL；**只允许 `https`**，拒绝内网/回环/保留地址（`deny_private_hosts`）；只取公开可访问内容；不携带用户 Cookie；不绕过登录/付费墙/验证码；成功才计费。
- 三者统一：超时 60 s；429/5xx 退避 ≤2；400 不重试；预算超限拒绝；日志不含正文与 URL 查询串中的敏感参数。
- 实现：OCR 在 `packages/deepseek-tools/src/ocr.ts`（`recognizeDocument` / `buildOcrMultipart` / `estimatePdfPages`）；CLI `mdesk tools ocr`。
> **Search/Fetch 官方核验（2026-12-07，来源 https://api-docs.deepseek.com/api/search/、/api/fetch/、/guides/search/）**：
> - **Search** `POST /v1/tools/search`（JSON）：`query`（1–128 Unicode，非全空白，支持 `site:`/`-site:`/`"..."`/`lang:`/`after:`/`before:`）、`count`（1–50，默认 10）、`ori_question`（1–128，可选）、`localization`（IP，可选）、`need_content`（默认 false）。响应 `{results:[{rerank_score,title,url,snippet,summary,content,site_name,site_icon,date,authority}]}`；无匹配为空数组。
> - **Fetch** `POST /v1/tools/fetch`（JSON）：`url`（1–8192 字符，HTTP/HTTPS 带 host，**不得含用户名/密码**）。响应 `{title,content}`（Markdown 正文）。
> - 错误：400/401/402/403（Fetch 安全策略拒绝）/404（不可用/不可提取）/408/413/429/500/504。
> - 计费：均每 1,000 次**成功**请求 $0.75；Search 空结果、Fetch 无内容/失败/超时**不计费**；`count` 不影响单价。
> - QPS：账号级 Search 100、Fetch 25（Fetch 另有按域 QPS）。
> - **OCR 见 §4 末（V23-3 已核验并实现）**。

- **OCR**：`POST /v1/tools/ocr`；输入本地图片/PDF（PDF 按页计费，先本地拆分并记录页数）；输出文本 + 置信度（若官方返回）；落 `public_pool/materials/ocr/{id}.json`；不覆盖原图。计费按页；失败不计费。
- **Search**：`POST /v1/tools/search`；输入 query + 条数上限；输出结果列表（标题/URL/摘要）；仅存元数据与链接，不存正文；成功才计费（空结果不计费）。作为雷达/拆解的辅助源，受 ADR-0012 白名单约束；雷达可选源默认关闭，无 key 降级为用户导入。
- **Fetch**：`POST /v1/tools/fetch`；输入 URL；**只允许 `https`**，拒绝内网/回环/保留地址（`deny_private_hosts`，含 DNS 解析后 IP 检查，防 SSRF）；只取公开可访问内容；不携带用户 Cookie；不绕过登录/付费墙/验证码；成功才计费。
- 三者统一：超时 60 s；429/5xx 退避 ≤2；400 不重试；预算超限拒绝；日志不含正文与 URL 查询串中的敏感参数。
- 实现：`packages/deepseek-tools/src/search.ts`（`searchWeb`）、`fetch.ts`（`fetchPage` / `assertPublicHttpsUrl` / `isPrivateAddress`）；雷达可选源 `packages/radar/src/deepseek-search-adapter.ts`；CLI `mdesk tools search` / `mdesk tools fetch`。

## 6. 图像能力与封面降级

- **不接 DeepSeek 图像生成**（官方无此 API）。
- 可选 OpenAI 兼容图像通道：`task_routing.image_generation` 保留，但 `deepseek_tools` 不提供图像；通道缺失时该路由视为不可用。
- **默认封面**：本地 SVG 模板，确定性生成，无网络：
  - 公众号头图 `2350×1000`（2.35:1）；视频竖封面 `1080×1440`（3:4）；横封面 `1920×1080`（16:9，供导出包）。
  - 模板只做排版：标题（自动换行/字号自适应/最大 2 行）、副标题、日期、纯色/双色背景、几何装饰；**不含任何第三方品牌/字体文件**，使用系统字体栈。
  - 文本溢出截断并记 `truncated: true`；不得静默缩小到不可读（字号下限 28 px @1080 宽）。
- 输出 PNG（由本地渲染器或 `sharp` 之外的方式；具体实现由 Issue 决定，但必须离线、可复现、无外部字体依赖）。
- 降级链：`OpenAI 兼容图像（若启用）→ 本地 SVG 模板`；UI 标注来源。

## 7. 安全与隐私

1. key 只读 `DEEPSEEK_API_KEY` 或 `safeStorage` 密文；`deepseek_tools.api_key_env` 只存变量名。
2. 日志/诊断/IPC：不含 key、音频字节、识别文本、TTS 文本、OCR 结果、Search 查询串。
3. 同意：ASR/TTS 首次调用前显式同意（`consent: true`），缺失即拒绝，不缓存同意到跨用户。
4. 音频：临时 WAV 只写系统临时目录，任务结束清理；失败保留哈希与片清单，不保留音频。
5. 网络：`base_url` 必须 `https`；Fetch 禁止内网/回环；不跟随跨域重定向到非 https。
6. 供应商边界：不把 DeepSeek 描述为"全能模型"；文档与 UI 明确"文本 LLM 由用户自选通道"。

## 8. 配置示例（v3）

见 `config/providers.example.json`。要点：

- `schema_version: 3`；保留 `openai_main`（OAuth）与 `compat_api`（API key）两个 LLM 通道示例。
- `deepseek_tools.enabled: false`（默认关闭，需用户显式开启并配置 key）。
- `budget_guard` 含 v3 分项。
- `asr` 段保留 v2.1 云端字段（OpenAI-compatible Whisper）作为**可选**通道；DeepSeek ASR 由 `deepseek_tools.asr` 控制，二者互不替代。UI 需让用户选择"云端 Whisper / DeepSeek ASR / 剪映字幕"。

> 注意：v3 示例在 v2.3-1 合并前会被当前 `providersSchema`（只接受 1/2）判为非法。Issue v2.3-1 必须先扩展 Schema，`doctor` 才恢复绿灯。

## 9. 测试与验收

- 全部离线：mock `fetch`；ASR fixture 为合成 WAV（`lavfi`/`sine` 或静音），不提交真实人声。
- 必须覆盖：
  - v1/v2 读取兼容、v3 写入、缺 `deepseek_tools` 时工具禁用。
  - ASR 重采样参数、切片边界（115 s / 8 MiB / 120 s）、重叠去重、空文本、413 缩片、429 `Retry-After`、401 不重试。
  - 估算时间轴：权重、标点切句、最短/最长、片间截断、`timing_mode` 传播、`edit_plan` 拒绝精确切片。
  - 账本：预留/结算/退回、并发、跨日重置、旧 `asr-*.json` 迁移。
  - TTS/OCR/Search/Fetch：成功计费、失败不计费、预算拒绝、Fetch 内网拒绝。
  - 封面：三种比例、文本溢出截断、无网络、无外部字体。
- 真实调用：用户提供 key 后手动验收；不写入 CI/仓库；证据只存脱敏响应与哈希。

## 10. 追溯

- 任务与 Issue 见 `docs/TASKS_v2.3.md`；决策见 `docs/adr/ADR-0015-deepseek-tool-apis.md`。
- v2.1 §4.3（本地 faster-whisper）与 ADR-0008 的本地兜底部分**被本规范取代**；云 Whisper 通道保留为可选。