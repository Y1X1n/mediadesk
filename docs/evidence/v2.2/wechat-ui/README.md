# V22-WX3 公众号发布 UI：验收证据

- 依据：Issue #48；`docs/PRD_v2.2.md` §4.5；`docs/DEV_SPEC_v2.2.md` §6/§10；ADR-0013。
- 页面：桌面「发布中心 → 公众号发布」（`#/wechat`），组件 `packages/desktop/src/renderer/src/components/WechatPanel.tsx`。
- 数据层：`packages/desktop/src/main/wechat.ts`（`WechatData`）。
- 依赖：WX1 画布生成 `wechat_article.json`；WX2 `WechatApiClient` / `publishWechatArticle`。

## 能力

- **导入→改写→排版→标题→封面→预览→草稿/发布 分步界面**：
  - ① 导入与排版：md/txt 文本 → `importWechatMarkdown` → `buildWechatArticle`（6 组标题 + 2.35:1 封面 + 主题预览），写 `wechat_article.json`（不调微信）。
  - ② 预览：正文 HTML（main 经 `assertNoScript`）+ 940×400 封面 SVG + 标题/作者/摘要/图片计数；受限容器渲染，不依赖 iframe/外链（CSP 兼容）。
  - ③ 草稿/发布：`推送草稿`（图片转存/草稿新增或更新）与 `提交发布`（+ freepublish 提交/回读）。
  - ④ 导出 ZIP / 回读状态按钮。
- **发布进度**：`mdesk:wechat:publish-progress` 事件，步骤含读取、图片 N/N、封面、草稿、发布、回读、完成。
- **回读校验**：`图片 N/N 已转存`、`封面已上传/未上传`、`草稿已推送/待推送`、发布状态 0–6 与 article_url。
- **状态门控**：未配置凭据 → 草稿/发布按钮均禁用并说明；账号未验证/无固定 IP → 只保留“推送草稿/手工发布”，`提交发布` 禁用；40164 等错误展示中文修复建议（`WECHAT_ERROR_HINTS`）并可复制诊断（不含密钥）。
- **幂等**：
  - 前端：按钮 disabled + 同一 `accountId:sheetId:action` 共享 in-flight Promise。
  - 服务端：已发布且**内容哈希未变**（`published_content_hash = sha256(title/author/digest/html/图片路径)`）直接返回既有结果（`alreadySubmitted=true`），不再提交；内容改动则视为新稿重新提交。
- **失败重试**：图片逐张成功即写回 `image_uploads` 映射；后续图片/发布失败保留已上传映射与草稿，重试复用缓存不重复转存；失败码写入 `last_error`（仅错误码，脱敏），UI 展示并可重试；不覆盖人工正文（仅 publish 读文件，不重写标题/正文）。
- **IPC 安全**：`mdesk:wechat:status|read|generate|titles|cover|export|readback|publish` 白名单 + Zod 严格校验（`wechatGenerateSchema`/`wechatPublishSchema` 拒绝多余字段/密钥/路径）；渲染进程无 Node；IPC DTO 不含 AppSecret。

## 契约测试（注入 fetch，离线）

- `packages/wechat/test/api.test.ts`（11）：无凭据零请求、token 缓存/提前刷新、图片/封面、draft/发布/回读、40164 不重试、53503、日志/错误脱敏。
- `packages/wechat/test/publish.test.ts`（6）：无凭据不写回、图片→draft→publish→回读写回、封面上传、仅草稿更新、**图片失败保留映射且重试不重复上传**、**内容哈希幂等**。
- `packages/desktop/test/wechat.test.ts`（10）：无凭据拒绝零请求、预览/跨账号隔离、发布回读+重复点击幂等、封面复用/缺失、并发去重、40164 降级重试、generate 离线排版、图片失败保留草稿、内容哈希幂等、导出/回读/脱敏。
- `packages/desktop/test/wechat-ui.test.ts`（4）：按钮禁用矩阵（含未验证仅草稿）、回读清单、组件初始态、进度/错误文案。
- `packages/desktop/test/ipc.test.ts`：`wechatPublishSchema` 拒绝 action/密钥/路径注入。

## 验证（本地实跑）

- `pnpm build` / `pnpm typecheck` / `pnpm lint`：通过
- `pnpm --filter @mediadesk/desktop --filter @mediadesk/wechat test`：desktop 87 用例 + wechat 36 用例全绿
- `pnpm test`：975 用例全绿
- `pnpm test:coverage`：全绿，All files lines 83.82% / branches 76.05%
- 未运行 `e2e:desktop`（避免弹窗）。

## 未验证（需用户凭据）

- **真实公众号发布未验证**：本机未配置 AppID/AppSecret 与固定出口 IP，未调用真实微信接口；发布/回读均由注入 fetch 的契约测试覆盖请求体、错误码映射与脱敏。
- 实机验收项：认证主体发布、IP 白名单（40164）实测、真实图片转存与草稿 media_id 回读。
