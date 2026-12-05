# ADR-0011：平台发布连接器与导出包兜底

- 状态：Accepted
- 日期：2026-12-05
- 相关：`docs/PRD_v2.2.md` §2/§4.6；`docs/DEV_SPEC_v2.2.md` §2/§7；Epic v2.2

## 背景

v2.2 要求 6 平台矩阵发布（抖音、小红书、视频号、B 站、YouTube、X）。但各平台开放能力差异极大：

- 微信公众号：官方草稿/发布 API，仅认证主体，需 IP 白名单。
- YouTube：Data API `videos.insert`，OAuth，默认配额 10,000 units/day。
- X：API v2 媒体上传 + 发帖，2026 按次计费。
- 抖音：`video.create` 需申请权限+用户授权；2024 年收回 `video.create.bind` 代投稿；非 APP 场景 H5 分享发布需申请。
- B 站：开放平台需企业资质、公函、应用审核；**暂未开通个人开发者入驻**。
- 小红书：公开文档未提供个人笔记发布 API；仅官方合作/授权。
- 视频号：官方 API 目录以直播/带货/数据为主，**无公开视频发布 API**。

直接做网页自动化会违反用户红线，且极易触发风控/封号。

## 决策

1. `packages/connectors` + `packages/publisher`：平台能力矩阵为唯一真相源；每个平台适配器声明 `data/publish` 能力。
2. 发布只允许三种模式：
   - `official_api`：平台官方 API + 用户凭据/资质；
   - `export_package`：生成完整导出包，用户在官方创作者后台手工发布；
   - `none`：不可用，UI 不显示假按钮。
3. **禁止** Playwright/Puppeteer/Selenium 网页自动化登录/发帖；禁止绕过登录/DRM/验证码/反爬；禁止使用非官方私有接口。
4. 小红书、视频号默认 `export_package`；抖音、B 站未获批时 `export_package`；WeChat 未认证/无固定 IP 时仅草稿/手工；YouTube/X 默认 `official_api`。
5. 队列 at-least-once + 幂等键；`uncertain` 状态不自动重试；失败保留导出包/响应；状态回读。
6. 导出包结构固定（manifest/video/covers/title/description/platforms/README/checksums），不含密钥；人工步骤写在 README。
7. 凭据只存 safeStorage 密文引用；连接测试/发布在 main 或 Agent host，不在 renderer。

## 后果

- 正面：合规、可离线验收、无封号风险；未开放平台仍有可用交付；平台能力变化只改适配器。
- 负面：小红书/视频号无法一键发布；抖音/B站依赖资质；X 有按次费用；YouTube 受配额；人工步骤降低"全自动"体验。
- 必须明示：产品不承诺"全平台一键直发"；按平台能力显示官方/导出/不可用。

## 备选方案

| 方案 | 结论 | 原因 |
| :--- | :--- | :--- |
| 网页自动化代发 | 拒绝 | 违反红线、封号/合规风险 |
| 非官方私有 API | 拒绝 | 不稳定、违反平台条款 |
| 只做导出包 | 不采纳 | YouTube/X/WeChat 官方能力可用，直发有价值 |
| 只做官方 API | 不采纳 | 小红书/视频号无公开 API，功能缺失 |

## 证据

- 微信 draft_add/freepublish_submit/IP 白名单官方文档。
- YouTube 配额说明；X API 文档；抖音创建视频文档；B站开发者入驻；小红书/视频号开放文档（无个人发布 API）。
- `docs/PRD_v2.2.md` §2 能力矩阵。