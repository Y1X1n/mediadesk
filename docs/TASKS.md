# Sprint 1 任务树与 Issue 清单

- 状态：✅ 全部完成并验收（#1–#8 均 CLOSED；D1–D14 PASS）
- 实时状态总览见 [`docs/STATUS.md`](STATUS.md)
- 基线：`main` @ `616703e`（PRD 分析与开发规范）
- **v2.1（Sprint 2–4）任务树见 [`docs/TASKS_v2.1.md`](TASKS_v2.1.md)。**
- **v2.2（工作台功能对齐）任务树见 [`docs/TASKS_v2.2.md`](TASKS_v2.2.md)。**
- **v2.3（DeepSeek 工具 API）任务树见 [`docs/TASKS_v2.3.md`](TASKS_v2.3.md)。**
- **v3.0（编导工作流与外壳）任务树见 [`docs/TASKS_v3.0.md`](TASKS_v3.0.md)。**
- 依据：`docs/DEV_SPEC.md` §11（审查清单/DoD）、§12（Issue 拆分）、§13（追溯矩阵）
- 建单日期：2026-12-05
- 说明：本文只登记任务与验收映射，不含实现代码；未创建 PR。

## 1. 任务树

```text
Sprint 1（Epic #8）
├─ I1 #1 初始化 monorepo 与 CLI 骨架（含 pi 无模型冒烟）
├─ I2 #2 核心契约、状态机与文件安全          ← #1
├─ I3 #3 实现 mdesk doctor                  ← #1,#2
├─ I4 #4 实现 mdesk account init            ← #1,#2
├─ I5 #5 实现 mdesk corpus add              ← #2,#4
├─ I6 #6 实现 mdesk sheet new               ← #2,#4
└─ I7 #7 桌面 6 步看板骨架                   ← #1,#2,#4（夹具先行；#6 后真实联调）
```

## 2. Issue 一览（编号 / URL / 分组 / 分支 / DoD）

