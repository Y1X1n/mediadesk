# MediaDesk v5.1 Code Review 与 OAuth / 7 渠道账号闭环修复规范（DeepSeek 派工版）

> **背景**：用户实测 v5.0 首页「7 渠道矩阵」时，明明在应用里新建了账号、又点开「官方后台 ↗」登录了自己的平台账号，回到首页却发现 **7 张渠道卡片仍然全部显示「未添加 / — 粉丝」**，并且发现**全应用缺少标准 OAuth 授权登录体验**。
> **文档性质**：本规范包含对当前 `refactor/v4-pi-desktop`（HEAD `99aff9f`）的逐行 Code Review 诊断，以及面向 DeepSeek 的**一次跑通修复实施规范**。严禁造假数据、严禁绕过平台风控、严禁破坏 v5.0 既有全部测试与安全红线。

---

## 1. Code Review 实锤问题清单（7 项根因）

| 编号 | 位置（文件与行号） | 实锤缺陷与现象 |
| :---: | :--- | :--- |
| **R1** | `AccountsPage.tsx`、`HomeOverviewPage.tsx:161-190`、`SelfMediaDataPage.tsx:568-570` | **「账号与人设 (`accounts`)」与「渠道账号 (`channel_accounts`)」双表彻底割裂**：用户在「账号与人设」新建账号后首页 7 渠道矩阵完全无变化；`SelfMediaDataPage` 弹窗第 568–570 行甚至只写了一句提示文本「可关联到账号与人设中的账号」，**根本没渲染 `<select>` 关联下拉框，也没传 `accountId`**。 |
| **R2** | `HomeOverviewPage.tsx:181` | **首页「去添加」断链**：点击某张平台卡片（如抖音/YouTube）的「去添加」仅执行 `setPage('selfmedia')`，既不打开添加弹窗、也不带入用户刚点的平台 `platform.id`，体验极度割裂。 |
| **R3** | `packages/desktop/src/main/portal-urls.ts:15-31`、`portal-window.ts:37-41` | **官方后台窗口登录跳转被白名单静默拦死**：`isAllowedPortalUrl` 仅放行 `allowedUrl.hostname` 及其子域名（如 `studio.youtube.com` / `member.bilibili.com` / `creator.douyin.com`），导致各平台真实官方 SSO 登录页（`accounts.google.com`、`passport.bilibili.com`、`sso.douyin.com`、`passport.xiaohongshu.com`、`open.weixin.qq.com`、`twitter.com`）被 `will-navigate` 直接拦截，登录流程卡死！ |
| **R4** | `packages/desktop/src/main/portal-window.ts` | **官方后台登录状态零感知**：用户在独立窗口登完官方后台后，主窗口完全不知道该平台已有本地登录态，卡片仍然冷冰冰显示「未添加」，也没有引导绑定动作。 |
| **R5** | `packages/engine/src/analytics/service.ts:479-575`、`packages/engine/src/pi/models.ts` | **全应用 0 处真正的标准 OAuth 2.0 授权登录**：① YouTube 还在要求手找 `Channel ID` + API Key，未做标准 **Google OAuth 2.0 + PKCE**；② X 未做标准 **X OAuth 2.0 + PKCE**；③ 抖音/B站开放平台未做标准 OAuth 2.0 入口；④ B站明明有免费公开接口 `api.bilibili.com/x/web-interface/card?mid=<uid>`（已在 `resolver` 写过），`syncOfficialChannel` 却直接对 B站抛 `ERR_UNSUPPORTED`；⑤ 大模型侧 `@earendil-works/pi-ai@1.8.0` 原生支持 `models.login(providerId, 'oauth', interaction)`，`ModelRegistry` 与 `SettingsPage` 却完全没接！ |
| **R6** | `SelfMediaDataPage.tsx:231-242, 437, 443, 524` | **`SelfMediaDataPage` 4 处细节 Bug**：① 卡片第 437/443 行只读 `channel.latest?.reads` / `plays`，漏回退 `channel.totalReads` / `channel.totalPlays`，导致 YouTube 同步完 `total_plays` 写入数据库后卡片仍显示 `—`；② `syncOfficial` 后未刷新右侧 `snapshots` 趋势图；③ 渠道账号弹窗**不支持编辑已有账号**（写错只能删）；④ 未渲染人设关联下拉框。 |
| **R7** | `HomeOverviewPage.tsx:82, 197, 219`、`AppContext.tsx:169-172` | **新旧页面入口混用**：首页顶部「新建项目」与「全部项目」仍跳往旧 v4 `workspace` 路由、点近期项目跳往旧 `studio` 路由，未对齐到 v5 的 `shortcopy`（短视频 5 步画布）。 |

