# V23-3 DeepSeek TTS 与 OCR：验收证据

- 依据：Issue #75；`docs/DEV_SPEC_v2.3.md` §4/§5。
- **官方字段核验（2026-12-07）**：
  - TTS：https://api-docs.deepseek.com/api/tts/ 与 /guides/tts/
  - OCR：https://api-docs.deepseek.com/api/ocr/ 与 /guides/ocr/
  - 结论已写回 `docs/DEV_SPEC_v2.3.md` §4/§5，并固化在 `official-fields.json`。

## 核验要点（与实现一致）

- **TTS** `POST /v1/tools/tts`（JSON）：`text`（≤10,000 计费字符，body ≤64 KiB）、`voice_id`（`stella`/`tide`）、`format`（`wav`/`pcm`）、`filter_markdown`。响应音频流；400/429/503/504；**计费 3 元/万字符（限时 5 折 1.5 元），中文按 2 计费字符**。官方不支持 mp3。
- **OCR** `POST /v1/tools/ocr`（multipart）：`file` + `purpose`（`text_recognition`/`rich_layout_recognition`）；PDF/Word/PPT/图片；≤100 MiB、≤1,000 页；响应 `{id,page_count,pages[{index,text,finish_reason}],usage}`；**计费 1.5 元/千页，按成功 `page_count`**。

## 实现

- `packages/deepseek-tools/src/tts.ts`：`synthesizeSpeech`（切分→逐段合成→拼接→原子写）、`splitForTts`（句末→逗号→硬切）、`billedChars`（中文×2）、`ttsOutputDir`（路径守卫）；字符预算预留/结算/退回；输出相对工作区根路径；voice/format 校验（`default`→`stella`，拒绝 mp3）。
- `packages/deepseek-tools/src/ocr.ts`：`recognizeDocument`（multipart、页数预检、按实际 page_count 计费、失败退回）、`buildOcrMultipart`、`estimatePdfPages`（无第三方依赖）、`contentTypeFor`、`ocrOutputPath`；输出 `public_pool/materials/ocr/{id}.json`（不覆盖原图）。
- `packages/deepseek-tools/src/client.ts`：新增 `requestBinary`（音频流）与 `responseType`；错误语义同 JSON 路径。
- 同意：新增 `ocr_image` scope；TTS/OCR 上传前均强制 `assertConsent`。
- CLI：`mdesk tools tts --account --sheet [--text|--file] [--voice] [--format] --consent`；`mdesk tools ocr --file [--purpose] [--out] --consent`；输出相对路径；未启用/无 key → `MD_DS_TOOLS_DISABLED`（不静默改用其他厂商）。
- 配置：`tts.voice` 默认 `stella`、`tts.format` 默认 `wav`（对齐官方；历史 mp3 需迁移）。

## 证据

- `official-fields.json`：核验字段、限制、来源链接与示例（billedChars/切分/PDF 页数/类型推断）。

## 测试

- `packages/deepseek-tools/test/tts.test.ts`（6）：计费字符/切分、未同意/未知 voice-format 拒绝、超长分段拼接与相对路径、字符预算超限/成功计费/失败退回/输出越界、pcm 扩展与无 key 禁用、`requestBinary` 错误映射。
- `packages/deepseek-tools/test/ocr.test.ts`（3）：类型/multipart/PDF 页数、成功写 JSON 与按页计费、页预算/失败不计费/error 对象、文件缺失/越界/超页拒绝。
- `packages/cli/test/tools-tts-ocr.test.ts`（3）+ `tools-handler.test.ts`（3）：未启用禁用、无 key 禁用、预算/类型拒绝、缺参用法错误、缺 providers。

## 全量校验（本地实跑）

- `pnpm build` / `pnpm typecheck` / `pnpm lint`：通过
- `pnpm test`：950 用例全绿
- `pnpm test:coverage`：全绿，All files lines 83.92% / branches 75.71%
- 未运行 `e2e:desktop`（避免弹窗）。

## 已知限制

- 真实调用需用户 `DEEPSEEK_API_KEY`，本机无凭据，未执行真实 TTS/OCR（全离线 mock 覆盖；接口注入式）。
- TTS WebSocket 流式、OCR 版面还原/表格结构化不在本 Issue 范围（官方未提供结构化输出）。
- PDF 页数为本地正则预检（用于预算/上限）；实际以官方 `page_count` 结算。
