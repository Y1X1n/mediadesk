# v2.2 任务树与 Issue 清单（工作台功能对齐）

- 状态：🟡 11/16 完成（#38/#40/#41/#42/#43/#44/#45 已合并；#46/#49/#37 评审中；#47/#48/#50/#51/#52/#39 未完成）
- 实时状态总览见 [`docs/STATUS.md`](STATUS.md)
- 基线：`main` @ `90b16d0`
- 依据：`docs/PRD_v2.2.md`、`docs/DEV_SPEC_v2.2.md`、ADR-0011~0014
- 建单日期：2026-12-05
- 说明：只登记任务/验收映射；未写实现代码、未创建 PR；不复制目标站点资源/数据。

## 1. 任务树

```text
v2.2（Epic #53）
├─ 数据中心
│  ├─ #37 DC1 平台账号与凭据连接框架
│  └─ #39 DC2 指标快照/7-14 天趋势/同步/导入   ← #37,#21
├─ 雷达
│  ├─ #40 RAD1 多源/赞粉比/筛选/去重            ← #19,#20
│  └─ #41 RAD2 选题/CSV/今日新增                ← #40,#21
├─ 拆解/改写
│  ├─ #42 DEC1 链接/文件→逐字稿+结构+评论+报告  ← #17,#22,#23,#24
│  ├─ #43 DEC2 3 版/评分/缓存/桌面               ← #42,#18,#38
│  ├─ #44 RWD1 六点/评论融合/过检/评分/标题       ← #17,#18,#42
│  └─ #45 RWD2 改写工作台/定稿                   ← #44,#21
├─ 公众号
│  ├─ #46 WX1 画布/排版/6 标题/2.35:1 封面       ← #17,#18,#26
│  ├─ #47 WX2 官方连接器/图片/草稿/发布/回读     ← #37,#30
│  └─ #48 WX3 发布 UI/错误/重试                  ← #46,#47,#21
├─ 矩阵发布
│  ├─ #49 PUB1 适配器/队列/定时/幂等/重试        ← #37,#30,#26
│  ├─ #50 PUB2 YouTube/X/抖音/B站                ← #49,#37
│  └─ #51 PUB3 导出包/小红书/视频号/未获批        ← #49,#26
├─ 积分
│  └─ #38 CRD1 试用/预扣/退回/7 天缓存            ← 无
└─ 文档
   └─ #52 DOC1 接入指南/凭据资质/排错             ← #37,#47,#49
```

## 2. Issue 一览

