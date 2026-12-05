# MediaDesk v2.2 开发规范（工作台功能对齐）

- 状态：可执行规范（供拆 Issue / 评审 / 验收）
- 基线：`main` @ `90b16d0`；v2.1 规范 Issue #17–#31
- 参考：`docs/PRD_v2.2.md`、v2.1 PRD/DEV_SPEC、ADR-0011~0014
- 原则：功能等价、原创实现；只做官方 API/导出包/人工兜底；不复制目标站点资源/数据/UI。

## 0. 结论与硬约束

1. 新增六包：`@mediadesk/connectors`、`metrics`、`radar`、`publisher`、`wechat`、`credits`；复用 core/materials/asr/render/pi-extension。
2. 依赖方向：`core ← connectors/metrics/radar/credits/wechat/publisher ← cli/pi-extension ← desktop(main)`；renderer 不 import 运行时。
3. **平台发布只允许**：官方 API（凭据+资质）、导出包+人工、或明确"不可用"；**禁止**网页自动化代发、绕过登录/DRM/验证码/反爬。
4. 数据同步只允许官方 API 或用户导入（CSV/JSON/手工）；禁止未授权抓取与爬虫。
5. 默认不存受版权保护成片/全文；雷达/拆解只存元数据、链接、结论与授权资产；不内置目标站点 3052 条数据。
6. 凭据只存 `safeStorage` 密文引用；JSON/日志/IPC/诊断不含明文；公众号 AppSecret 同。
7. 积分只做本地用量账本：试用、预扣、失败退回、7 天缓存免扣；不实现支付/订阅/License 校验。
8. 任务队列 at-least-once + 幂等键；不确定状态不自动重试，避免重复发布。
9. **无新增 npm 依赖**：复用 v2.1 的 Electron/safeStorage、Zod、Vitest 等；平台 API 能力/配额/费用以本文矩阵与官方文档为准。

## 1. 架构与包边界

```text
packages/
  core/          契约、状态机、路径/锁、任务队列状态、错误/日志
  connectors/    平台账号、凭据引用、能力注册、连接/校验/限流
  metrics/       指标快照、趋势、官方同步、CSV/手工导入
  radar/         多源雷达、赞粉比、筛选/CSV、选题库
  publisher/     6 平台内容适配、双封面、标题校验、队列/调度/幂等
  wechat/        公众号画布、Markdown→HTML、图片转存、草稿/发布/回读
  credits/       本地积分账本、预扣/退回、7 天缓存
  materials/     v2.1 素材/源适配器（复用）
  asr/           v2.1 字幕（复用）
  render/        v2.1 FFmpeg（复用，封面/成片）
  pi-extension/  AI 工具（拆解/改写/标题/评分）
  cli/           mdesk 命令
  desktop/       数据中心/雷达/拆解/改写/公众号/发布/积分/文档 UI
```

| 包 | 职责 | 允许依赖 | 禁止 |
| :--- | :--- | :--- | :--- |
| `connectors` | 账号模型、凭据引用、能力矩阵、官方 API 客户端骨架、限流 | core | UI、发布编排、明文密钥 |
| `metrics` | 指标快照/趋势/导入/同步 | core、connectors | 抓取、发布 |
| `radar` | 源适配、赞粉比、筛选、CSV、选题 | core、materials | 未授权抓取、发布 |
| `publisher` | 内容适配、封面/标题校验、队列/调度/幂等、官方/导出适配器 | core、connectors、render | 网页自动化、绕过风控 |
| `wechat` | 公众号 HTML、图片转存、草稿/发布/回读 | core、connectors | 明文密钥、未认证发布 |
| `credits` | 账本、预扣/退回、缓存 | core | 支付/订阅/联网计费 |
| `pi-extension` | 拆解/改写/标题/评分工具 | core + 上述包 | 直接写文件/命令 |

## 2. 平台适配器接口

