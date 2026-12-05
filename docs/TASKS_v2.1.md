# v2.1 任务树与 Issue 清单（Sprint 2–4）

- 状态：已建单（GitHub Issues + Milestones + Labels 已落地）
- 基线：`main` @ `ae5dfe3`（Sprint 1 验收归档；D1–D14 PASS）
- 依据：`docs/PRD_v2.1.md`、`docs/DEV_SPEC_v2.1.md`、ADR-0007~0010
- 建单日期：2026-12-05
- 说明：本文只登记任务与验收映射，不含实现代码；未创建 PR；未修改 Sprint 1 已验收行为。

## 1. 任务树

```text
v2.1（Epic #32）
├─ Sprint 2
│  ├─ #17 S2-1 AI 内容引擎基础
│  ├─ #18 S2-2 三方案写稿/去 AI 味/查重      ← #17
│  ├─ #19 S2-3 素材采集框架/白名单/审计
│  ├─ #20 S2-4 素材源与素材库                ← #19
│  └─ #21 S2-5 桌面 Step 1–3                 ← #17,#18,#19,#20
├─ Sprint 3
│  ├─ #22 S3-1 ASR 适配器/云端 Whisper
│  ├─ #23 S3-2 本地 faster-whisper sidecar   ← #22
│  ├─ #24 S3-3 字幕断句/SRT/ASS              ← #22,#23
│  ├─ #25 S3-4 Render 基础/manifest/ffprobe
│  ├─ #26 S3-5 FFmpeg 成片管线               ← #24,#25
│  ├─ #27 S3-6 剪映导出/版本锁定             ← #26
│  └─ #28 S3-7 桌面 Step 4–5                 ← #21,#22,#23,#24,#25,#26
└─ Sprint 4
   ├─ #29 S4-1 完整 6 步/失败恢复            ← #28,#27
   ├─ #30 S4-2 NSIS/safeStorage/首启         ← #25,#23
   └─ #31 S4-3 崩溃恢复/诊断/License 预留    ← #30
```

## 2. Issue 一览

