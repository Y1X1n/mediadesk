# MediaDesk 交付状态总览

- 更新日期：2026-12-07
- 基线：`main` @ `139287e`（v2.3 规范基线；工作区文档提交见文末）
- 说明：本文件是**唯一实时状态源**；`TASKS*.md` 保留任务拆解与验收映射，状态以本文与 GitHub 为准。

## 1. 里程碑进度

| 里程碑 | 范围 | 状态 |
| :--- | :--- | :--- |
| Sprint 1 | monorepo/契约/CLI/只读看板 | ✅ 完成并验收（D1–D14 PASS） |
| Sprint 2 | AI 引擎/素材/写稿/桌面 Step1–3 | ✅ 完成 |
| Sprint 3 | ASR/字幕/渲染/成片/桌面 Step4–5 | 🟡 主体完成（#23 改派 #74 DeepSeek ASR、#27 剪映、#28 桌面 Step4–5 未完成） |
| Sprint 4 | 完整 6 步/打包/恢复 | 🟡 #30 打包待评审；#29/#31 未开始 |
| v2.2 Parity | 明日之星工作台对齐 | 🟡 11/16 完成（#46/#49 待评审；#37 待评审） |
| v2.3 DeepSeek Tools | ASR/TTS/OCR/Search/Fetch、providers v3、封面降级 | 🆕 已建单（#73–#77，Epic #78），未开始 |
| v3.0 | 编导工作流 F01–F07、外壳重构、视频禁用 | 🆕 已建单（#81–#89，Epic #90），未开始 |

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

真实调用已验证：文本 LLM、ASR、TTS、OCR、Search、Fetch 六个 DeepSeek 接口全部连通。
证据：`docs/evidence/v3.0/acceptance/real-e2e.md`

## 3. 进行中（评审/修复）

| PR | Issue | 内容 | 状态 |
| :--- | :--- | :--- | :--- |
| #68 | #46 | 公众号本地画布 | CI 绿，评审中 |
| #69 | #49 | 发布框架/队列/幂等/导出包 | CI 绿，评审中 |
| #70 | #37 | 7 平台账号与凭据连接框架 | CI 绿，评审中 |
| #71 | #30 | NSIS 打包/safeStorage/首启向导 | CI 绿，评审中 |

## 4. 未开始 / 阻塞

| Issue | 内容 | 阻塞原因 |
| :--- | :--- | :--- |
| #23 | 本地 faster-whisper sidecar | **已取消**，改派 DeepSeek ASR（#74）；本单保留追溯 |
| #27 | 剪映草稿导出 | 开发中（已重派） |
| #28 | 桌面 Step 4–5 集成 | 依赖 #74/#27（ASR 改派后） |
| #29 | 完整 6 步工作流与失败恢复 | 依赖 #28 |
| #31 | 崩溃恢复/诊断包/License 预留 | 依赖 #30 |
| #39 | 数据中心（指标/趋势/同步） | 依赖 #37 + 平台授权 |
| #47 | 公众号官方连接器 | 需用户提供 AppID/Secret + IP 白名单 |
| #48 | 公众号发布 UI | 依赖 #46/#47 |
| #50 | 官方 API 适配器（YouTube/X/抖音/B站） | 需开发者账号/企业资质 |
| #51 | 导出包兜底（小红书/视频号） | 可离线开发，待排期 |
| #52 | 接入指南/凭据资质矩阵 | 依赖 #37/#47/#49 |

## 5. 需要用户提供（外部依赖）

| 平台 | 需要 | 用途 |
| :--- | :--- | :--- |
| 微信公众号 | AppID/Secret、认证主体、固定出口 IP | 草稿箱直推与发布回读 |
| YouTube | GCP 项目 OAuth + 配额 | 视频发布与指标读取 |
| X / Twitter | Developer 账号（付费档） | 视频分发 |
| 抖音 / B站 | 开放平台企业资质 + 应用审核 | 原生发布 |
| 小红书 / 视频号 | 无公开个人发布 API | 仅导出包 + 人工发布 |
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
- `config/providers.example.json` 已升 schema v3；在 #73 合并前当前 Schema 会判非法，`doctor` 暂不可用 v3 示例。

## 8. v3.0 变更

- 新增 `docs/PRD_v3.0.md`、`docs/DEV_SPEC_v3.0.md`、`docs/TASKS_v3.0.md`、ADR-0016/0017。
- **不生成视频、不拆分视频**：render 与剪映导出代码保留、默认禁用；桌面不展示入口。
  - 开关：`config/capabilities.json` 的 `features.video_render` / `features.jianying_export`（默认 `false`；示例见 `config/capabilities.example.json`，schema 见 `packages/core/src/schema/capabilities.ts`），或环境变量 `MEDIADESK_VIDEO_ENABLED=1`。
  - 关闭时 CLI `mdesk sheet render` 与剪映导出返回 `MD_CAPABILITY_DISABLED`（退出 2），不调用 ffmpeg、不写草稿；桌面 Step 4–5 仅保留字幕与提词稿并显示"视频生成已禁用"。
  - 恢复需 ADR-0017 复审 + 真实验收，不得仅改开关上线。
- UI 外壳重做：左侧四组导航 + 页头 + 内容区；自有品牌；现有功能页迁入。
- 新增编导工作流：参考入库 → 角度 → 讨论 → 裁决 → 幂等立项 → 真实写稿 → 可追溯交付。
- Epic #90；功能 Issue #81–#87；横切 #88（视频禁用）、#89（外壳）；milestone `v3.0`。