```ts
type Platform =
  | 'wechat_mp' | 'douyin' | 'xiaohongshu' | 'wechat_channels'
  | 'bilibili' | 'youtube' | 'x';

interface PlatformAdapter {
  platform: Platform;
  capabilities: {
    data: 'official_api'|'user_import'|'none';
    publish: 'official_api'|'export_package'|'none';
    schedule: boolean;
    cover16x9: boolean;
    cover3x4: boolean;
    originalFlag: boolean;
    collection: boolean;
    titleMax: number;       // 可配置；上线前按官方规则复核
    requiresCertification: boolean;
  };
  connect(input: ConnectInput): Promise<AccountConnection>;
  validate(ref: CredentialRef): Promise<ValidationResult>;
  publish(task: PublishTask): Promise<PublishResult>;
  poll(task: PublishTask): Promise<PublishStatus>;
  fetchMetrics?(account: PlatformAccount, range: DateRange): Promise<MetricSnapshot[]>;
  exportPackage?(task: PublishTask): Promise<ExportPackage>;
}
```

**注册表**：`config/platform_capabilities.json` 是唯一能力矩阵；未登记平台默认 `none`；运行时不得动态绕过。

**能力结论（写入实现与 UI）：**

| 平台 | 数据 | 发布 | 条件 |
| :--- | :--- | :--- | :--- |
| 微信公众号 | official_api（认证号） | official_api（仅认证） | AppID/Secret、IP 白名单、认证主体 |
| YouTube | official_api | official_api | OAuth、配额 |
| X | official_api（付费） | official_api（付费） | Developer、credits |
| 抖音 | official_api（按 scope） | official_api（获批） | 企业、应用审核、`video.create`、用户授权 |
| B 站 | official_api（按审批） | official_api（按审批） | 企业资质、应用审核；个人暂不可入驻 |
| 小红书 | user_import/none | export_package | 无公开个人发布 API |
| 视频号 | user_import/none | export_package | 无公开视频发布 API |

**禁止**：Playwright/Puppeteer/Selenium 自动化登录/发帖；伪造 UA/指纹；验证码识别；反爬绕过；未授权抓取；**浏览器插件式页面/接口同步**；**去水印/无水印下载**。数据同步只用官方 API/用户导入。

## 3. 数据中心与指标

- 账号：`platform_account` 存平台、显示名、连接类型、凭据引用、能力、状态、最后同步；**不存明文密钥**。
- 同步：`metrics` 调官方 API（如有）；无 API 平台导入 CSV/JSON/手工；每条快照带 `source`（`official_api|user_import|manual`）与 `quality`（`complete|partial`）。
- 趋势：按日聚合；7/14 天窗口；缺失为 `null`，UI 显示 `N/A`，不插值伪造。
- 作品表现：官方 API 或导入；字段缺失显式。
- 冲突：同账号同日多源 → 优先级 `official_api > user_import > manual`，保留 raw_hash 与来源。
- 删除账号保留快照（匿名/标记），可清理。

## 4. 超爆选题雷达

- 源：YouTube Search API、GitHub Search API、AI 资讯 RSS、用户导入/商业 API（小红书/抖音等）。
- 指标：粉丝、赞、藏、播；`like_fan_ratio = likes / followers`；粉丝缺失 → `null`；`low_fan` 阈值可配（默认 5000）。
- 查询：关键词、源、形式、日期、低粉、排序（综合/粉丝/赞/藏/赞粉比）、分页；今日新增按 `imported_at`。
- CSV：UTF-8 BOM、列头固定、空值 `N/A`；导出不含未授权正文/成片。
- 选题：加入本地选题库（关联账号/备注）；不自动发布。
- **不内置 3052 条数据**；初始空库/用户导入；源不可用显示原因与许可。
- 合规：只公开/授权源；禁止爬虫/登录绕过；默认元数据+链接+结论；不存完整成片；源可关闭/审计（复用 ADR-0009）。

## 5. 视频拆解与文案改写