| 编号 | 标题 | 分组 | Milestone | Labels | 分支 / worktree | 前置 | 主要 DoD |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| [#32](https://github.com/Y1X1n/mediadesk/issues/32) | [Epic] v2.1 商业化生产版（Sprint 2–4） | Epic | — | `type/epic` `priority/p0` | — | — | V1–V17 |
| [#17](https://github.com/Y1X1n/mediadesk/issues/17) | S2-1 AI 内容引擎基础：pi 会话/工具/provider/预算 | agents | Sprint 2 | `type/feature` `sprint/2` `area/agents` `priority/p0` | `feat/17-ai-engine` / `.worktrees/17-ai-engine` | — | V1 |
| [#18](https://github.com/Y1X1n/mediadesk/issues/18) | S2-2 三方案写稿、两阶段去 AI 味与 Mode-3 查重 | agents | Sprint 2 | `type/feature` `sprint/2` `area/agents` `priority/p0` | `feat/18-script` / `.worktrees/18-script` | #17 | V2,V3 |
| [#19](https://github.com/Y1X1n/mediadesk/issues/19) | S2-3 素材采集适配器框架、白名单与审计 | materials | Sprint 2 | `type/feature` `sprint/2` `area/materials` `priority/p0` | `feat/19-materials-core` / `.worktrees/19-materials-core` | — | V4 |
| [#20](https://github.com/Y1X1n/mediadesk/issues/20) | S2-4 素材源实现与素材库/去重/缓存 | materials | Sprint 2 | `type/feature` `sprint/2` `area/materials` `priority/p1` | `feat/20-materials-sources` / `.worktrees/20-materials-sources` | #19 | V4,V5 |
| [#21](https://github.com/Y1X1n/mediadesk/issues/21) | S2-5 桌面 Step 1–3：任务队列/日志/Agent 面板 | desktop | Sprint 2 | `type/feature` `sprint/2` `area/desktop` `priority/p0` | `feat/21-desktop-s2` / `.worktrees/21-desktop-s2` | #17,#18,#19,#20 | V12 |
| [#22](https://github.com/Y1X1n/mediadesk/issues/22) | S3-1 ASR 适配器与云端 Whisper | asr | Sprint 3 | `type/feature` `sprint/3` `area/asr` `priority/p0` | `feat/22-asr-cloud` / `.worktrees/22-asr-cloud` | — | V6 |
| [#23](https://github.com/Y1X1n/mediadesk/issues/23) | S3-2 本地 faster-whisper sidecar 兜底 | asr | Sprint 3 | `type/feature` `sprint/3` `area/asr` `priority/p1` | `feat/23-asr-local` / `.worktrees/23-asr-local` | #22 | V7 |
| [#24](https://github.com/Y1X1n/mediadesk/issues/24) | S3-3 字幕断句与 SRT/ASS 输出 | asr | Sprint 3 | `type/feature` `sprint/3` `area/asr` `priority/p0` | `feat/24-subtitle` / `.worktrees/24-subtitle` | #22,#23 | V8 |
| [#25](https://github.com/Y1X1n/mediadesk/issues/25) | S3-4 Render 基础：manifest/ffprobe/ffmpeg 资源 | render | Sprint 3 | `type/feature` `sprint/3` `area/render` `priority/p0` | `feat/25-render-core` / `.worktrees/25-render-core` | — | V9 |
| [#26](https://github.com/Y1X1n/mediadesk/issues/26) | S3-5 FFmpeg 成片管线（9:16/字幕/贴图/BGM/响度） | render | Sprint 3 | `type/feature` `sprint/3` `area/render` `priority/p0` | `feat/26-ffmpeg-pipeline` / `.worktrees/26-ffmpeg-pipeline` | #24,#25 | V9,V10 |
| [#27](https://github.com/Y1X1n/mediadesk/issues/27) | S3-6 剪映草稿导出（可选）与版本锁定 | render | Sprint 3 | `type/feature` `sprint/3` `area/render` `priority/p1` | `feat/27-jianying-export` / `.worktrees/27-jianying-export` | #26 | V11 |
| [#28](https://github.com/Y1X1n/mediadesk/issues/28) | S3-7 桌面 Step 4–5：字幕与成片任务 | desktop | Sprint 3 | `type/feature` `sprint/3` `area/desktop` `priority/p0` | `feat/28-desktop-s3` / `.worktrees/28-desktop-s3` | #21,#22,#23,#24,#25,#26 | V12 |
| [#29](https://github.com/Y1X1n/mediadesk/issues/29) | S4-1 完整 6 步工作流与失败恢复 | desktop | Sprint 4 | `type/feature` `sprint/4` `area/desktop` `priority/p0` | `feat/29-workflow-e2e` / `.worktrees/29-workflow-e2e` | #28（#27 可选） | V12,V13 |
| [#30](https://github.com/Y1X1n/mediadesk/issues/30) | S4-2 NSIS 打包、资源与 safeStorage、首启向导 | packaging | Sprint 4 | `type/feature` `sprint/4` `area/packaging` `priority/p0` | `feat/30-packaging` / `.worktrees/30-packaging` | #25,#23 | V14,V15 |
| [#31](https://github.com/Y1X1n/mediadesk/issues/31) | S4-3 崩溃恢复、诊断包与 License 预留 | packaging | Sprint 4 | `type/feature` `sprint/4` `area/packaging` `priority/p1` | `feat/31-recovery-license` / `.worktrees/31-recovery-license` | #30 | V13,V16 |

## 3. 依赖图

```mermaid
flowchart LR
  E[#32 Epic] --> A1[#17 S2-1]
  A1 --> A2[#18 S2-2]
  M1[#19 S2-3] --> M2[#20 S2-4]
  A1 --> D1[#21 S2-5]
  A2 --> D1
  M1 --> D1
  M2 --> D1
  S1[#22 S3-1] --> S2[#23 S3-2]
  S1 --> S3[#24 S3-3]
  S2 --> S3
  R1[#25 S3-4] --> R2[#26 S3-5]
  S3 --> R2
  R2 --> R3[#27 S3-6]
  D1 --> D2[#28 S3-7]
  S1 --> D2
  S2 --> D2
  S3 --> D2
  R1 --> D2
  R2 --> D2
  D2 --> W[#29 S4-1]
  R3 -. 可选 .-> W
  R1 --> P[#30 S4-2]
  S2 --> P
  P --> L[#31 S4-3]
```

## 4. 阶段与合并顺序

| 阶段 | Issue | 合并顺序 |
| :--- | :--- | :--- |
| Sprint 2 / agents | #17, #18 | #17 → #18 |
| Sprint 2 / materials | #19, #20 | #19 → #20 |
| Sprint 2 / desktop | #21 | #21 在 #17/#18/#19/#20 后 |
| Sprint 3 / asr | #22, #23, #24 | #22 → #23 → #24 |
| Sprint 3 / render | #25, #26, #27 | #25 → #26（依赖 #24）→ #27 |
| Sprint 3 / desktop | #28 | #28 在 #21 与 #22–#26 后 |
| Sprint 4 / desktop | #29 | #29 在 #28 后（#27 剪映可选，不阻塞） |
| Sprint 4 / packaging | #30, #31 | #30 → #31 |

- 每个功能 Issue 一 worktree 一 PR；`Closes #N`；独立审查 agent 复核；CI 绿；Team Leader 合并；实现者不得自审/自合。
- 可并行：S2 的 agents 与 materials 两条线；S3 的 asr 与 render 两条线；但 #21/#28/#29 需按依赖收口。

## 5. DoD 映射（V1–V17）

| DoD | 验收点 | Issue |
| :--- | :--- | :--- |
| V1 | AI 会话/工具注册离线冒烟；无内置工具/无网络 | #17 |
| V2 | 3 版并发；两阶段去 AI 味；`deai_passed` | #18 |
| V3 | Mode-3 >35% 查重；跨组拒绝 | #18 |
| V4 | 素材白名单/限速/审计/关闭 | #19,#20 |
| V5 | 默认元数据+链接；未授权下载拒绝；授权可下载 | #20 |
| V6 | 云 ASR 成功/超时/429→本地；预算拒绝 | #22 |
| V7 | 本地 faster-whisper 安装/自检/转写 | #23 |
| V8 | SRT/ASS 断句 | #24 |
| V9 | manifest + ffprobe 1080×1920/30fps/h264/aac | #25,#26 |
| V10 | FFmpeg 成片切片/贴图/字幕/BGM/响度 | #26 |
| V11 | 剪映白名单；不支持 MP4-only | #27 |
| V12 | 桌面 6 步可执行、进度/日志/重试/取消 | #21,#28,#29 |
| V13 | 崩溃恢复/不自动重烧；诊断包脱敏 | #29,#31 |
| V14 | NSIS 安装包可装可启；资源可用 | #30 |
| V15 | safeStorage 密文；首启向导；明文不落盘 | #30 |
| V16 | License/支付接口占位，不实现 | #31 |
| V17 | 合规红线逐条测试/评审；商用前法务确认 | 全部 |

## 6. 核对命令

```bash
# v2.1 三个 Sprint
gh issue list -R Y1X1n/mediadesk --milestone "Sprint 2" --state all --limit 30
gh issue list -R Y1X1n/mediadesk --milestone "Sprint 3" --state all --limit 30
gh issue list -R Y1X1n/mediadesk --milestone "Sprint 4" --state all --limit 30

# 逐条核对正文/依赖
for n in 17 18 19 20 21 22 23 24 25 26 27 28 29 30 31 32; do gh issue view "$n" -R Y1X1n/mediadesk; done

gh api repos/Y1X1n/mediadesk/milestones --jq '.[] | [.number,.title,.state] | @tsv'
gh label list -R Y1X1n/mediadesk --limit 100
gh pr list -R Y1X1n/mediadesk --state all --limit 30
```

## 7. 当前状态

- Milestones：`Sprint 2`(#2)、`Sprint 3`(#3)、`Sprint 4`(#4) 均 open；`Sprint 1`(#1) 保留。
- Issues：#17–#31 功能 Issue 均 open；#32 Epic open；功能 Issue 均挂对应 Sprint。
- Labels 新增/复用：`sprint/2`、`sprint/3`、`sprint/4`、`area/agents`、`area/materials`、`area/asr`、`area/render`、`area/packaging`、`priority/p1`；沿用 `type/feature`、`type/epic`、`priority/p0`。
- PR：未创建。
- 代码：未写实现；未改 Sprint 1 已验收行为；`README.md` 已更新为 Sprint 1 真实命令与桌面启动方式；`config/providers.example.json` 已补并按 §4.2 校验通过。

## 8. 备注与风险

- **FFmpeg GPL**：`ffmpeg-static@5.3.0` 为 GPL-3.0-or-later；内部可用，商用分发前法务确认/切换 LGPL/系统 FFmpeg（ADR-0007）。二进制体积需构建机实测，不在规范中臆造。
- **ASR 模型**：`whisper-1` 官方标注 2027-02-26 停用；模型配置化，兼容端点可迁 `gpt-4o-transcribe`（ADR-0008）。
- **本地 ASR**：faster-whisper 1.2.1 / Python 3.13.17 已核验；ctranslate2 wheel 可用性需实机安装验证。
- **剪映**：仅白名单版本；未知版本只出 MP4，不承诺草稿（ADR-0007）。
- **合规**：素材仅公开/授权源；禁止绕过登录/DRM/验证码/反爬；默认元数据；下载仅授权；商用前法务确认（ADR-0009）。
- **商业化**：License/订阅/支付仅接口占位，不实现（ADR-0010）。