---

## 2. 7 大自媒体平台真实鉴权与同步架构（透明合规、绝不造假）

> **合规红线重申**：绝不绕过平台风控/验证码、绝不向官方后台窗口调用 `executeJavaScript` 注入自动化脚本、绝不读取或外传 Cookie 明文、绝不伪造粉丝数字。

各平台按其官方真实开放能力，分级提供最顺手的接入方案：

| 平台 | 首选连接方式（弹窗默认 Tab） | 备选 / 兜底方式 | 同步后自动回填的数据 |
| :--- | :--- | :--- | :--- |
| **YouTube** | **标准 Google OAuth 2.0 + PKCE**（本地 `127.0.0.1` 回调，填一次 Google Desktop Client ID 即可点「OAuth 授权登录」） | Channel ID + YouTube Data API Key / 手动录入 | 自动拉取真实频道名、头像、Channel ID、订阅粉丝数、总播放、视频数，并记录今日快照 |
| **X (Twitter)** | **标准 X OAuth 2.0 + PKCE**（本地 `127.0.0.1` 回调，填 Client ID 即可一键授权） | 手动录入 / CSV 导入 | 自动拉取 `@username`、UID、头像、真实粉丝数，并记录今日快照 |
| **微信公众号** | **官方 AppID + AppSecret 一键连通**（弹窗内直接配置/复用已保存凭据并立即测试同步） | 手动录入 / CSV 导入 | 自动校验 token、拉取官方总粉丝数并写入今日快照 |
| **B站** | **方案 A：主页链接 / UID 免登录公开同步**（免费直连 `api.bilibili.com/x/web-interface/card?mid=<uid>`，零 OAuth 资质即可一键同步！）<br>**方案 B：B站开放平台 OAuth 2.0**（自填开放平台 App Key/Secret） | CSV/Excel 导入 / 官方后台 ↗ | 自动拉取真实 UP 主昵称、头像、UID、粉丝数、总获赞并写入今日快照 |
| **抖音** | **方案 A：抖音开放平台标准 OAuth 2.0**（已申请开放平台 `client_key`/`client_secret` 的团队一键扫码授权）<br>**方案 B：粘贴个人主页链接 / 分享口令绑定**（若设置页配了解析服务自动拉取昵称与粉丝） | 手动填昵称与粉丝 + CSV 导入 + 官方后台 ↗ | 开放平台 OAuth 或解析服务拉取真实昵称/UID/粉丝；否则记录账号档案与官方后台登录态 |
| **小红书** | **诚实说明「小红书官方未向个人桌面开放 OAuth 读数接口」** → 粘贴个人主页链接（若已配解析服务自动拉取）或 10 秒填写昵称+粉丝+关联人设 | CSV/Excel 导入 + 官方后台 ↗ | 记录渠道档案、可选关联写作人设与官方后台会话状态 |
| **微信视频号** | **诚实说明「视频号官方未向个人桌面开放 OAuth 读数接口」** → 10 秒填写视频号名称+粉丝+关联人设 | CSV/Excel 导入 + 官方后台 ↗ | 记录渠道档案、可选关联写作人设与官方后台会话状态 |

---

## 3. 核心工程改造详规

### 3.1 SQLite Migration v3（追加到 `packages/engine/src/storage/db.ts`）

```sql
-- Migration v3: 渠道鉴权模式、头像、OAuth 过期时间
ALTER TABLE channel_accounts ADD COLUMN auth_mode TEXT NOT NULL DEFAULT 'manual';
  -- 'oauth' | 'official_api' | 'public_profile' | 'portal_manual' | 'manual'
ALTER TABLE channel_accounts ADD COLUMN avatar_url TEXT;
ALTER TABLE channel_accounts ADD COLUMN oauth_expires_at TEXT;
```

### 3.2 标准 OAuth 2.0 + PKCE 本地 Loopback 引擎（`packages/engine/src/auth/channel-oauth.ts`）

新建纯 Node/TS 标准 OAuth 2.0 引擎（零额外 npm 依赖，纯 `node:http` + `node:crypto`）：