- 输入：用户自有/授权文件；或官方 API 可取元数据/字幕的链接；**不抓取**受保护页面。
- 拆解：ASR（v2.1）→ 逐字稿；LLM 钩子/结构/复用建议；评论仅官方 API/用户导出；3 版新稿；可解释评分；报告缓存。
- 改写：六点结构（钩子/痛点/方案/证据/转折/行动）；评论融合；口语/干货/故事 3 版；去 AI 味（复用 #18）；过审检测（本地违规词/极限词/导流/限流风险/重复 + 可选模型，不承诺通过）；爆款评分 rubric；标题/话题；人工定稿。
- 缓存：`cache_key = sha256(task_type + content_hash + params_version)`；7 天；命中免扣；报告永久可读但重新生成才计费。
- 禁止：编造评论/数据；未授权下载；把模型输出直接发布。

## 6. 公众号画布与微信 API

### 6.1 本地画布

- 导入 `.md`/`.txt` + 内联图片；解析为 AST；保留图片顺序。
- AI 人味改写（可选）；原创排版主题 ≥5 套（自研 CSS 模板，不复制目标站点）；6 组标题候选；2.35:1 封面生成/裁剪。
- Markdown → 微信兼容 HTML：内联样式、无 `<script>`、外链图片需先转存；正文 <20,000 字符且 <1MB。

### 6.2 微信官方接口（ADR-0013）

- 凭据：AppID（非密）+ AppSecret（safeStorage 密文）+ 管理员/IP 白名单；服务端调用（桌面 main），不从前端直连。
- 图片：`POST /cgi-bin/media/uploadimg?access_token=...`，jpg/png ≤1MB；返回微信 URL，用于正文 `<img>`。
- 封面：永久素材 `thumb_media_id`；`cover_info.crop_percent_list` 支持 `2.35_1`/`1_1`。
- 草稿：`POST /cgi-bin/draft/add?access_token=...`；title ≤32、author ≤16、digest ≤120、content <20k/<1M。
- 发布：`POST /cgi-bin/freepublish/submit`，body `{media_id}`；**仅认证主体**；2025-07 起个人/未认证企业被回收权限。
- 回读：`freepublish/get` / callback `PUBLISHJOBFINISH`；提交成功≠发布成功；状态 0/1/2/3/4/5/6 映射。
- IP 白名单：固定出口 IP；不在白名单 `40164`。桌面动态 IP 场景：用户配置当前出口 IP 或使用自己的静态出口；**不内置代理服务**；否则仅草稿/手工。
- 失败：40164/40125/40013/45009/53503/53504/53505 给出可操作错误；不重试认证错误；发布失败保留 HTML/素材映射。

### 6.3 未认证/无固定 IP

- 允许本地排版、导出 HTML/图片 zip、复制到公众号后台；不调用发布接口。
- UI 必须明确"仅草稿/手工"。

## 7. 6 平台矩阵发布

- 一次上传视频 + 16:9/3:4 封面；平台标题上限可配置（初始默认 30/20/16/80/100/280，**上线前按官方规则复核**）；竖屏预览；原创声明；合集/分区。
- 适配器：
  - `official_api`：YouTube、X、微信（认证）、抖音/B站（获批）。
  - `export_package`：小红书、视频号、未获批/未连接平台。
  - `none`：不可用，不显示假按钮。
- 导出包结构：

```text
export-{task_id}/
  manifest.json          # 平台、标题、正文、标签、原创、合集/分区、定时、校验和
  video.mp4
  cover-16x9.png
  cover-3x4.png
  title.txt / description.txt / tags.json
  platforms/{platform}.json
  README.md              # 人工发布步骤、限制、失败排查
  checksums.sha256
```

- 队列：持久化 `publish_task`；并行 ≤3；每平台限速；定时按本地时区；取消/重试；状态 `queued/running/succeeded/failed/cancelled/uncertain`。
- 幂等：`idempotency_key = sha256(platform + account_id + content_hash + schedule_at + title)`；重试复用；`uncertain` 不自动重试，需人工核对。
- 重试：仅网络/5xx/429；1m/5m/15m 退避；认证/400 不重试；最多 3 次。
- 状态回读：平台 API/回调；WeChat `freepublish`；YouTube/X 返回 ID；导出包人工标记。

