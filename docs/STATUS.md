# MediaDesk 交付状态总览

- 更新日期：2026-12-07
- 基线：`main` @ `eea1650`（F06 明确区分离线演示与真实模型 #118）
- 说明：本文件是**唯一实时状态源**；`TASKS*.md` 保留任务拆解与验收映射，状态以本文与 GitHub 为准。

## 1. 里程碑进度

| 里程碑 | 范围 | 状态 |
| :--- | :--- | :--- |
| Sprint 1 | monorepo/契约/CLI/只读看板 | ✅ 完成并验收（D1–D14 PASS） |
| Sprint 2 | AI 引擎/素材/写稿/桌面 Step1–3 | ✅ 完成 |
| Sprint 3 | ASR/字幕/渲染/成片/桌面 Step4–5 | 🟡 #74 DeepSeek ASR、#27 剪映已合并；#28 桌面 Step4–5 未完成 |
| Sprint 4 | 完整 6 步/打包/恢复 | 🟡 #30 打包已合并；#29/#31 未开始 |
| v2.2 Parity | 明日之星工作台对齐 | 🟢 14/16 功能 Issue 已合并（#48/#51 开发中；Epic #53 待收口） |
| v2.3 DeepSeek Tools | ASR/TTS/OCR/Search/Fetch、providers v3、封面降级 | ✅ ASR/TTS/OCR/Search/Fetch 已合并并真实连通（#74/#75/#76）；providers v3 已落地（#73） |
| v3.0 | 编导工作流 F01–F07、外壳重构、视频禁用 | 🟡 F01–F06 已合并（#81–#86），F07 #87 开发中；外壳 #89、视频禁用 #88 已合并 |

## 2. 已合并（main）

| PR | Issue | 内容 |
| :--- | :--- | :--- |
| #9 | #1 | monorepo 与 mdesk CLI 骨架（含 pi 无模型冒烟） |
| #10 / #16 | #2 | 核心契约、状态机、路径守卫、锁、原子写 |
| #11 | #3 | `mdesk doctor` 离线诊断 |
| #12 | #4 | `mdesk account init` |
| #13 | #5 | `mdesk corpus add` |
| #14 | #6 | `mdesk sheet new` |
| #15 | #7 | 桌面只读 6 步看板 |
| #33 | #17 | AI 内容引擎基础（工具/路由/预算/隔离） |
| #34 | #19 | 素材采集合规框架（白名单/限速/审计） |
| #35 | #18 | 三方案写稿、去 AI 味、Mode-3 查重 |
| #36 | #20 | 素材源与素材库（去重/TTL/授权下载） |
| #54 | #22 | 云端 Whisper ASR（预算/隐私/超时） |
| #55 | #25 | Render 基础（ffmpeg 资源/manifest/ffprobe） |
| #56 | #38 | 积分/用量账本（预扣/退回/7 天缓存） |
| #57 | #21 | 桌面 Step 1–3（任务队列/日志/Agent 面板） |
| #58 | #40 | 选题雷达数据层 |
| #59 | #24 | 字幕断句与 SRT/ASS |
| #60 | #41 | 雷达工作台（筛选/选题/CSV） |
| #61 | #44 | 六点改写/过检/评分/标题 |
| #63 | #62 | 锁回收语义统一 |
| #64 | #42 | 视频拆解报告 |
| #65 | #26 | FFmpeg 成片管线 |
| #66 | #43 | 拆解 3 版/评分/桌面页 |
| #67 | #45 | 改写工作台与人工定稿 |

### 2026-12-07 增量（真实 API 验收）

| PR | Issue | 内容 | 状态 |
| :--- | :--- | :--- | :--- |
| #95 | — | 真实 LLM 引擎（OpenAI 兼容，DeepSeek 实测） | ✅ 已合并 |
| #100 | — | 禁止正文重复 hook（真实调用发现的缺陷） | ✅ 已合并 |
| #101 | #82/#83 | F02 保存角度 + F03 编导讨论 | ✅ 已合并 |
| #103 | #74 | DeepSeek 云端 ASR（切片/估算时间轴/预算/同意） | ✅ 已合并 |
| #96/#98 | #88/#81 | 视频能力禁用补齐、F01 参考入库 | ✅ 已合并 |
| #97/#99 | — | CI flake 修复（测试超时统一 30s） | ✅ 已合并 |

### 2026-12-07 第二批（v3.0 / v2.2 / v2.3，PR #107–#118）

| PR | Issue | 内容 |
| :--- | :--- | :--- |
| #107 | #81 | F01 参考入库拒绝未登记源（白名单整行失败） |
| #108 | #82 | F02 保存角度定位校验与 CLI/桌面入口 |
| #109 | #83 | F03 讨论核查角色对调/复审分歧/异议保留 |
| #110 | #84 | F04 人工裁决（立项/待补/淘汰，异议保留） |
| #111 | #86 | F06 真实写稿三态/事实复核/迟到保护/提词稿 |
| #112 | #75 | V23-3 DeepSeek TTS 与 OCR |
| #113 | #76 | V23-4 DeepSeek Search 与 Fetch |
| #114 | #39 | V22-DC2 数据中心（快照/7-14 天趋势/导入） |
| #115 | #47 | V22-WX2 公众号官方连接器（图片/草稿/发布/回读） |
| #116 | #50 | V22-PUB2 YouTube/X 官方适配器 + 抖音/B站骨架 |
| #117 | #85 | F05 立项幂等（进入制片单） |
| #118 | #86 | F06 明确区分离线演示与真实模型 |

