# DeepSeek 云端 ASR（V23-2 / Issue #74）证据

日期：2026-12-07；平台：Windows x64；分支 `feat/asr-deepseek-v2`（Stacked on 已合并的 #80 providers v3 底座）。

## 官方事实（已核实，api-docs.deepseek.com/zh-cn/guides/asr）

- `POST https://api.deepseek.com/v1/tools/asr`，multipart `file`
- 仅 16-bit PCM WAV / Ogg Opus；WAV 采样率 8000/16000/22050/24000/32000/44100/48000Hz
- ≤8 MiB；≤120 s；无 language 参数；每账号并发 50
- 返回 `{request_id,text,duration_ms}`，**无时间戳/分段**
- 错误：400/408/413/429/503/504；计费 0.78 元/小时

## 实现

- `packages/asr/src/cloud-deepseek/audio.ts`
  - 任意输入 → `-vn -ac 1 -ar 16000 -c:a pcm_s16le -f wav`（仅音频重采样，不走成片管线）。
  - 切片按 120s 与 8MiB 双约束：默认 115s、1s 重叠；16k×2B×115s≈3.68MiB，故 115s 先于 8MiB 生效；更小体积上限按 `floor(maxBytes/(rate×2))` 收紧。
  - 临时文件任务结束（成功/失败/取消）清理，不保留音频。
- `packages/asr/src/cloud-deepseek/timeline.ts`
  - 相邻片最长公共后缀/前缀去重（2–30 字符）；超过 30 字符保留原文并记 `merge_warning`。
  - `char-weight-v1`：CJK/emoji 1.0、ASCII 0.5、空白 0.25、标点 0.5；逐片按权重分配时长，标点切句，单句 300ms–8s；输出严格单调、不重叠、不越界。
  - 输出 `timing_mode: "estimated"`、`timing_source: "deepseek-asr/char-weight-v1"`、`timing_confidence: "low"`、`parts[]`；`exact` 保留给剪映识别字幕。
- `packages/asr/src/cloud-deepseek/adapter.ts`（`DeepseekAsrAdapter implements AsrAdapter`）
  - 上传前显式同意；key 只从环境变量（经 `@mediadesk/deepseek-tools`）。
  - 429/503 退避重试 1 次；413 缩小切片（0.5 倍）并强制重切一次；408/504 → 超时错误码；401/403 不重试。
  - 预算按分钟预留→结算/回退（`MD_ASR_BUDGET`）。
- `packages/core/src/schema/asr.ts`：`schema_version` 支持 3；新增 `timing_mode`/`timing_source`/`timing_confidence`/`parts`/段级 `timing`；`estimated` 必须声明 `timing_source`；v1/v2 文档继续可读。
- CLI：`mdesk sheet asr --provider deepseek`，结果含 `timingMode`，人类输出标注“时间轴为估算，请人工校对”。
- 本地 faster-whisper 注册取消（PR #79 已关闭）：`AsrProvider` 类型保留兼容旧数据，但不再提供适配器。

## 测试（全离线 mock）

`packages/asr/test/deepseek-asr.test.ts`（7）：

- 16k mono 16-bit WAV 参数与 115s/1s 切片；体积上限收紧切片。
- 重叠去重（2–30 字符）；时间轴单调不重叠不越界、单句 300ms–8s、`estimated` 标记与 `parts`。
- 200 → 可解析的 `asr.json` v3（`timing_mode=estimated`、`parts`）。
- 413 → 缩小切片（57s）并强制重切后成功。
- 429 → 退避 1s 重试成功；408/504 → 超时错误码。
- 未同意拒绝；预算超限 `MD_ASR_BUDGET`；成功按分钟入账。

`packages/core/test/asr-timing.test.ts`（4）：estimated/exact、缺 timing_source 拒绝、v2 兼容、非法 parts。

`packages/asr/test/sheet-asr.test.ts` 新增：`--provider deepseek` 写 asr.json v3 估算时间轴；未知 provider 拒绝。

## 检查

- `pnpm build` / `typecheck` / `lint`：通过。
- `pnpm test`：全仓通过（asr 51、core 334 等）。
- `pnpm test:coverage`：lines 83.45%、branches 75.18%（阈值 80/75）。

## 已知限制

- 时间轴为估算（DeepSeek ASR 无时间戳）；精确时间轴需剪映识别字幕导入（`timing_mode: "exact"`）。
- 未调用真实 DeepSeek API（全离线）；真实 key 验收需用户提供后手动执行，不写入仓库。
- 桌面 ASR 入口沿用既有 `sheet asr`；讨论页不直接触发 ASR。
