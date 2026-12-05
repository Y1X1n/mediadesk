# ADR-0008：云端 Whisper 为主、本地 faster-whisper 兜底的 ASR 双通道

- 状态：Accepted
- 日期：2026-12-05
- 相关：`docs/DEV_SPEC_v2.1.md` §4；`docs/PRD_v2.1.md` §5.3；Issue 组 `asr`

## 背景

需要毫秒级字幕源，但项目明确不自研 ASR。云端 OpenAI-compatible Whisper API 质量/速度好，但存在隐私、成本、限流与网络不可用；本地兜底需要可安装、可替换。环境已装 Python `3.13.17`，用户建议 `faster-whisper` sidecar。

核验（2026-12-05）：

- OpenAI 转录端点 `/audio/transcriptions`：multipart；支持 `whisper-1`、`gpt-4o-transcribe` 等；`response_format=verbose_json` + `timestamp_granularities[]=segment` 可得分段；`whisper-1` 官方标注 2027-02-26 停用。
- PyPI `faster-whisper 1.2.1`：MIT，`requires_python >=3.9`；`ctranslate2 4.9.2`：MIT，`requires_python >=3.9`。
- 本机 Python `3.13.17`。

## 决策

1. `packages/asr` 定义 `AsrAdapter` 接口；云与本地均为适配器，可替换/禁用。
2. 云端为主：OpenAI-compatible `/v1/audio/transcriptions`，默认模型 `whisper-1`（可映射），`language=zh`，`response_format=verbose_json`，`timestamp_granularities[]=segment`；FFmpeg 抽 16kHz 单声道 FLAC；超 20MB 自动分段并合并时间戳。
3. 超时 120s；429/5xx 重试 1 次（2s/8s）；401/400 不重试；413 分段；连续 3 次失败切本地。
4. 本地兜底：`faster-whisper==1.2.1` sidecar（Python 3.13 venv，`ctranslate2==4.9.2`）；模型缓存 `~/.mediadesk/models/faster-whisper`；默认 `small` CPU int8，可选 `large-v3` GPU。
5. 隐私：云上传前显式同意；音频/正文不入日志；可强制本地。成本：`daily_asr_minutes` 预算守卫，超限拒绝。
6. 断句在 `asr` 包完成：按 handbook `subtitle_max_chars_per_line`，输出 SRT + ASS；LLM 不负责重新断句。
7. `whisper.cpp` 仅保留适配器位，不默认实现；Python wheel 在 3.13 不可用时的降级路径。

## 后果

- 正面：质量优先 + 隐私/离线兜底；成本可控；模型可迁移（应对 `whisper-1` 停用）。
- 负面：本地安装/模型下载体积与首启复杂度；Python 3.13 与 `ctranslate2` wheel 兼容性需实机验证；云 ASR 条款与隐私需用户确认。
- 风险：模型许可/下载源；长音频分段边界重复；中文专名/数字校对仍需人工。

## 备选方案

| 方案 | 结论 | 原因 |
| :--- | :--- | :--- |
| 仅云端 | 拒绝 | 网络/隐私/限流无兜底 |
| 仅本地 | 拒绝 | 质量/速度/安装成本不适合所有用户 |
| whisper.cpp 默认 | 备选 | 免 Python 但模型/构建复杂；保留适配器 |
| 自研 ASR | 拒绝 | 违反边界 |

## 证据

- OpenAI OpenAPI spec（`/audio/transcriptions` 字段、模型、`whisper-1` 停用日期）。
- PyPI JSON：`faster-whisper 1.2.1`（MIT, >=3.9）、`ctranslate2 4.9.2`（MIT, >=3.9）。
- 本机 `python --version` = 3.13.17。
- `docs/DEV_SPEC_v2.1.md` §4。