1. **安全 PKCE + Loopback 机制**：
   - 使用 `crypto.randomBytes(32).toString('base64url')` 生成 `code_verifier`，SHA-256 `base64url` 计算 `code_challenge`（`S256`）；生成随机 `state` 防止 CSRF。
   - 仅监听 `127.0.0.1` 临时端口（支持在配置中指定固定本地端口如 `18766` 以适配部分要求预登记端口的平台，回调路径 `/oauth/callback`）。
   - 超时时间 180 秒，授权完成、失败、取消或超时后**必须在 `finally` 立即 `server.close()`**，返回美观简洁的中文 HTML 成功/失败结果页提示用户可关闭浏览器标签页回到 MediaDesk。
   - 换取到的 `{ accessToken, refreshToken, expiresAt, scope }` 统一通过 `credentials`（Electron `safeStorage` 加密层）以键 `channel-oauth:<channelAccountId>` 持久化存储，**严禁落入 SQLite 明文**；同时支持 `refreshAccessToken(channelAccountId)` 在到期前 5 分钟自动静默刷新！
2. **4 个真实 OAuth 2.0 平台预设配置**：
   - **`youtube`（Google OAuth 2.0 PKCE）**：
     - `authorizeUrl`: `https://accounts.google.com/o/oauth2/v2/auth`
     - `tokenUrl`: `https://oauth2.googleapis.com/token`
     - `scope`: `https://www.googleapis.com/auth/youtube.readonly`
     - 额外参数：`access_type=offline&prompt=consent`
     - 授权成功后立即调用 `GET https://www.googleapis.com/youtube/v3/channels?part=snippet,statistics&mine=true`（带 `Authorization: Bearer <accessToken>`），自动提取频道名 `snippet.title`、头像、`id`、`statistics.subscriberCount`、`statistics.viewCount` → 自动 upsert 到 `channel_accounts`（`auth_mode = 'oauth'`）并写一条今日 `channel_daily_snapshots`！
   - **`x`（X / Twitter OAuth 2.0 PKCE）**：
     - `authorizeUrl`: `https://x.com/i/oauth2/authorize`
     - `tokenUrl`: `https://api.x.com/2/oauth2/token`
     - `scope`: `users.read tweet.read offline.access`
     - 授权成功后立即调用 `GET https://api.x.com/2/users/me?user.fields=public_metrics,profile_image_url`，自动提取 `name`/`username`/`id`/`public_metrics.followers_count` → 自动 upsert 到 `channel_accounts`（`auth_mode = 'oauth'`）并写今日快照！
   - **`douyin`（抖音开放平台标准 OAuth 2.0，需用户自填开放平台 `clientKey` + `clientSecret`）**：
     - `authorizeUrl`: `https://open.douyin.com/platform/oauth/connect/`
     - `tokenUrl`: `https://open.douyin.com/oauth/access_token/`
     - 授权成功后调 `/oauth/userinfo/` 写入昵称/头像/open_id 并设 `auth_mode = 'oauth'`。
   - **`bilibili`（B站开放平台 OAuth 2.0，可选自填 `clientId` + `clientSecret`）**：
     - 同时在 `AnalyticsService.syncOfficialChannel` **新增 B站免 OAuth 公开主页同步**：只要该 B站渠道账号填了 `platformUid`（数字 mid）或 `profileUrl`（`space.bilibili.com/<mid>`），直接调用 `https://api.bilibili.com/x/web-interface/card?mid=<mid>`，自动拉取真实昵称、粉丝数（`follower`）与获赞数（`like_num`），更新 `channel_accounts`（`auth_mode = 'public_profile'`）并写入今日快照！
3. **微信公众号一键连通闭环**：
   - 在首页/账号数据的「连接公众号」弹窗中，允许直接填入并加密保存 `AppID` + `AppSecret` + 公众号名称，保存后立即调用 `syncOfficialChannel` 校验并拉取 `cgi-bin/user/get` 总粉丝数，自动 upsert `channel_accounts`（`auth_mode = 'official_api'`）并写入今日快照，一键点亮首页公众号卡片！

### 3.3 修复 `portal-urls.ts` 官方登录域名白名单 + 合规会话状态感知

