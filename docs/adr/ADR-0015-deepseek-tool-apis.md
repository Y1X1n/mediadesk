# ADR-0015：DeepSeek 只承担工具类 API，LLM 保持多通道

- 状态：Accepted
- 日期：2026-12-06
- 相关：`docs/DEV_SPEC_v2.3.md`；Issue #23（改派）；v2.1 §4.3 / ADR-0008（本地 ASR 部分被取代）

## 背景

用户确认：DeepSeek 提供 ASR/TTS/OCR/Search/Fetch 工具 API，且 OpenAI/Anthropic 双协议兼容文本模型；**没有图像生成 API**。同时用户明确不把 LLM 锁定到 DeepSeek，现有 `providers` 多通道（OpenAI OAuth、OpenAI-compatible、Anthropic）必须继续可用。

v2.1 原计划本地 `faster-whisper` sidecar 作为 ASR 兜底（Issue #23），涉及 Python 环境、模型下载与安装失败面。DeepSeek ASR 可云端直接使用，但**只返回整段文本，无时间戳/分段**，这与"逐字字幕与精确切片"存在结构性冲突。

## 决策

1. **LLM 不锁厂商**：`task_routing` 四项语义不变，通道仍为 `openai` OAuth / `api_key` 兼容端点 / Anthropic。v2.3 不新增任何 LLM 路由。
2. **新增 `deepseek_tools` 通道**：`base_url` 默认 `https://api.deepseek.com`，`api_key_env` 默认 `DEEPSEEK_API_KEY`，`enabled` 默认 `false`；ASR/TTS/OCR/Search/Fetch 各自 `enabled` 与预算。
3. **取消本地 faster-whisper**：Issue #23 改派为"DeepSeek ASR 适配器"（不关单）；`whisper.cpp` 仅保留接口位，不实现。v2.1 §4.3 与 ADR-0008 的本地兜底部分作废，云 Whisper 通道保留为可选。
4. **ASR 无时间戳的处置**：
   - 音频统一转 16 kHz/单声道/16-bit PCM WAV；按 115 s、1 s 重叠切片（115 s 先于 8 MiB 生效）。
   - 逐片转写后做重叠去重拼接。
   - 时间轴用"分片偏移 + 字符权重"估算，写 `timing_mode: "estimated"`；剪映识别字幕仍为 `timing_mode: "exact"`。
   - **下游硬约束**：estimated 默认禁止基于估算边界精确切片；字幕必须标注"请人工校对"；不得宣称音画精确对齐。
5. **图像不接 DeepSeek**：`task_routing.image_generation` 保留但仅指向可选 OpenAI 兼容通道（默认关闭）；无配置时用本地 SVG 模板生成 2.35:1 / 3:4 / 16:9 封面，离线、无外部字体。
6. **预算分项**：`budget_guard` 扩展 `daily_text_cny`/`daily_tts_chars`/`daily_ocr_pages`/`daily_search_calls`/`daily_fetch_calls`；统一账本 `tools-YYYY-MM-DD.json`，旧 ASR 账本只读并入。
7. **密钥与同意**：key 只读环境变量/safeStorage；ASR/TTS 上传前显式同意；日志不含音频/正文/key。

## 后果

- 正面：去掉 Python sidecar 安装面；工具 API 统一计费；LLM 供应商可替换；ASR 无时间戳的局限被显式建模而不是掩盖。
- 负面：估算时间轴精度有限，精确剪辑仍依赖剪映字幕；DeepSeek 工具与现有云 Whisper 并存，需要 UI 让用户选择；预算账本多一套迁移逻辑。
- 风险：TTS/OCR/Search/Fetch 的官方字段尚未逐项核验，实现前必须先补文档（已写入 Issue 前置条件）；DeepSeek 服务可用性与限流会影响 Step 4。

## 备选方案

| 方案 | 结论 | 原因 |
| :--- | :--- | :--- |
| LLM 全面切 DeepSeek | 拒绝 | 用户明确不锁厂商；现有 OAuth/兼容通道有成本与合规优势 |
| 保留 faster-whisper 本地兜底 | 拒绝 | 安装/模型/许可面大；用户已确认取消 |
| 无时间戳时伪造精确时间轴 | 拒绝 | 会导致切片错位与假成功；必须标注 estimated |
| 接第三方图像生成 | 拒绝 | 超出用户确认边界；默认 SVG 模板可离线交付 |
| 把 Search/Fetch 结果存全文 | 拒绝 | 版权与合规风险；只存元数据+链接 |

## 证据

- 用户确认的 DeepSeek 接口事实（端点、限制、计费、无时间戳、无图像生成）。
- `docs/DEV_SPEC_v2.3.md` §1/§3/§6/§8。
- 现有 `packages/core/src/schema/providers.ts`（v1/v2）与 `packages/asr` 云通道实现，作为兼容基线。