## 8. 凭据与密钥

- `safeStorage` 异步 API（`isAsyncEncryptionAvailable`/`encryptStringAsync`/`decryptStringAsync`），复用 v2.1 #30。
- `platform_account.credential_ref` 只存引用；密文 `~/.mediadesk/secrets.json`；解密仅 main；renderer 不可见。
- 公众号 AppSecret、OAuth token、X/YouTube key 全部密文；环境变量优先（CI/高级用户）。
- 连接测试只验证非敏感端点/授权；不打印 token。
- 凭据失效：标记 `expired`，不自动刷新未知 OAuth；提示重新授权。

## 9. 数据契约（Zod，core/src/schema/v22）

### 9.1 `platform_account`

| 字段 | 必填 | 约束 |
| :--- | :--- | :--- |
| `schema_version` | 是 | 2 |
| `platform_account_id` | 是 | `pa_[a-f0-9]{8}` |
| `platform` | 是 | 7 平台枚举 |
| `display_name` | 是 | ≤60 |
| `auth_kind` | 是 | `oauth2`/`appid_secret`/`api_key`/`manual_import` |
| `credential_ref` | 否 | `cred_[a-f0-9]{8}`；manual 可空 |
| `external_id` | 否 | 平台 ID |
| `capabilities` | 是 | 由注册表派生，不可自填 |
| `status` | 是 | `connected`/`expired`/`unverified`/`manual`/`disabled` |
| `last_sync_at` | 否 | ISO |

### 9.2 `metric_snapshot`

`platform`、`platform_account_id`、`date`（YYYY-MM-DD）、`followers`、`reads`、`plays`、`daily_new`、`works`、`source`、`quality`、`raw_hash`、`captured_at`。同日同源唯一；多源保留。

### 9.3 `radar_item`

`radar_item_id`、`source`、`source_kind`、`url`、`author`、`title`、`excerpt`、`followers`、`likes`、`saves`、`plays`、`like_fan_ratio`（nullable）、`published_at`、`tags`、`license`、`status`、`imported_at`、`evidence_path?`。不存未授权正文/成片。

### 9.4 `deconstruct_report`

`report_id`、`content_hash`、`source_ref`、`transcript`、`hook_analysis`、`structure`、`comment_pain_points[]`、`reuse_suggestions`、`variants[]`、`score`、`created_at`、`cache_expires_at`。

### 9.5 `rewrite_report`

`report_id`、`content_hash`、`six_points`、`comment_fusion`、`variants[]`、`compliance`、`viral_score`、`titles[]`、`topics[]`、`selected_variant`、`created_at`。

### 9.6 `wechat_article`

`article_id`、`title`（≤32）、`author`（≤16）、`digest`（≤120）、`html`（<20k/<1MB）、`cover_media_id`、`image_media_ids[]`、`draft_media_id`、`publish_id`、`status`、`readback_url`、`last_error`。

### 9.7 `publish_task`

`task_id`、`content_hash`、`platform`、`platform_account_id`、`title`、`body`、`tags[]`、`cover_16x9`、`cover_3x4`、`original`、`collection`、`schedule_at`、`timezone`、`adapter`（`official_api|export_package|manual`）、`status`、`attempts`、`max_attempts`、`idempotency_key`、`external_id`、`error`、`created_at`、`started_at`、`finished_at`。

### 9.8 `credit_transaction`

`transaction_id`、`platform_account_id?`、`task_id?`、`type`（`grant|reserve|refund|consume`）、`units`、`balance_after`、`cache_key?`、`note`、`created_at`。禁止负数余额；失败退回可重放幂等。

### 9.9 `cache_entry`

`cache_key`、`task_type`、`content_hash`、`result_ref`、`created_at`、`expires_at`（7 天）、`credits_charged=0`。

## 10. 桌面工作流（功能导航）