| 编号 | 标题 | 分组 | Labels | Milestone | 分支 / worktree | 前置 | DoD |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| [#53](https://github.com/Y1X1n/mediadesk/issues/53) | [Epic] v2.2 工作台功能对齐 | Epic | `type/epic` `v2.2` `priority/p0` | v2.2 Parity | — | — | W1–W13 |
| [#37](https://github.com/Y1X1n/mediadesk/issues/37) | V22-DC1 平台账号与凭据连接框架 | datacenter | `type/feature` `v2.2` `area/datacenter` `priority/p0` | v2.2 Parity | `feat/37-connectors` / `.worktrees/37-connectors` | #30,#21 | W1 |
| [#38](https://github.com/Y1X1n/mediadesk/issues/38) | V22-CRD1 积分/用量账本 | credits | `type/feature` `v2.2` `area/credits` `priority/p1` | v2.2 Parity | `feat/38-credits` / `.worktrees/38-credits` | — | W11 |
| [#39](https://github.com/Y1X1n/mediadesk/issues/39) | V22-DC2 数据中心：指标/趋势/同步/导入 | datacenter | `type/feature` `v2.2` `area/datacenter` `priority/p0` | v2.2 Parity | `feat/39-metrics` / `.worktrees/39-metrics` | #37,#21 | W2 |
| [#40](https://github.com/Y1X1n/mediadesk/issues/40) | V22-RAD1 雷达数据层 | radar | `type/feature` `v2.2` `area/radar` `priority/p1` | v2.2 Parity | `feat/40-radar-core` / `.worktrees/40-radar-core` | #19,#20 | W3 |
| [#41](https://github.com/Y1X1n/mediadesk/issues/41) | V22-RAD2 雷达工作台 | radar | `type/feature` `v2.2` `area/radar` `priority/p1` | v2.2 Parity | `feat/41-radar-ui` / `.worktrees/41-radar-ui` | #40,#21 | W3 |
| [#42](https://github.com/Y1X1n/mediadesk/issues/42) | V22-DEC1 视频拆解基础 | deconstruct | `type/feature` `v2.2` `area/deconstruct` `priority/p1` | v2.2 Parity | `feat/42-deconstruct-core` / `.worktrees/42-deconstruct-core` | #17,#22,#23,#24 | W4 |
| [#43](https://github.com/Y1X1n/mediadesk/issues/43) | V22-DEC2 3 版/评分/缓存/桌面 | deconstruct | `type/feature` `v2.2` `area/deconstruct` `priority/p1` | v2.2 Parity | `feat/43-deconstruct-report` / `.worktrees/43-deconstruct-report` | #42,#18,#38 | W4 |
| [#44](https://github.com/Y1X1n/mediadesk/issues/44) | V22-RWD1 六点改写/过检/评分 | rewrite | `type/feature` `v2.2` `area/rewrite` `priority/p1` | v2.2 Parity | `feat/44-rewrite-core` / `.worktrees/44-rewrite-core` | #17,#18,#42 | W5 |
| [#45](https://github.com/Y1X1n/mediadesk/issues/45) | V22-RWD2 改写工作台/定稿 | rewrite | `type/feature` `v2.2` `area/rewrite` `priority/p1` | v2.2 Parity | `feat/45-rewrite-ui` / `.worktrees/45-rewrite-ui` | #44,#21 | W5 |
| [#46](https://github.com/Y1X1n/mediadesk/issues/46) | V22-WX1 公众号画布 | wechat | `type/feature` `v2.2` `area/wechat` `priority/p0` | v2.2 Parity | `feat/46-wechat-canvas` / `.worktrees/46-wechat-canvas` | #17,#18,#26 | W6 |
| [#47](https://github.com/Y1X1n/mediadesk/issues/47) | V22-WX2 公众号官方连接器 | wechat | `type/feature` `v2.2` `area/wechat` `priority/p0` | v2.2 Parity | `feat/47-wechat-api` / `.worktrees/47-wechat-api` | #37,#30 | W7 |
| [#48](https://github.com/Y1X1n/mediadesk/issues/48) | V22-WX3 公众号发布 UI | wechat | `type/feature` `v2.2` `area/wechat` `priority/p0` | v2.2 Parity | `feat/48-wechat-ui` / `.worktrees/48-wechat-ui` | #46,#47,#21 | W7 |
| [#49](https://github.com/Y1X1n/mediadesk/issues/49) | V22-PUB1 发布框架/队列/幂等 | publisher | `type/feature` `v2.2` `area/publisher` `priority/p0` | v2.2 Parity | `feat/49-publisher-core` / `.worktrees/49-publisher-core` | #37,#30,#26 | W8,W9 |
| [#50](https://github.com/Y1X1n/mediadesk/issues/50) | V22-PUB2 官方 API 适配器 | publisher | `type/feature` `v2.2` `area/publisher` `priority/p0` | v2.2 Parity | `feat/50-publisher-official` / `.worktrees/50-publisher-official` | #49,#37 | W8 |
| [#51](https://github.com/Y1X1n/mediadesk/issues/51) | V22-PUB3 导出包/手工兜底 | publisher | `type/feature` `v2.2` `area/publisher` `priority/p0` | v2.2 Parity | `feat/51-publisher-export` / `.worktrees/51-publisher-export` | #49,#26 | W10 |
| [#52](https://github.com/Y1X1n/mediadesk/issues/52) | V22-DOC1 接入指南/资质/排错 | docs | `type/feature` `v2.2` `area/docs` `priority/p2` | v2.2 Parity | `feat/52-docs-guide` / `.worktrees/52-docs-guide` | #37,#47,#49 | W12 |

## 3. 依赖图

```mermaid
flowchart LR
  DC1[#37 DC1] --> DC2[#39 DC2]
  DC1 --> WX2[#47 WX2]
  WX1[#46 WX1] --> WX3[#48 WX3]
  WX2 --> WX3
  CRD[#38 CRD1] --> DEC2[#43 DEC2]
  DEC1[#42 DEC1] --> DEC2
  DEC1 --> RWD1[#44 RWD1]
  RWD1 --> RWD2[#45 RWD2]
  RAD1[#40 RAD1] --> RAD2[#41 RAD2]
  DC1 --> PUB1[#49 PUB1]
  PUB1 --> PUB2[#50 PUB2]
  PUB1 --> PUB3[#51 PUB3]
  DC1 --> DOC[#52 DOC1]
  WX2 --> DOC
  PUB1 --> DOC
```

## 4. Gap 分析与复用（避免重复建单）

| v2.2 Issue | 复用 v2.1 | 新增缺口 |
| :--- | :--- | :--- |
| #37 DC1 | #30 safeStorage、#21 桌面 | 7 平台账号/能力矩阵/凭据引用 |
| #39 DC2 | #21 桌面 | 指标快照/趋势/导入/同步 |
| #40/#41 雷达 | #19/#20 素材框架/白名单/库 | 赞粉比/雷达查询/选题/CSV/今日新增 |
| #42/#43 拆解 | #17 AI、#22–#24 ASR、#18 三版 | 链接/文件入口、评论、报告、评分、缓存 |
| #44/#45 改写 | #18 三版/去 AI/查重 | 六点、评论融合、过检、评分、标题 |
| #46–#48 公众号 | #26 成片/图片、#17/#18 AI | 画布、排版、微信 API、草稿/发布/回读 |
| #49–#51 发布 | #26 成片、#30 safeStorage | 适配器、队列、定时、幂等、导出包 |
| #38 积分 | #17 预算守卫 | 账本/试用/预扣/退回/7 天缓存 |
| #52 文档 | 无 | 凭据/资质/排错/导出指南 |

**前置门禁**：v2.2 依赖的 v2.1 Issue（#17/#18/#19/#20/#21/#22/#23/#24/#26/#30）未合并前，相关 v2.2 Issue 阻塞；不得在 v2.2 重复实现。

## 5. DoD 映射（W1–W13）

| DoD | 验收点 | Issue |
| :--- | :--- | :--- |
| W1 | 7 平台账号/能力矩阵/凭据引用 | #37 |
| W2 | 数据中心汇总/趋势/作品/同步/导入 | #39 |
| W3 | 雷达多源/赞粉比/筛选/搜索/排序/分页/今日新增/选题/CSV | #40,#41 |
| W4 | 拆解逐字稿/结构/评论/建议/3 版/评分/缓存 | #42,#43 |
| W5 | 六点/评论融合/3 版/过检/评分/标题/定稿 | #44,#45 |
| W6 | 公众号导入/改写/≥5 排版/6 标题/2.35:1 封面/图片转存 | #46 |
| W7 | 公众号草稿/发布/回读；未认证/40164 明确失败 | #47,#48 |
| W8 | 6 平台适配/双封面/标题/竖屏预览/原创/合集 | #49,#50,#51 |
| W9 | 队列定时/并行/重试/幂等/取消/状态 | #49 |
| W10 | 小红书/视频号/未获批导出包完整 | #51 |
| W11 | 积分试用/预扣/退回/7 天缓存/明细 | #38 |
| W12 | 文档/凭据/资质/排错 | #52 |
| W13 | 安全合规红线逐条测试/评审 | 全部 |

## 6. 合并顺序

1. 基础：**#37**（账号/凭据）与 **#38**（积分）可并行。
2. 数据：**#39**（依赖 #37）；**#40 → #41**（雷达）。
3. 内容：**#42 → #43**；**#44 → #45**；可并行。
4. 公众号：**#46** 与 **#47** 可并行 → **#48**。
5. 发布：**#49 → #50**；**#51**（依赖 #49）。
6. 文档：**#52** 最后（依赖 #37/#47/#49）。
- 每 Issue 一 worktree/PR；`Closes #N`；独立审查；不自行合并；Team Leader 合并。

## 7. 核对命令

```bash
gh issue list -R Y1X1n/mediadesk --milestone "v2.2 Parity" --state all --limit 50
for n in 37 38 39 40 41 42 43 44 45 46 47 48 49 50 51 52 53; do gh issue view "$n" -R Y1X1n/mediadesk; done
gh api repos/Y1X1n/mediadesk/milestones --jq '.[] | [.number,.title,.state] | @tsv'
gh label list -R Y1X1n/mediadesk --limit 100
gh pr list -R Y1X1n/mediadesk --state all --limit 30
```

## 8. 当前状态

- Milestone：`v2.2 Parity`（#5，open）。
- Issues：#37–#52 功能 Issue 均 open 且挂 v2.2 Parity；#53 Epic open。
- Labels：新增 `v2.2`、`area/datacenter|radar|deconstruct|rewrite|wechat|publisher|credits|docs`、`priority/p2`；沿用 type/feature、type/epic、priority/p0/p1。
- PR：未创建。
- 代码：未写实现；未改 v2.1 已验收行为；README 已补 v2.2 文档入口。

## 9. 需用户提供/确认

- 微信：AppID/AppSecret、管理员扫码、固定公网出口 IP、认证主体；`freepublish` 仅认证。
- YouTube：GCP 项目/OAuth/频道/配额；X：Developer/付费 credits；抖音：企业资质/应用审核/`video.create`；B站：企业资质/公函/应用审核。
- 小红书/视频号：官方合作资质（通常不可得）或接受导出/手工。
- GitHub PAT（可选）；AI RSS URL；自有/授权视频与素材。
- 商用发布前法务确认；支付/订阅后置。