1. **修复 `packages/desktop/src/main/portal-urls.ts`**：
   将每平台白名单改为「允许的主域 + 官方登录/SSO 域名数组」，彻底消除登录跳转被拦死 Bug：

   ```ts
   export const PORTAL_ALLOWED_DOMAINS: Readonly<Record<string, readonly string[]>> = {
     wechat: ['mp.weixin.qq.com', 'open.weixin.qq.com', 'weixin.qq.com', 'qq.com'],
     xiaohongshu: ['creator.xiaohongshu.com', 'xiaohongshu.com', 'xhslink.com'],
     douyin: ['creator.douyin.com', 'douyin.com', 'sso.douyin.com', 'open.douyin.com', 'bytedance.com', 'snssdk.com'],
     channels: ['channels.weixin.qq.com', 'mp.weixin.qq.com', 'open.weixin.qq.com', 'weixin.qq.com', 'qq.com'],
     bilibili: ['member.bilibili.com', 'passport.bilibili.com', 'bilibili.com'],
     youtube: ['studio.youtube.com', 'youtube.com', 'accounts.google.com', 'myaccount.google.com', 'google.com'],
     x: ['x.com', 'twitter.com', 'accounts.google.com', 'appleid.apple.com'],
   };
   ```

   `isAllowedPortalUrl(url, platform)` 仅允许 `https:` 且 `hostname === domain || hostname.endsWith('.' + domain)` 命中该平台允许列表；同时对 `setWindowOpenHandler` 若目标 URL 命中该平台允许域（如扫码弹窗/SSO 子页），允许在同一窗口导航而非无脑跳走破坏登录流！

2. **合规的本机登录态布尔检测（`portal-window.ts` + IPC `portal:sessionStatus`）**：
   - 在 `portal-window.ts` 新增 `getPortalSessionStatus(): Promise<Record<string, boolean>>`：
     - 通过 `session.fromPartition('persist:creator-portals').cookies.get({ domain })` 检查每个平台主域在本机 Electron 分区中是否存在至少 1 个非空会话 Cookie；
     - **严禁返回任何 Cookie 名称或值**，仅返回纯布尔值 `{ douyin: true, xiaohongshu: false, ... }`；
     - **严禁调用 `executeJavaScript()`**；
   - 当官方后台窗口触发 `did-navigate` 或 `closed` 事件时，主进程向主窗口广播 `portal:session-changed`，前端刷新各平台 `hasPortalSession` 布尔状态！
   - 卡片状态清晰分级呈现（彻底解决「登完了还显示未添加」的挫败感）：
     - 有 `channel_accounts` 且 `auth_mode === 'oauth'` → 绿徽章 **`OAuth 已授权`**
     - 有 `channel_accounts` 且 `auth_mode === 'official_api'` → 绿徽章 **`官方已连接`**
     - 有 `channel_accounts` 且 `auth_mode === 'public_profile'` → 绿徽章 **`主页已同步`**
     - 有 `channel_accounts` 且 `auth_mode === 'manual' | 'portal_manual'` → 蓝/灰徽章 **`已绑定`（若后台已登录附小绿点「后台在线」）**
     - 无 `channel_accounts` 但 `hasPortalSession === true` → 琥珀徽章 **`后台已登录 · 待建档`**，按钮直接显示 **`完成绑定`**（点击弹出预填该平台的绑定弹窗！）
     - 均无 → 灰徽章 **`未添加`**

### 3.4 补齐 AI 大模型层 `@earendil-works/pi-ai@1.8.0` 原生 OAuth 订阅登录

> 充分利用我们留在底座里的 `pi-ai@1.8.0` 原生能力，用户不必所有大模型都只能手填 API Key！

1. 在 `packages/engine/src/pi/models.ts`：
   - 扩展 `BUILTIN_PROVIDERS` 增加 `openai-codex`（ChatGPT Plus/Pro OAuth 订阅）与 `github-copilot`（可选），同时对 `models.getProvider(id)` 检测 `provider.auth.oauth !== undefined` 导出 `supportsOAuth: boolean` 与 `authType: 'api_key' | 'oauth' | 'none'` 字段到 `ProviderCard`。
   - 新增 `startProviderOAuth(providerId, interaction)` 委托调用 `this.models.login(providerId, 'oauth', interaction)`，以及 `logoutProvider(providerId)` 委托调用 `this.models.logout(providerId)`。
   - 修复 `maskedKeyOf` 与 `isConfigured`：当凭据类型为 `type === 'oauth'` 时正确返回 `authType: 'oauth'` 与 `configured: true`（显示「OAuth 已授权」而非空密钥）。
