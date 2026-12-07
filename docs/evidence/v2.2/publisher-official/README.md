# V22-PUB2 官方发布适配器：验收证据

- 依据：Issue #50；`docs/DEV_SPEC_v2.2.md` §2/§7；ADR-0011。
- 基于已合并的 PUB1 框架（`packages/publisher`，PR #69 / squash `79fa742`，已在 main），实现官方 API 适配器。

## 适配器

- **YouTube**（`src/youtube.ts`，`official_api`）：**resumable 两段式** —— `POST upload/youtube/v3/videos?uploadType=resumable` 返回 `Location` 会话 URI，再按 `Content-Range` 分块 `PUT`（308 继续，单块默认 8MiB）；OAuth Bearer，标题 ≤100；状态回读 `videos?part=status`。配额错误（403 `quotaExceeded`）→ `MD_PUBLISH_QUOTA_EXCEEDED`；401/403 认证失败不重试；429/5xx 退避 ≤2；同一 idempotencyKey 成功结果内存缓存，不重复上传。
- **X**（`src/x.ts`，`official_api`）：`POST /2/media/upload` + `POST /2/tweets`（正文 ≤280）；返回 detail `billing:'per_call'`（按次计费提示）；认证失败不重试；同一 idempotencyKey 成功结果内存缓存。
- **抖音/B站**（`src/enterprise.ts`，`export_package`）：骨架，需企业资质/应用审核，**默认 disabled**；任何 prepare/publish/status 调用返回 `MD_PUBLISH_PLATFORM_UNAVAILABLE`（退出 4），零网络请求，提示导出包人工发布。
- **共享底座**（`src/http.ts`）：`PublishHttpClient`（注入 fetch、超时、429/5xx 重试 ≤2）、`assertCredentials`（无凭据 → `MD_PUBLISH_CREDENTIAL_MISSING`）、`mapHttpError`（401/403→`MD_PUBLISH_AUTH_FAILED`、429→`MD_PUBLISH_RATE_LIMITED`、5xx→`MD_PUBLISH_UPLOAD_FAILED`）、`externalIdForKey`（幂等外部 ID）。

## 合规

- 凭据只读环境变量/credential_ref（调用方解密注入），本模块不落盘/日志；日志仅记 host/status。
- 只调用官方 API，无网页自动化；未获批/未授权明确 `export_package`，不报"成功"。
- 上传失败重试 ≤2；认证错误不重试；幂等由「任务键去重 + 适配器成功缓存 + `externalIdForKey` 兜底」三层保证。

## 证据

- `adapters.json`：YouTube 成功/配额、X 成功+计费、抖音/B站 `MD_PUBLISH_PLATFORM_UNAVAILABLE`、幂等 ID 示例。

## 测试

- `packages/publisher/test/official.test.ts`（7）：YouTube resumable init/PUT 头与 Content-Range、308 分块、缺少 Location、标题超限、配额 403、认证 401 不重试、429 重试成功/耗尽映射、无凭据、同键幂等；状态回读 processed→published / 空→uncertain；X 媒体+发帖/超长/403 不重试/按次计费/同键幂等、无凭据/媒体无 id；抖音/B站未授权拒绝且零请求。

## 全量校验（本地实跑）

- `pnpm build` / `pnpm typecheck` / `pnpm lint`：通过
- `pnpm test`：841 用例全绿
- `pnpm test:coverage`：全绿，All files lines 83.81% / branches 75.31%
- 未运行 `e2e:desktop`（避免弹窗）；实机需用户 OAuth 凭据与平台配额手动验收。

## 已知限制

- 本机无 YouTube/X 凭据，未实机上传；全部经 mock 覆盖（不写入 CI/仓库）。
- X 媒体上传简化为单次 multipart；超大视频分块留待后续（YouTube 已支持 resumable 分块）。
- 抖音/B站仅骨架（企业资质/审核未获批），不实现具体上传；获批后接入。
