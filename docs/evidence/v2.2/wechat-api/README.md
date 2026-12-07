# V22-WX2 公众号官方连接器：验收证据

- 依据：Issue #47；`docs/DEV_SPEC_v2.2.md` §6.2；ADR-0013。
- 实现：`packages/wechat/src/official/api.ts`（`WechatApiClient`）+ `official/publish.ts`（`publishWechatArticle` 编排）；官方 API 与 WX1 画布隔离在 `official/` 子目录。

## 能力

- **access_token**：`GET /cgi-bin/token`，内存缓存（提前 **5 分钟**过期，短有效期不后延），过期/`force` 刷新；**token 不落盘/不打印**，日志仅记 `token_hash`。
- **图片转存**：`POST /cgi-bin/media/uploadimg`（jpg/png ≤1MB）→ 微信 URL；封面上传永久素材 `POST /cgi-bin/material/add_material?type=image` → `thumb_media_id`。
- **草稿**：`POST /cgi-bin/draft/add` / `draft/update`；字段校验 title≤32、author≤16、digest≤120、正文 <20k 字符/<1MB；封面 `cover_info.crop_percent_list` 支持 `2.35_1`。
- **发布**：`POST /cgi-bin/freepublish/submit` → `publish_id`；**提交成功≠完成**。
- **回读**：`POST /cgi-bin/freepublish/get` → `publish_status` 0–6（`PUBLISH_STATUS_LABELS`），article_url、fail_idx。
- **无凭据**：全链禁用 `MD_WECHAT_CREDENTIAL_MISSING`（CLI 退出码 3；不发起任何请求、不写回）。
- **错误映射**：40164→`MD_WECHAT_IP_NOT_ALLOWED`（IP 白名单提示）；40125/40013/53503/53504→`MD_WECHAT_AUTH_FAILED`（不重试）；45009→`MD_WECHAT_LIMIT`；53505/其余→`MD_WECHAT_API_FAILED`。
- **编排**（`publishWechatArticle`）：读本地 `wechat_article.json` → 上传正文图片并替换为微信 URL → 新增/更新草稿 → 可选提交发布+回读 → 写回 `draft_media_id/publish_id/readback_url/status`；失败保留已上传映射。

## 合规

- AppSecret 由调用方从 safeStorage 解密注入，本模块不写盘/日志；错误 details 与日志均不含明文（测试断言）。
- 所有请求经注入 fetch（离线 fixture 可测）；不网页自动化、不绕过 IP 白名单。
- 未认证/无固定 IP：`publish:false` 仅草稿，UI/CLI 应明示"仅草稿/手工"。

## 证据

- `official-contract.json`：限制、状态 0–6 映射、错误码诊断（40164/40125/40013/45009/53503/53504/53505）。

## 测试

- `packages/wechat/test/api.test.ts`（11）：无凭据禁用零请求（exit 3）、token 缓存/提前 5 分钟/短有效期/force 刷新、token 错误映射、图片 ≤1MB/类型、封面上传、draft/发布/回读、字段超限、40164 映射且不重试、53503 鉴权错误、日志/错误脱敏。
- `packages/wechat/test/publish.test.ts`（3）：无凭据不写回、上传→草稿→发布→回读并写回、仅草稿（更新已有 draft，不调用发布）。

## 全量校验（本地实跑）

- `pnpm build` / `pnpm typecheck` / `pnpm lint`：通过
- `pnpm test`：848 用例全绿
- `pnpm test:coverage`：全绿，All files lines 84.01% / branches 75.45%
- 未运行 `e2e:desktop`（避免弹窗）；实机需用户 AppID/AppSecret 与 IP 白名单手动验收。

## 已知限制

- 本机无公众号凭据，未实机调用；全部经 mock 覆盖。
- 发布需认证主体与固定出口 IP；未认证/动态 IP 场景仅支持草稿/手工（不内置代理）。
- 封面需用户先生成并上传 2.35:1 PNG 永久素材；发布前缺 `cover_media_id` 会明确拒绝。