2. 在 `packages/desktop/src/main/ipc/settings.ts` & `SettingsPage.tsx`：
   - 对所有 `supportsOAuth === true` 的模型厂商卡片，在 API Key 输入栏旁提供 **「OAuth 订阅登录」** 按钮（以及已登录时的 **「退出 OAuth」** 按钮）；
   - 主进程实现 `AuthInteraction` 桥接：收到 `auth_url` 事件自动调用 `shell.openExternal(event.url)` 并把授权链接与 `device_code` 推送到设置页弹窗展示，若厂商流程需要 `manual_code` 回调码则在弹窗内输入回传！

### 3.5 前端交互彻底闭环与细节 Bug 全部修复

1. **全新通用弹窗组件 `ChannelConnectModal.tsx`**（同时复用于首页「7 渠道矩阵」和「账号数据」页）：
   - 首页点任意平台卡片的「去添加 / 完成绑定 / 管理」→ **直接在首页弹出该平台专属弹窗（锁定该平台，无需跳走！）**。
   - 弹窗内置：
     - 顶部清晰标注当前平台能力（如 YouTube 显示 `支持 Google OAuth 2.0 一键授权`；小红书/视频号诚实显示 `官方未向个人桌面开放 OAuth 读数接口，支持主页链接/手动建档与官方后台联动`）。
     - **OAuth / 官方直连 Tab**（YouTube / X / 抖音开放平台 / B站开放平台 / 公众号）：一键发起标准 OAuth 2.0 授权或校验 AppID/AppSecret，授权成功自动拉取昵称/粉丝写入 `channel_accounts` 并关闭弹窗刷新首页！
     - **主页链接 / 手动建档 Tab**（所有 7 平台均可用）：
       - 粘贴本人主页链接（B站点击「读取主页」直接免登录拉回昵称+UID+粉丝；抖音/小红书如已配解析服务自动拉取）；
       - **真正提供「关联写作人设」`<select>` 下拉框**（列出 `accounts` 表中所有账号人设，选完自动预填账号名称并传入 `accountId`，彻底打通「账号与人设」和「7 渠道矩阵」！）
       - 支持编辑已有渠道账号（不再只能删了重建）。
2. **修复 `SelfMediaDataPage.tsx` 4 处 Bug**：
   - 卡片阅读/播放指标改为 `channel.latest?.reads ?? channel.totalReads` 与 `channel.latest?.plays ?? channel.totalPlays`；
   - `syncOfficial` 完成后同步刷新 `snapshots` 趋势图；
   - 支持 B站（`public_profile`）、YouTube（`oauth` 或 `official_api`）、X（`oauth`）、公众号（`official_api`）、抖音（`oauth`）一键「同步官方」；
   - 卡片新增「编辑」按钮，打开预填的 `ChannelConnectModal`。
3. **统一首页路由与文案（`HomeOverviewPage.tsx`）**：
   - 首页「新建项目」跳到 `shortcopy`（短视频文案）并直接唤起新建/画布；「全部项目」跳到 `shortcopy`；点近期创作进入 `shortcopy` 并选中该项目。
   - 在 `AccountsPage.tsx`（账号与人设）右侧增加一块「已绑定的渠道账号」只读关联区 + 「去绑定渠道」快捷按钮，让用户清楚看到“写作人设”和“7 平台渠道账号”的关联关系。

---

## 4. 验收门禁（DoD）与测试要求

1. **新增单元测试（`packages/engine/test/v5-oauth-channels.test.ts`）**：
   - PKCE `S256` 生成与 `state` 校验、`channel-oauth.ts` 本地 `127.0.0.1` loopback 回调换取 token（用测试内 mock `fetchImpl` 完整走通 YouTube & X OAuth 2.0 流并验证写入 `channel_accounts` + `channel_daily_snapshots` + token 进 `CredentialStore` 而非 SQLite 明文）；
   - B站免 OAuth 公开主页同步（`api.bilibili.com/x/web-interface/card`）更新昵称/粉丝/快照；
   - `portal-urls.ts` 白名单测试：验证 `accounts.google.com`、`passport.bilibili.com`、`sso.douyin.com`、`passport.xiaohongshu.com`、`open.weixin.qq.com` 放行，且 `http://` 和非白名单域名（如 `https://evil.example.com`）被严格拦截；
   - `ModelRegistry` OAuth 凭据识别测试（`type: 'oauth'` 时 `configured === true` 且 `authType === 'oauth'`）。