| 编号 | 标题 | 分组 | Labels | Milestone | 分支 / worktree | 前置 | 主要 DoD |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| [#8](https://github.com/Y1X1n/mediadesk/issues/8) | [Epic] Sprint 1：骨架、契约与编导前半程命令 | Epic | `type/epic` `sprint/1` `priority/p0` | Sprint 1 | — | — | D1–D14 |
| [#1](https://github.com/Y1X1n/mediadesk/issues/1) | I1 初始化 monorepo 与 CLI 骨架（含 pi 无模型冒烟） | foundation | `type/feature` `sprint/1` `area/foundation` `area/cli` `priority/p0` | Sprint 1 | `feat/1-foundation` / `.worktrees/1-foundation` | — | D1,D2,D3,D9 |
| [#2](https://github.com/Y1X1n/mediadesk/issues/2) | I2 核心契约、状态机与文件安全 | foundation | `type/feature` `sprint/1` `area/contracts` `area/security` `priority/p0` | Sprint 1 | `feat/2-contracts` / `.worktrees/2-contracts` | #1 | D6(存储),D7(契约),D8 |
| [#3](https://github.com/Y1X1n/mediadesk/issues/3) | I3 实现 mdesk doctor | doctor | `type/feature` `sprint/1` `area/cli` `area/foundation` `priority/p0` | Sprint 1 | `feat/3-doctor` / `.worktrees/3-doctor` | #1,#2 | D4,D12 |
| [#4](https://github.com/Y1X1n/mediadesk/issues/4) | I4 实现 mdesk account init | workspace | `type/feature` `sprint/1` `area/cli` `area/contracts` `area/security` `priority/p0` | Sprint 1 | `feat/4-account-init` / `.worktrees/4-account-init` | #1,#2 | D5,D8 |
| [#5](https://github.com/Y1X1n/mediadesk/issues/5) | I5 实现 mdesk corpus add | workspace | `type/feature` `sprint/1` `area/cli` `area/contracts` `area/security` `priority/p0` | Sprint 1 | `feat/5-corpus-add` / `.worktrees/5-corpus-add` | #2,#4 | D6,D8 |
| [#6](https://github.com/Y1X1n/mediadesk/issues/6) | I6 实现 mdesk sheet new | workspace | `type/feature` `sprint/1` `area/cli` `area/contracts` `priority/p0` | Sprint 1 | `feat/6-sheet-new` / `.worktrees/6-sheet-new` | #2,#4 | D7,D8 |
| [#7](https://github.com/Y1X1n/mediadesk/issues/7) | I7 桌面 6 步看板骨架 | desktop | `type/feature` `sprint/1` `area/desktop` `area/security` `priority/p0` | Sprint 1 | `feat/7-desktop` / `.worktrees/7-desktop` | #1,#2,#4（#6 后联调） | D10,D11,D14 |

## 3. 依赖图

```mermaid
flowchart LR
  E[#8 Epic] --> I1[#1 I1 foundation]
  I1 --> I2[#2 I2 contracts/security]
  I2 --> I3[#3 I3 doctor]
  I2 --> I4[#4 I4 account init]
  I4 --> I5[#5 I5 corpus add]
  I4 --> I6[#6 I6 sheet new]
  I1 --> I7[#7 I7 desktop]
  I2 --> I7
  I4 --> I7
  I6 -. 真实联调 .-> I7
```

- I2 必须等 I1 的 monorepo/测试框架/错误模型。
- I3 与 I4 可在 I2 后并行。
- I5 与 I6 可在 I4 后并行。
- I7 可用 I1/I2/I4 的夹具先行；最终合并建议在 I6 之后，完成真实数据联调。

## 4. 阶段归属

| 阶段 | Issue | 目标 |
| :--- | :--- | :--- |
| foundation | #1, #2 | 可构建、可测试、契约/状态机/文件安全就绪 |
| doctor | #3 | 离线结构诊断与稳定退出码 |
| workspace | #4, #5, #6 | 账号隔离、语料入库、制片单立项 |
| desktop | #7 | Electron 只读 6 步看板与证据 |

## 5. PR 合并顺序

1. **#1** I1 foundation
2. **#2** I2 contracts/security
3. **#3** I3 doctor 与 **#4** I4 account init（可并行，分别合并）
4. **#5** I5 corpus add 与 **#6** I6 sheet new（可并行，分别合并）
5. **#7** I7 desktop（最后合并；夹具先行，I6 后真实联调）

每个功能 Issue 独立 PR：`Closes #N`、独立审查 agent 复核、CI 绿、Team Leader 合并；实现者不得自审/自合。Epic #8 不单独开分支，随子 Issue 勾选完成。

## 6. DoD 映射（D1–D14）

| DoD | 验收点 | 归属 Issue |
| :--- | :--- | :--- |
| D1 | Node ≥22.19、pnpm 安装可复现 | #1 |
| D2 | 构建/类型/lint/单测全绿 | #1 |
| D3 | 命令发现可用，`mdesk --help` 含 doctor/account/corpus/sheet | #1 |
| D4 | `doctor` 离线通过；`--strict` 行为正确 | #3 |
| D5 | 两个 Mode 不同的账号物理隔离 | #4 |
| D6 | `corpus add` 文件/文本、原文保留、去重 | #5（存储层 #2） |
| D7 | `sheet new` 生成合法 `1_brief` 制片单 | #6（契约 #2） |
| D8 | 非法输入稳定失败（绝对路径/`..`/跨账号/非法 Schema） | #2 起，各命令补齐 |
| D9 | pi 会话/工具注册冒烟（无 LLM） | #1（业务工具 #3–#6 接入） |
| D10 | 桌面三栏 + 6 列看板可启动、切换账号、看详情 | #7 |
| D11 | 桌面空/错/加载态可用，非法数据不崩溃 | #7 |
| D12 | 离线验收：无 API key、无网络、无剪映也能全绿 | 全部 |
| D13 | 每个 PR 关联 Issue、独立审查、CI 通过后合并 | 全部 |
| D14 | 证据归档（截图、JSON、命令记录） | #7 + 全部 |

## 7. Worktree / 分支命令

```bash
# 在仓库根执行；<N> 为 Issue 编号
git worktree add .worktrees/<N>-<slug> -b feat/<N>-<slug>
# 例：
git worktree add .worktrees/3-doctor -b feat/3-doctor
git worktree add .worktrees/4-account-init -b feat/4-account-init
```

- 分支命名：`feat/<issue>-<slug>`；工作目录：`.worktrees/<issue>-<slug>/`（gitignore）。
- 合并后删除分支与 worktree；不 force push main。
- 一个 Issue 一个 worktree 一个 PR；不混功能。

## 8. 核对命令（可复制）

```bash
# Sprint 1 全部 Issue（Epic + 7 功能）
gh issue list -R Y1X1n/mediadesk --milestone "Sprint 1" --state all --limit 20

# 逐条核对标题、标签、milestone、正文
for n in 1 2 3 4 5 6 7 8; do gh issue view "$n" -R Y1X1n/mediadesk; done

# 核对 labels 与 milestone
gh label list -R Y1X1n/mediadesk --limit 100
gh api repos/Y1X1n/mediadesk/milestones --jq '.[] | [.number,.title,.state] | @tsv'

# 确认没有本阶段 PR
gh pr list -R Y1X1n/mediadesk --state all --limit 20
```

## 9. 当前状态

- Labels 已创建/复用（9 个）：
  - `type/epic` #6f42c1、`type/feature` #1d76db、`sprint/1` #0e8a16
  - `area/foundation` #5319e7、`area/contracts` #0052cc、`area/cli` #006b75、`area/desktop` #1f77b4、`area/security` #b60205
  - `priority/p0` #d93f0b
- Milestone：`Sprint 1`（#1，open；无 due date）。
- Issues：#1–#7 功能 Issue 全部 open；#8 Epic open；均挂 `Sprint 1`。
- PR：未创建。
- 代码：未写实现；未改 `docs/PRD_v2.0.md`、`docs/PRD_ANALYSIS.md`、`docs/DEV_SPEC.md`、ADR 结论。

## 10. 备注

- **D9 的归属**：I1 验收"会话创建 + 自定义工具注册 + 无内置工具 + 无网络"机制（`mdesk_ping`）；`mdesk_doctor/account/corpus/sheet` 业务工具在 #3–#6 逐个接入并补冒烟断言，避免 I1 反向依赖 I2。
- **I7 先行**：桌面可用夹具（两个账号、多状态 sheet、无效 sheet）开发与截图；#6 合并后做真实数据联调，最终合并放在 #6 之后。
- **doctor 绿灯**：按 Team Leader 已确认的 Sprint 1 重定义，为"离线结构绿灯"；真实认证/模型联通性在 Sprint 2，`--online` 仅无凭证端点可达性。
- **Mode-3**：Sprint 1 只保留 `matrix_group_id` 字段与只读守卫；跨子号查重不实现。
- **桌面布局**：1440×900 CSS 视口下三栏 220/1fr/320、6 列 `minmax(130px,1fr)`、无横向滚动；断点与证据口径见 `docs/DEV_SPEC.md` §10.2/§10.7 与 `docs/adr/ADR-0006-desktop-compact-6-column.md`。
- **账号示例**：规范示例为 `acc_a`/`acc_b`；`account_id` 必须 3–32 位，`a1` 不合法（见 `docs/DEV_SPEC.md` §4.3、§11.2 D5）。
- 若 I1 体量过大，可拆为 I1a/I1b 或新增 I8（pi 冒烟）；当前按用户要求保留在 I1，D9 不另开 Issue。