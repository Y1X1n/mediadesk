# providers v3 + DeepSeek 工具底座（V23-1）证据

日期：2026-12-06；平台：Windows x64；分支 `feat/deepseek-tools-base`。

## 交付

- `packages/core/src/schema/providers.ts`
  - `schema_version` 支持 1/2/3；v3 新增 `deepseek_tools`（`enabled/base_url/api_key_env/timeout_ms` + `asr/tts/ocr/search/fetch` 分项）。
  - `budget_guard` 新增 `daily_text_cny`（可选）、`daily_tts_chars=20000`、`daily_ocr_pages=200`、`daily_search_calls=200`、`daily_fetch_calls=200`。
  - 校验：`base_url` 必须 `https://` 或 `${ENV}`；`slice_seconds ≤ max_seconds ≤ 120`；`max_upload_mb ≤ 8`；字面 `api_key` 仍触发 `MD_CFG_SECRET_LITERAL`。
  - `resolveDeepseekTools()`：v1/v2 或缺少 `deepseek_tools` 时 `configured=false`，五项工具全部 `false`。
  - `config/providers.example.json` 已更新为 v3（DeepSeek 工具默认关闭）。
- `packages/deepseek-tools/`
  - `client.ts`：`DeepseekToolsClient.request()` 统一 fetch 封装；key 只从环境变量读取；AbortSignal + body 读取同一超时；429/5xx 重试 1 次，401/403/400 不重试；错误只含 `path/status/request_id`，不含 key/正文。
  - `budget.ts`：`tools-YYYY-MM-DD.json` 分项账本（分钟/字符/页/次），原子写 + `.tools.lock`；预留→结算/退回幂等；15 分钟过期预留自动回收；旧 `asr-YYYY-MM-DD.json` 只读并入（仅首次、不修改旧文件）；单价常量按官方计费。
  - `consent.ts`：`asr_upload`/`tts_text` 显式同意，按 scope + vendor 匹配；缺失拒绝。
  - 错误码：`MD_DS_TOOLS_DISABLED`(1)、`MD_DS_TOOLS_AUTH`(3)、`MD_DS_TOOLS_RATE_LIMIT`(4)、`MD_DS_TOOLS_TIMEOUT`(6)、`MD_DS_TOOLS_FAILED`(6)、`MD_DS_TOOLS_BUDGET`(3)。

## 客户端接口签名

```ts
new DeepseekToolsClient({ config, env, fetchImpl?, logger?, sleep?, maxRetries?, retryDelayMs? })
  .hasApiKey(): boolean
  .isAvailable(): boolean
  .request<T>({ path, method?, body?, headers?, signal?, timeoutMs? }): Promise<{ status, data: T, requestId? }>
toolsConfigFromProviders(tools, env?): DeepseekToolsConfig
```

## 测试（全离线 fixture，无真实网络/DeepSeek 调用）

`packages/deepseek-tools/test/`：

- `providers-v3.test.ts`（6）：v3 示例通过、v1/v2 兼容与工具禁用、分项开关、未知字段/非 https/切片越界/字面 key/坏 env、预算分项非法、错误码退出码。
- `client.test.ts`（6）：无 key/关闭不请求、Bearer 与 URL、连接超时与 body 挂起超时、429/503 重试一次、400/401/403 不重试、错误脱敏、`${ENV}` 展开。
- `budget-consent.test.ts`（6）：预留→结算幂等、超限拒绝并给剩余/重置、过期回收、旧 ASR 账本只读并入、非法 JSON、单价、同意 scope/vendor。
- `edge.test.ts`（6）：网络错误/已取消 signal、408/504、空响应体、globalThis.fetch、ledgerPath 覆盖与坏字段容错、预留非法数量、consentPath 覆盖与损坏文件。

## 检查

- `pnpm --filter @mediadesk/deepseek-tools test`：4 文件 / 24 测试通过。
- `pnpm build`、`pnpm typecheck`、`pnpm lint`：通过。
- `pnpm test`：全仓通过（含新增 24 测试）。
- `pnpm test:coverage`：lines 83.26%、branches 75.23%（阈值 80/75 通过）；`deepseek-tools` lines 94.49%/96.77%/95.83%、branches 75.53%/89.77%/85%。

## 已知限制

- 未调用真实 DeepSeek API（按约束全离线）；key 有效性未验证。
- TTS/OCR/Search/Fetch 请求字段仍待官方核验（后续 Issue）；本底座只定义传输、预算、同意与错误语义。
- `doctor` 的 v3 状态输出在后续 Issue 补齐；本 PR 不含 CLI/UI。
