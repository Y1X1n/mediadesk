# 跨类目雷达助手（Chrome 扩展）

一个面向内容工作的本地浏览器扩展：把当前作品页一键投递到 MediaDesk 的跨类目雷达，或临时读取当前页面已经加载出来的网络 JSON，整理成账号作品、热评与创作者后台指标后交给本机引擎。

- 清单版本：Manifest V3
- 运行方式：全部逻辑在本地，只访问 `127.0.0.1` 回环地址
- 支持站点：抖音、TikTok、视频号、X
- 不包含任何登录、验证码、风控绕过或重试逻辑

## 文件说明

| 文件 | 作用 |
| --- | --- |
| `manifest.json` | 扩展清单、权限与弹窗入口 |
| `background.js` | 后台服务：右键菜单、本地引擎调用、调试器会话、风险熔断 |
| `capture-normalizer.js` | 纯数据归一化模块，由后台通过 `importScripts` 加载 |
| `popup.html` / `popup.css` / `popup.js` | 琥珀色弹窗界面与交互 |
| `README.md` | 本说明 |

## 加载未打包扩展

1. 先启动 MediaDesk 本地引擎，确认它监听默认端口 `17654`（可在弹窗里改，见下文）。
2. 在 Chrome 地址栏打开 `chrome://extensions/`。
3. 打开右上角「开发者模式」。
4. 点击「加载已解压的扩展程序」，选择本目录 `chrome-extension/`。
5. 建议把「跨类目雷达助手」固定到工具栏；点击图标即可打开弹窗。

> 修改扩展文件后，在 `chrome://extensions/` 里点击该扩展卡片上的刷新按钮，再重新打开弹窗。

## 权限说明

| 权限 | 用途与边界 |
| --- | --- |
| `activeTab` | 在你点击弹窗或右键菜单时，读取当前标签页的地址与标题 |
| `tabs` | 读取当前标签页信息；捕获期间监听标签关闭、跳转与标题变化，以便及时停止并分离调试器 |
| `debugger` | 仅在捕获期间附加调试器并开启网络监听，用 `Network.getResponseBody` 读取已经返回的响应体；任务结束、点停止、关闭弹窗、页面关闭或命中风险时会立即分离 |
| `storage` | 在本机扩展存储里保存端口、最近一次状态、最近错误与捕获进度快照 |
| `contextMenus` | 在页面右键菜单里提供一键投递与页面捕获入口 |
| `host_permissions` | 只申请 `http://127.0.0.1/*` 与 `http://localhost/*`；实际请求固定发往 `127.0.0.1`，不会访问外部服务 |

扩展不会读取或导出浏览器 Cookie，也不会注入页面脚本或修改页面内容。

## 端口配置与连接灯

- 默认端口：`17654`，配置保存在 `chrome.storage.local` 的 `enginePort` 键。
- 在弹窗「本地端口」输入 `1–65535` 的整数，点击「保存端口」或按回车即可。
- 弹窗打开时会调用 `GET http://127.0.0.1:<port>/api/health`：
  - 成功：右上角连接灯变绿，显示「已连接」，并展示引擎版本、数据结构版本与端口；
  - 失败：连接灯变红，显示「未连接」与排查提示。
- 「当前商品」通过 `POST /api/call` 调用 `playbook.list`（参数 `[{}]`）读取，取第一条商品名称；没有商品时显示「未选择商品」。

健康检查返回形如：

```json
{"ok":true,"data":{"version":"5.x.x","schemaVersion":21,"workspaceRoot":"..."}}
```

## 一键投递刷感雷达

入口有两个：

- 弹窗里的「1 秒投递刷感雷达」按钮；
- 页面右键菜单「1 秒投递当前页到跨类目雷达」。

行为：

1. 校验当前标签页属于抖音、TikTok、视频号或 X，且为 `http/https` 页面。
2. 组装 `radar_drop` 载荷，POST 到 `/api/call`，方法为 `extension.ingestNetworkPayload`。
3. 成功：工具栏徽标显示绿色 `OK`，弹窗状态显示「成功」；失败：徽标显示红色 `!`，弹窗显示错误原因。
4. 结果写入 `chrome.storage.local` 的 `lastStatus`，弹窗关闭后重新打开仍能看到最近状态。

投递载荷示例（实际值为当前页面的真实地址与标题）：

```json
{
  "sourceType": "radar_drop",
  "platform": "douyin",
  "url": "https://www.douyin.com/video/...",
  "title": "页面标题",
  "externalId": "",
  "transcript": "",
  "comments": [],
  "metrics": {},
  "capturedAt": "2026-12-15T00:00:00.000Z",
  "meta": {"via": "chrome-extension", "trigger": "popup", "pageHost": "www.douyin.com"}
}
```

## 捕获本页作品 / 评论 JSON

入口：

- 弹窗里的「捕获本页作品/评论 JSON」按钮；
- 页面右键菜单「捕获本页账号作品 / 热评 / 后台数据」。

操作步骤：

