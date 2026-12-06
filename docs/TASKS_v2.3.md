# v2.3 任务树：DeepSeek 工具 API 接入

- 状态：已建单（Epic + 5 功能 Issue + `v2.3 DeepSeek Tools` milestone）
- 基线：`main` @ `b0df574`
- 依据：`docs/DEV_SPEC_v2.3.md`、`docs/adr/ADR-0015-deepseek-tool-apis.md`
- 建单日期：2026-12-06
- 说明：只登记任务与验收；未写实现代码、未创建 PR。

## 1. 任务树

```text
v2.3（Epic #78）
├─ #73 V23-1 providers v3 / deepseek_tools / 工具账本
├─ #74 V23-2 DeepSeek ASR（切片 + 估算时间轴）      ← #73,#22,#25
├─ #75 V23-3 TTS + OCR                              ← #73,#74（可选）
├─ #76 V23-4 Search + Fetch                         ← #73,#40
└─ #77 V23-5 图像降级 + 本地封面模板                ← #73,#26
```

## 2. Issue 一览

| 编号 | 标题 | 分支 / worktree | 前置 | DoD |
| :--- | :--- | :--- | :--- | :--- |
| [#78](https://github.com/Y1X1n/mediadesk/issues/78) | [Epic] DeepSeek 工具 API 接入 | — | — | T1–T7 |
| [#73](https://github.com/Y1X1n/mediadesk/issues/73) | V23-1 providers v3：deepseek_tools 与工具账本 | `feat/73-providers-v3` | — | T1,T2 |
| [#74](https://github.com/Y1X1n/mediadesk/issues/74) | V23-2 DeepSeek ASR：切片转写与估算时间轴 | `feat/74-deepseek-asr` | #73,#22,#25 | T3,T4 |
| [#75](https://github.com/Y1X1n/mediadesk/issues/75) | V23-3 DeepSeek TTS 与 OCR | `feat/75-tts-ocr` | #73,#74 | T5 |
| [#76](https://github.com/Y1X1n/mediadesk/issues/76) | V23-4 DeepSeek Search 与 Fetch | `feat/76-search-fetch` | #73,#40 | T6 |
| [#77](https://github.com/Y1X1n/mediadesk/issues/77) | V23-5 图像降级与本地封面模板 | `feat/77-cover-fallback` | #73,#26 | T7 |

## 3. 依赖图

```mermaid
flowchart LR
  P3[#73 v3] --> ASR[#74 ASR]
  P3 --> TTS[#75 TTS/OCR]
  ASR -. 可选 .-> TTS
  P3 --> SF[#76 Search/Fetch]
  P3 --> COV[#77 Cover]
```

## 4. 合并顺序

1. **#73**（providers v3 + 账本）——所有后续 Issue 的前置。
2. **#74**（ASR）与 **#77**（封面）可并行。
3. **#75**（TTS/OCR）与 **#76**（Search/Fetch）可并行；各自先完成官方字段核验。
- 每 Issue 一 worktree/PR；`Closes #N`；独立审查；不自行合并。

## 5. 关键设计要点

### 5.1 providers v3

- `schema_version: 3`；读兼容 1/2、写统一 3；缺 `deepseek_tools` → 工具 disabled。
- `deepseek_tools`：`base_url`（默认 `https://api.deepseek.com`）、`api_key_env`（默认 `DEEPSEEK_API_KEY`）、`enabled`、`timeout_ms`、`asr/tts/ocr/search/fetch` 子配置。
- `budget_guard` 新增 `daily_text_cny`/`daily_tts_chars`/`daily_ocr_pages`/`daily_search_calls`/`daily_fetch_calls`；保留既有字段。
- 统一账本 `~/.mediadesk/budget/tools-YYYY-MM-DD.json`；旧 `asr-*.json` 只读并入。

### 5.2 ASR 估算时间轴

- 16 kHz/mono/16-bit PCM WAV；115 s 切片、1 s 重叠；115 s 先于 8 MiB 生效。
- 逐片 `POST /v1/tools/asr`，**不发 language/model**；解析 `{request_id,text,duration_ms}`。
- 重叠最长公共前后缀去重（2–30 字符）；标点切句；单句 300 ms–8 s。
- `timing_mode:"estimated"`、`timing_source:"deepseek-asr/char-weight-v1"`、`timing_confidence:"low"`。
- estimated 默认禁止精确切片；字幕标注"请人工校对"；精确模式仅剪映字幕。

### 5.3 图像

- 无 DeepSeek 生图；可选 OpenAI 兼容通道默认关闭。
- 本地 SVG：2350×1000（2.35:1）、1080×1440（3:4）、1920×1080（16:9）；系统字体、离线、可复现。

## 6. 追溯

- 契约/限制/计费：`DEV_SPEC_v2.3.md` §1–§6。
- 决策：`ADR-0015`。
- 待核验：TTS/OCR/Search/Fetch 官方字段（#75/#76 前置）。

## 7. 核对命令

```bash
gh issue list -R Y1X1n/mediadesk --milestone "v2.3 DeepSeek Tools" --state all --limit 20
for n in 73 74 75 76 77 78; do gh issue view "$n" -R Y1X1n/mediadesk; done
gh api repos/Y1X1n/mediadesk/milestones --jq '.[] | [.number,.title,.state] | @tsv'
```