2. **Playwright Electron 真机 E2E 回归**：
   - 验证首页「7 渠道矩阵」点击「去添加」直接弹出对应平台 `ChannelConnectModal`（不跳转离开首页）；
   - 验证选择「关联写作人设」并保存后，首页卡片立刻从「未添加」变为已绑定且展示正确粉丝数；
   - 验证编辑渠道账号、`totalPlays` 正确渲染、设置页展示支持 OAuth 厂商的「OAuth 订阅登录」按钮；
   - 截取更新后的首页 `7 渠道矩阵` 与 `ChannelConnectModal` `1440×900` 截图保存至 `docs/evidence/v5.1/`。
3. **全仓门禁**：运行 `docs/REFACTOR_SPEC_v5.0.md` 第 13.1 节完整 PowerShell 反作弊与工程质量门禁脚本，全部 `PASS` 后提交 1 个干净 commit。

---

## 5. 可直接复制给 DeepSeek 的派工提示词

```text
请完整阅读 `docs/REVIEW_FIX_v5.1_OAUTH_AND_CHANNELS.md`，基于当前 `refactor/v4-pi-desktop`（HEAD `99aff9f`）一次性修复全部 7 项 Code Review 问题（R1–R7），补齐真正的标准 OAuth 2.0 授权流与 7 渠道账号闭环。

本轮核心交付（严禁缩水、严守全部安全与合规红线）：
1. **SQLite Migration v3 + 标准 OAuth 2.0 PKCE 引擎（`packages/engine/src/auth/channel-oauth.ts`）**：
   - 给 `channel_accounts` 新增 `auth_mode`、`avatar_url`、`oauth_expires_at`；
   - 用纯 `node:http` + `node:crypto` 实现 `127.0.0.1` loopback + PKCE (`S256`) + `state` 防 CSRF 的标准 OAuth 2.0 流程，token 加密存入 `safeStorage`（绝不写 SQLite 明文）并支持自动刷新；
   - 真实接通：YouTube（Google OAuth 2.0 PKCE 自动拉频道与订阅/播放）、X（OAuth 2.0 PKCE 自动拉用户与粉丝）、抖音/B站开放平台标准 OAuth 2.0、微信公众号 AppID/AppSecret 一键连通与同步、以及 **B站免 OAuth 公开主页同步**（`api.bilibili.com/x/web-interface/card`）。
2. **修复官方后台窗口登录拦截与状态感知（`portal-urls.ts` + `portal-window.ts`）**：
   - 按文档 §3.3 补全 7 平台真实官方 SSO 登录域名白名单（解决 Google/B站/抖音/小红书/微信登录跳转被拦死的问题），仍严禁 `webviewTag: true` 与 `executeJavaScript()`；
   - 新增 `portal:sessionStatus` 仅通过本机 `persist:creator-portals` 检查会话 Cookie 存在性并返回纯布尔值（绝不读取/回传 Cookie 明文），窗口导航/关闭时广播刷新，让首页卡片明确区分「OAuth 已授权 / 官方已连接 / 主页已同步 / 后台已登录·待建档 / 已绑定 / 未添加」。
3. **打通「7 渠道矩阵」与「账号与人设」**：
   - 新建 `ChannelConnectModal.tsx`，首页点任意平台卡片直接弹窗完成 OAuth 授权 / 公众号配置 / 主页链接读取 / 关联写作人设建档与编辑（不再裸跳页面）；
   - 修复 `SelfMediaDataPage.tsx` 漏显 `totalReads`/`totalPlays`、缺人设 `<select>`、不支持编辑已有渠道、`syncOfficial` 不刷新趋势图 4 处 Bug；
   - 对齐首页「新建项目 / 近期创作」到 `shortcopy`，并在 `AccountsPage.tsx` 展示已关联的渠道账号。
4. **补齐 AI 模型层 `pi-ai@1.8.0` 原生 OAuth 订阅登录**：
   - 在 `ModelRegistry` 与 `SettingsPage` 接入 `models.login(providerId, 'oauth', interaction)` 与 `models.logout`，支持 `pi-ai` 内置支持 OAuth 的厂商（如 `openai-codex` 等）一键 OAuth 订阅登录与状态展示。
5. **验收**：补齐 `v5-oauth-channels.test.ts` 单测 + Playwright Electron 真机 E2E 与 `docs/evidence/v5.1/` 截图，运行 `docs/REFACTOR_SPEC_v5.0.md` §13.1 完整 PowerShell 反作弊脚本全绿后提交 1 个干净 commit。
```
