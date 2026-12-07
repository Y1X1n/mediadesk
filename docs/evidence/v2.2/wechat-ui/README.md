# V22-WX3 公众号发布 UI：验收证据

- 依据：Issue #48；`docs/PRD_v2.2.md` §4.5；`docs/DEV_SPEC_v2.2.md` §6/§10；ADR-0013。
- 页面：桌面「发布中心 → 公众号发布」（`#/wechat`），组件 `packages/desktop/src/renderer/src/components/WechatPanel.tsx`。
- 数据层：`packages/desktop/src/main/wechat.ts`（`WechatData`）。
- 依赖：WX1 画布生成 `wechat_article.json`；WX2 `WechatApiClient` / `publishWechatArticle`。

## 能力

- **草稿预览**：正文 HTML（main 经 `assertNoScript` 校验）+ 940×400（2.35:1）封面 SVG + 标题/作者/摘要/图片计数。
- **发布流程**：`推送草稿`（图片转存/草稿新增或更新）与 `提交发布`（+ freepublish 提交/回读）；进度事件 `mdesk:wechat:publish-progress`，步骤含读取、图片 N/N、封面、草稿、发布、回读、完成。
- **回读校验**：`图片 N/N 已转存`、`封面已上传/未上传`、`草稿已推送/待推送`、发布状态 0–6 与 article_url。
- **错误/重试**：错误面板展示 code/message/remediation（40164 IP 白名单、40125/40013/53503/53504 认证、45009 限流等），可复制诊断并重试上次动作。
- **未配置凭据**：按钮禁用并说明；`MD_WECHAT_CREDENTIAL_MISSING`，不发起请求、不伪造成功。
- **幂等**：同一 `accountId:sheetId:action` 共享 in-flight Promise；已发布成功再次点击直接返回既有记录，不重复提交。
- **IPC 安全**：`mdesk:wechat:status|read|publish` 白名单 + Zod 严格校验；渲染进程无 Node；IPC DTO 不含 AppSecret（密钥仅 main 从连接器 safeStorage/环境变量读取）。

## 测试（不跑 e2e）

- `packages/desktop/test/wechat.test.ts`（6）：无凭据禁用零请求、预览/跨账号隔离、发布回读与重复点击幂等、封面复用/缺失、并发去重、40164 映射与重试。
- `packages/desktop/test/wechat-ui.test.ts`（4）：按钮禁用矩阵、回读清单、组件初始态、进度/错误文案。
- `packages/desktop/test/ipc.test.ts`：`wechatPublishSchema` 拒绝 action/密钥/路径注入。
- `packages/wechat/test/publish.test.ts`：封面永久素材上传 + 进度回调。

## 验证（本地实跑）

- `pnpm build` / `pnpm typecheck` / `pnpm lint`：通过
- `pnpm test`：962 用例全绿
- `pnpm test:coverage`：全绿，All files lines 83.87% / branches 75.83%
- 未运行 `e2e:desktop`（避免弹窗）；实机发布需用户公众号凭据与 IP 白名单手动验收。
