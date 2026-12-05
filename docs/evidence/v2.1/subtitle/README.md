# Issue #24 字幕断句与 SRT/ASS 测试证据

- 日期：2026-12-06
- 环境：Windows 本机，MEDIADESK_OFFLINE=1；纯本地，无 LLM/网络
- 命令：`pnpm build`（exit 0）
- 命令：`pnpm typecheck`（exit 0）
- 命令：`pnpm lint`（exit 0）
- 命令：`pnpm test`（exit 0）
  - core 247 / materials 35 / render 21 / desktop 24 / subtitle 23 / radar 12 / pi-extension 6 / cli 55；合计 423 passed
- 命令：`pnpm --filter @mediadesk/subtitle test`（exit 0，3 files / 23 tests passed）
- 命令：`pnpm test:coverage`（exit 0，49 files / 423 tests passed）
- coverage：全仓 lines 83.19%、branches 76.24%（阈值 80/75 未降）；`packages/subtitle/src` lines 89.58%、branches 81.50%（新增包阈值 lines≥80/branches≥75 通过）

## V8 验收对照

- 11 字限制：`segment.test.ts` 多段混合与 V8 用例逐行断言 `Array.from(line).length ≤ 11`；样本 `asr.srt` 行宽 `[11,5,11,4,11,3]`，最大 11；行宽上限 5–30 与 handbook/schema 一致。
- 标点：token 化将标点附到前一 token；硬切/超长行切分点跳过标点（`Programming，` 不拆成 `Programming`+`，`）；用例断言行首不为 `，。`，不吞标点；英文/数字专名不拆词。
- 最多 2 行：所有 cue `lines.length ≤ 2`；超 2 行强制新 cue。
- 时间：每 cue 0.8–6s、严格 `start ≥ previous.end`、`end ≤ duration`；末尾 300ms / 581ms 残余合并或借时间；单字符 9s 段截断到 6s 并标记 `unsplittable`；时间只在源段区间分配，不重算。
- 跨段：短相邻段在 ≤2 行、≤6s、无重叠时合并；否则保持独立。
- 异常：非整数/倒置/重叠时间戳 → `MD_SUBTITLE_INVALID`；空段跳过。
- SRT：序号/`HH:MM:SS,mmm --> ...` 格式、文本断言、块数等于 cue 数。
- ASS：1080×1920 模板、`Style: Default,Noto Sans SC,56`、`Dialogue` 时间；`{`/`}`/`\` 转义，`{\pos}` 注入不生效。
- 幂等：同输入二次生成（force）字节一致；任一 `asr.srt`/`asr.ass` 存在即默认跳过（`skipped=true`），保护人工微调，仅刷新 `asr.json.segmentation`；`--force` 才覆盖。
- 落盘顺序：先校验（行宽/`parseAsr`）并序列化，再原子写 SRT/ASS/`asr.json`；失败零落盘。
- 证据 SRT/ASS 与实现一致使用 LF（`.gitattributes` 固定 `docs/evidence/v2.1/subtitle/* eol=lf`）。
- `asr.json` v2 `segmentation={rules_version:'v1',max_chars_per_line:11}` 写回；`srt_file/asr.ass_file` 落盘。
- CLI：`mdesk sheet subtitle --sheet <id> [--account] [--overwrite]`，缺 `--sheet` 退出 2；不存在 sheet → `MD_SUBTITLE_OUTPUT`；JSON 单行。

## 偏差 / 风险

1. `#22 ASR` 尚未合并到 main，本分支从 `608ef1f` 拉出并移植 `asr.json` v2 schema 与错误码；与 #22 合并时需按同语义对齐（segmentation/srt_file/ass_file 已一致）。
2. 跨段合并只在 ≤2 行、≤6s 内进行；超限保持独立，避免吞掉标点或破坏时间边界。
3. ASS 样式为内置竖屏模板（Noto Sans SC/56/描边 2），不读取母版字体文件；字体授权由发行侧确认。
4. 极长不可分 token 会按字符上限硬切（保行宽优先），属可接受降级；中文专名/数字仍建议人工校对。