- 数据中心：7 平台账号卡片、汇总、趋势、作品、同步/导入、管理。
- 雷达：源筛选、赞粉比、搜索/排序/分页、今日新增、加入选题、CSV。
- 拆解：链接/文件、进度、逐字稿/结构/评论/建议/3 版/评分/缓存。
- 改写：六点、评论融合、3 版、过检、评分、标题/话题、定稿。
- 公众号：导入、改写、排版、6 标题、2.35:1 封面、预览、草稿/发布/回读。
- 发布中心：6 平台、双封面、标题校验、竖屏预览、原创/合集、定时队列、状态/重试、导出包。
- 积分：余额、明细、预扣确认、失败退回、缓存命中。
- 文档：凭据矩阵、40164/配额/计费、导出/手工步骤。
- 不复制目标站点 UI 像素；沿用 ADR-0006 布局；新增页面必须空/错/权限/不可用态。

## 11. 测试与验收

- 全部离线：mock 平台 API（WeChat/YouTube/X/Douyin/Bilibili）、CSV/JSON fixture、mock LLM/ASR。
- 队列：幂等键、重试、429/5xx、认证失败、取消、`uncertain` 不重试；并发/限速。
- 微信：draft_add/uploadimg/freepublish/get 请求体与限制；40164/40125/45009/53503 映射；图片 >1MB 拒绝；未认证阻止发布。
- 导出包：结构、checksums、无密钥、人工步骤；平台标题超限拒绝。
- 雷达：赞粉比计算/缺失、CSV、今日新增、筛选排序；无 3052 数据。
- 积分：grant/reserve/refund/consume、余额不为负、7 天缓存免扣、重复事务幂等。
- 真实平台：用户凭据手动验收；不写 CI/仓库；截图/脱敏响应入 evidence。
- 安全：密钥、路径、跨账号、未授权源、网页自动化代码扫描（禁止 Playwright 发帖）。

## 12. 安全/隐私/合规

- 只官方 API/导出/人工；禁止登录/DRM/验证码/反爬绕过；禁止网页自动化代发。
- 数据只官方 API/用户导入；默认元数据+链接+结论；不存未授权成片/全文。
- 密钥 safeStorage 密文；日志/诊断/IPC 脱敏；公众号 AppSecret 不入前端。
- 平台 ToS/计费/资质由用户承担；商用前法务确认。
- 不复制目标站点品牌/文案/图片/UI/3052 数据；本产品数据从零/授权导入。

## 13. DoD（v2.2）

| # | DoD | 验证 |
| :--- | :--- | :--- |
| W1 | 7 平台账号模型/能力矩阵/凭据引用；未登记平台不可用 | 单测 |
| W2 | 数据中心汇总/7-14 天趋势/作品/同步/导入；缺失 N/A | fixture/UI |
| W3 | 雷达多源/赞粉比/筛选/搜索/排序/分页/今日新增/选题/CSV | fixture |
| W4 | 拆解链接/文件→逐字稿+结构+评论+建议+3 版+评分+缓存 | mock ASR/LLM |
| W5 | 改写六点/评论融合/3 版/过检/评分/标题/定稿 | fixture |
| W6 | 公众号导入/改写/≥5 排版/6 标题/2.35:1 封面/图片转存 | fixture |
| W7 | 公众号草稿/发布/回读；未认证/40164/超限明确失败 | mock/实机 |
| W8 | 6 平台发布适配/双封面/标题校验/竖屏预览/原创/合集 | fixture |
| W9 | 队列定时/并行/重试/幂等/取消/状态；无重复发布 | 单测/集成 |
| W10 | 小红书/视频号/未获批平台导出包完整、无密钥、可人工发布 | 文件断言 |
| W11 | 积分试用/预扣/失败退回/7 天缓存/明细；无支付 | 单测 |
| W12 | 文档/凭据/资质/排错；不复制对方文档 | 评审 |
| W13 | 安全合规红线逐条测试/评审；无网页自动化 | Review |

## 14. 追溯

- 功能矩阵 → 契约 → 包 → Issue → DoD 见 `docs/TASKS_v2.2.md`。
- 决策见 ADR-0011（发布连接器/导出）、ADR-0012（雷达合规）、ADR-0013（微信）、ADR-0014（积分账本）。