> 此前 #92/#93 已合并为 #88（视频禁用）/ #89（工作台外壳）。

## 3. 当前进行中

| Issue | 内容 | 分支 | 状态 |
| :--- | :--- | :--- | :--- |
| #87 | F07 可交付与可追溯 | `feat/v3-f07` | 开发中（本地 worktree `.worktrees/f07`） |
| #48 | 公众号发布 UI 与错误/重试 | `feat/48-wechat-ui`（任务名；本地实际为 `feat/wx3-ui`） | 开发中 |
| #51 | 导出包兜底（小红书/视频号/未获批） | `feat/51-publisher-export` | 开发中（本地/远端分支未检出，未验证） |
| #119 | 文档错误码与虚构描述修正 | `docs/fix-error-codes` | 开发中（PR #121 开放） |

## 4. 未完成 / 阻塞

| Issue | 内容 | 阻塞原因 |
| :--- | :--- | :--- |
| #28 | 桌面 Step 4–5 集成 | 依赖已合并的 #74/#27；视频禁用后范围需按 v3.0 复核 |
| #29 | 完整 6 步工作流与失败恢复 | 依赖 #28 |
| #31 | 崩溃恢复/诊断包/License 预留 | 依赖已合并的 #30；待排期 |
| #48 | 公众号发布 UI | 依赖 #46/#47（均已合并） |
| #51 | 导出包兜底 | 可离线开发，开发中 |
| #87 | F07 可交付与可追溯 | 开发中 |

## 5. 待用户提供（外部依赖）

| 项目 | 需要 | 说明 |
| :--- | :--- | :--- |
| 微信公众号 | AppID/AppSecret、管理员扫码、固定出口 IP | **无固定 IP 只能推草稿/手工**；认证主体才能 freepublish |
| YouTube | GCP 项目 OAuth + 配额 | 发布与指标读取 |
| X / Twitter | Developer 账号（付费档）凭据 | 按次计费；以官方为准 |
| 抖音 / B站 | 企业资质 + 应用审核 | 未获批只能导出包 + 人工 |
| DeepSeek | `DEEPSEEK_API_KEY` | **需重新生成**（曾在对话中明文出现）；只放环境变量/safeStorage |
| 小红书 / 视频号 | 官方合作资质（通常不可得） | 默认导出包 + 人工发布 |
| 素材 | 自有/授权素材或商业 API Key | 素材检索与下载 |

## 6. 质量基线

- 每个功能点：独立 Issue + worktree + PR + 独立评审 + 双平台 CI（ubuntu/windows）+ Team Leader 合并。
- 覆盖率门槛：lines ≥80%、branches ≥75%；`path-guard`/`state/transitions` 100%。
- 已闭环的典型阻塞：CLI envelope/脱敏、悬空 junction、跨账号串号、数字/事实守卫（中文数词归一）、字幕短 cue 合并、渲染假成功、扣费单位/nonce、定稿锁。

## 7. v2.3 变更

- 新增 `docs/DEV_SPEC_v2.3.md`、`docs/adr/ADR-0015-deepseek-tool-apis.md`、`docs/TASKS_v2.3.md`。
- `providers` 升 v3：新增 `deepseek_tools`（ASR/TTS/OCR/Search/Fetch）与工具预算分项；LLM `task_routing` 不变。
- 本地 faster-whisper 取消；DeepSeek ASR 无时间戳，采用 `timing_mode: "estimated"`（分片偏移 + 字符权重），精确时间轴仅剪映字幕。
- 无 DeepSeek 图像生成：默认本地 SVG 封面模板（2.35:1 / 3:4 / 16:9）。
- `config/providers.example.json` 已升 schema v3；当前 Schema 已接受 1/2/3。

## 8. v3.0 变更

- 新增 `docs/PRD_v3.0.md`、`docs/DEV_SPEC_v3.0.md`、`docs/TASKS_v3.0.md`、ADR-0016/0017。
- **不生成视频、不拆分视频**：render 与剪映导出代码保留、默认禁用；桌面不展示入口。
  - 开关：`config/capabilities.json` 的 `features.video_render` / `features.jianying_export`（默认 `false`；示例见 `config/capabilities.example.json`，schema 见 `packages/core/src/schema/capabilities.ts`），或环境变量 `MEDIADESK_VIDEO_ENABLED=1`。
  - 关闭时 CLI `mdesk sheet render` 与剪映导出返回 `MD_CAPABILITY_DISABLED`（退出 2），不调用 ffmpeg、不写草稿；桌面 Step 4–5 仅保留字幕与提词稿并显示"视频生成已禁用"。
  - 恢复需 ADR-0017 复审 + 真实验收，不得仅改开关上线。
- UI 外壳重做：左侧四组导航 + 页头 + 内容区；自有品牌；现有功能页迁入。
- 新增编导工作流：参考入库 → 角度 → 讨论 → 裁决 → 幂等立项 → 真实写稿 → 可追溯交付。
- Epic #90；功能 Issue #81–#87；横切 #88（视频禁用）、#89（外壳）；milestone `v3.0`。

## 9. 真实调用证据

- `docs/evidence/v3.0/acceptance/real-e2e.md`：文本 LLM 与 DeepSeek ASR/TTS/OCR/Search/Fetch 真实连通记录（脱敏）。