1. 打开抖音、TikTok、视频号或 X 的账号页、作品页或创作者后台（只支持 `http/https`）。
2. 点击开始捕获。Chrome 顶部会出现调试提示条，这是 `debugger` 权限的正常表现，任务结束后会自动消失。
3. 保持页面在前台，按正常习惯操作页面：滚动作品列表、打开评论区、切换后台数据面板，让页面自己发出数据请求。
4. 扩展监听网络响应，命中后读取 JSON、归一化并立即投递；也可以点「停止捕获」提前收尾。

匹配的接口：

| 平台 | 响应地址匹配 | 识别类型 |
| --- | --- | --- |
| 抖音 | `/aweme/v1/web/aweme/post/` | `account_works` |
| 抖音 | `/aweme/v1/web/comment/list/` | `comments` |
| TikTok | `/api/post/item_list/` | `account_works` |
| TikTok | `/api/comment/list/` | `comments` |
| TikTok | `/tiktok/creator/analytics/` | `creator_metrics` |
| 视频号 | 匹配主机上的 XHR / Fetch / JSON 响应，按字段形状识别 | `account_works` / `comments` / `creator_metrics` |
| X | 匹配主机上的 XHR / Fetch / JSON 响应，按字段形状识别 | `account_works` / `comments` / `creator_metrics` |

字段归一化要点（只投递结构化 JSON，不投递原始 HTML）：

- 作品：`id/aweme_id/item_id/rest_id` 等作为 `externalId`，`desc/title/text/full_text` 作为标题，`share_url/url/permalink` 作为链接，读取播放、点赞、评论、收藏、分享与发布时间；链接缺失时按平台规则补全。
- 评论：提取 `text/content`、点赞数与作者，整理为 `{text, likes, author?}`。
- 账号指标：从 `follower_count/followers`、`total_favorited/heart_count`、`aweme_count/video_count` 等字段整理出 `followers`、`totalLikes`、`totalWorks`、`following`、`totalViews` 等指标。
- 每个命中的响应单独调用一次 `extension.ingestNetworkPayload`，载荷包含 `sourceType`、`platform`、当前标签页 `url` 与 `title`、`accountHandle`、`externalId`、`works`、`comments`、`metrics`、`capturedAt`、`meta`。

结束条件：

- 最后一次成功投递后，等待 4 秒没有新的匹配数据，自动收尾：分离调试器、徽标变绿 `OK`、弹窗显示「成功」。
- 最长等待 90 秒；若已有投递则按成功收尾，一条都没识别到则按超时失败并显示红色 `!`。
- 点击「停止捕获」、关闭弹窗、关闭标签页、跳转到其他站点、调试器被分离或调试授权被取消，都会停止任务并分离调试器。

## 风险熔断（遇到验证或登录失效立即停手）

以下任一情况出现时，扩展会立即触发熔断，而不是继续捕获：

- 网络响应状态码为 `401` 或 `403`；
- 标签页地址、响应地址或响应体中出现以下任一特征（不区分大小写）：
  `captcha`、`verify`、`验证码`、`滑块`、`安全验证`、`人机验证`、`登录过期`、`login expired`、`风控`；
- 捕获期间标签页跳转后的地址命中上述特征。

熔断动作：

1. 立刻停止当前捕获任务，清空待读取队列与捕获状态；
2. 立刻分离调试器（`chrome.debugger.detach`）；
3. 工具栏徽标显示红色 `!`，弹窗状态区变为红色「风控拦截」并显示手动处理提示；
4. 把错误写入 `chrome.storage.local` 的 `lastError`，并通过消息广播通知弹窗；
5. 不重试、不刷新页面、不自动求解、不绕过任何验证。

之后需要你在浏览器里手动完成验证或重新登录，再重新点击捕获。为安全起见，即使页面内容（例如标题或评论）只是碰巧包含上述词语，也会按熔断处理。

## 隐私说明

- 扩展只请求 `http://127.0.0.1:<port>`，没有外部 CDN、字体、统计或云端接口。
- 捕获到的数据只发往本机 MediaDesk 引擎的 `/api/call`；扩展自身不落盘保存作品正文，只在 `chrome.storage.local` 保存端口、最近状态、最近错误和捕获进度计数。
- 调试器只在捕获期间附加，所有结束路径都会分离；弹窗关闭也会停止捕获。
- 若需要确认网络行为，可在 Chrome 开发者工具中观察扩展 Service Worker 的请求目标，应全部为 `127.0.0.1`。

## 常见问题

- **连接灯一直是红色**：确认本地引擎已启动、端口填写正确，并检查 `http://127.0.0.1:<port>/api/health` 是否可访问。
- **提示无法附加调试器**：该标签页可能已打开开发者工具，或被其他调试类扩展占用；关闭后重试。
- **捕获一直在等待**：确认当前页面属于支持的四类站点，并实际触发了作品列表、评论列表或创作者数据面板的加载。
- **状态显示风控拦截**：按弹窗提示手动完成验证或重新登录，扩展不会自动重试。
