# S3-5 FFmpeg 成片管线证据（Issue #26）

- 日期：2026-12-06
- 环境：Windows 本机；`MEDIADESK_OFFLINE=1`；素材全部 `lavfi` 合成（无版权）。
- FFmpeg：`ffmpeg-static@5.3.0` → `ffmpeg 6.1.1-essentials_build-www.gyan.dev`；ffprobe：`ffprobe-static@3.1.0` → `ffprobe 4.0.2`（版本差异见 `docs/evidence/v2.1/render/packaging-contract.md`）。二进制经 `resources/bin/win32-x64/` 解析，不依赖系统 PATH。

## 实测成片（真实执行，非 mock）

| 项 | 期望 | 实测（`ffprobe.json`） |
| :--- | :--- | :--- |
| 画布 | 1080×1920 | 1080×1920，`display_aspect_ratio=9:16`，`sample_aspect_ratio=1:1` |
| 帧率 | 30fps CFR | `avg_frame_rate=30/1`，`r_frame_rate=30/1`，75 帧 |
| 视频 | h264 / yuv420p | `h264`（High profile）/ `yuv420p` |
| 音频 | aac / 48kHz / 2ch | `aac`（LC）/ `48000` / `2` |
| 时长 | manifest ±200ms | 目标 2500ms，实测 `2.500000s`（偏差 0ms） |
| 响度 | -14 LUFS ±1 | `output_i=-13.99`，`output_tp=-9.19`（`loudness.json`） |

- `manifest.used.json`：本次渲染的 manifest、`run_id`、目标时长、`subtitle_used=true`、`bgm_used=true`、`overlay_count=1` 及完整 `filter_complex`（滤镜链可审计）。
- `ffprobe.json`：已删除 `format.filename`，不含绝对路径/家目录。
- `keyframe-overlay-0.5s.png`：t=0.5s，贴图（红色）出现在指定区间 `[0.1s, 1.0s]` 内，ASS 字幕「字幕烧录验收」可见。
- `keyframe-2.2s.png`：t=2.2s，第二段无贴图，仅字幕；证明贴图 `enable=between(t,...)` 区间生效。

## 滤镜链（顺序固定）

`trim/setpts → scale(1080:1920,force_original_aspect_ratio=increase) → crop → setsar=1 → fps=30 → [可选 scale/pad] → concat → overlay(enable=between) → ass → amix(BGM 0.18) → loudnorm(双遍)`

- 双遍 loudnorm：第一遍 `-f null` 测量（`print_format=json`），第二遍注入 `measured_I/TP/LRA/thresh/offset`；成片后再 `loudnorm` 复测并断言 `|output_i+14|≤1`，未达标即失败，不产出假成功。
- 无音轨源：`anullsrc` 生成 48kHz 立体声静音轨；`silent_audio=true`，跳过响度测量/复测。
- ASS 以相对文件名传入 `ass=asr.ass`，`spawn` 的 `cwd` 设为字幕所在目录，规避 Windows 中文/空格路径在滤镜内的转义问题。
- 输出加 `-t <目标时长>`，即使有 `-loop 1` 贴图或 `-stream_loop -1` BGM 也不会无限输出。

## 失败与安全

- 非法 manifest / 缺失素材 / 字幕不存在 / 非法 `run_id` → `MD_RENDER_VALIDATION`（exit 1），零产物。
- 渲染非零/超时 → `MD_RENDER_FAILED`/`MD_RENDER_TIMEOUT`（exit 6），重试 ≤1；失败保留 `manifest.used.json`、`ffmpeg.log`、`final.tmp.mp4`，不写 `final.mp4`。
- ffprobe 不符 → 同样失败且不落 `final.mp4`；成功才 `rename` 临时文件。
- 命令全部为参数数组 `shell:false`；路径经 `resolveSheetPath`/`resolveWorkspacePath` 守卫；`ffmpeg.log` 经 `redactText` 脱敏（家目录→`~`），超 1MB 截尾。
- 暂不支持 `xfade`/`acrossfade`（会改变总时长/需跨片段同步），显式拒绝并提示改 `hard_cut`。

## 测试（`pnpm --filter @mediadesk/render test` / `pnpm --filter @mediadesk/cli test`）

- render 33 tests：单片段+ASS+双遍 loudnorm（ffprobe 严格通过、时长 ±200ms、响度 ±1）；多片段+贴图区间+BGM（`filter_complex` 含 `amix`/`overlay`）；无音轨静音轨；非法 manifest/缺素材/缺字幕/非法 run_id 零产物；ffprobe 不符重试 1 次后失败且保留中间件；ASS 相对路径/cwd；loudnorm JSON 解析；scale/zoompan/pad 分支；转场拒绝；服务层 edit_plan→manifest、账号定位与错误码。
- cli 66 tests（其中 `sheet-render` 新增 3）：`sheet render` edit_plan→成片 JSON 单行+ffprobe 通过；缺 `--sheet` 用法错误 2 / 不存在 sheet `MD_RENDER_VALIDATION`；非法 run-id 拒绝且零产物。

## PR #65 复审修复（B1 静音+BGM 假成功 / B2 BGM 音量硬编码）

- B1：`needsLoudnorm` 由「无原声」改为「无原声且无 BGM」才跳过；原声静音 + BGM 现在仍双遍 loudnorm 并复测。实测 mute+BGM(0.18) `output_i=-14.00`、`output_tp=-12.77`、`measured=true`（修复前 `-2.85`、`measured=false`）。
- B1 附带：loudnorm JSON 解析原用 `\{[\s\S]*?...\}`，会被更早的非法 `{...}` 噪声吞掉导致解析失败（静音+BGM 实测触发）；改为 `\{[^{}]*"input_i"[^{}]*\}`。全静音混音 `input_i=-inf` 视为无可测响度，不判失败。
- B2：`bgm_volume` 从 manifest 读入（schema 默认 0.18、范围 0–1），滤镜用 `volume=<v.toFixed(3)>`；测试断言 0/0.18/1 三档分别生成 `volume=0.000/0.180/1.000`，实测 1 档 `output_i=-14.00`。
- 测试：render 36（新增 mute+BGM、bgm_volume 三档、无原声无 BGM 跳过三例）；全仓 587 tests；coverage lines 83.01% / branches 75.30%。
