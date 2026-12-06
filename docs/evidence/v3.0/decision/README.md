# F04 人工裁决：验收证据

- 依据：Issue #84；`docs/PRD_v3.0.md` §3 F04；`docs/DEV_SPEC_v3.0.md` §2.3（proposal 状态）/§2.5（decision）/§3（状态机）。
- F03 讨论页与提案已随 #101 合并；本分支实现 F04 人工裁决（decision 契约 + 服务 + CLI + 桌面裁决面板）。

## 契约（`packages/core/src/schema/workbench-discussion.ts`）

- `decision`：`decision_id`（`dec_[a-f0-9]{8}`）、`account_id`、`proposal_id`、`decided_by`、`outcome`（`approve`/`needs_evidence`/`reject`）、`reason`、`confirmed_facts[]`、`objections_kept[]`、`reshoot_list[]`、`decided_at`。
- 守卫：`approve` 必须 `confirmed_facts` 非空；`needs_evidence` 必须补拍清单；`reject` 不得附补拍清单。

## 服务（`packages/director/src/decisions.ts`）

- `decideProposal`：
  - 非主编（`decidedBy ≠ chiefEditorId`）→ `MD_DIRECTOR_NOT_CHIEF`；
  - 仅 `reviewing`/`needs_evidence` 可裁决；`needs_evidence` 不得直接立项（须先补证重新送审）；
  - `approve` → `approved`（主编确认核心事实）；`needs_evidence` → `needs_evidence`（附补拍清单）；`reject` → `rejected`（终态，不可直接改回）；
  - **异议完整保留**到 `decision.objections_kept`，不静默删除；裁决历史 append-only。
- `resubmitProposal`：`needs_evidence → reviewing`（其他状态拒绝）。
- `saveProposal`/`readProposal`/`listProposals`/`listDecisions`：按账号目录隔离，跨账号不可见。

## 入口

- CLI `mdesk proposal decide`：`--outcome --reason --by [--facts] [--reshoot] [--chief]`；`--history` 查历史；主编标识缺省 `MEDIADESK_CHIEF_EDITOR` 或 `chief`。
- 桌面讨论页底部「人工裁决（主编）」面板：提案列表 / 反对理由与证据 / 裁决表单（立项需确认核心事实、待补填补拍清单）/ 历史；「补证后重新送审」按钮。

## 证据（真实 CLI 运行，离线）

- `approve.json`：主编立项 → `status=approved`，`confirmed_facts` 2 条，`objections_kept` 保留 reviewer_b 异议，`history` 1 条。
- `non-chief.json`：`--by editor_b` → `MD_DIRECTOR_NOT_CHIEF`（exit 1）。
- `history.json`：`--history` 读出裁决历史。

## 测试

- `packages/director/test/decisions.test.ts`（7）：三态转换、异议保留、补证重提（needs_evidence→reviewing→approve）、非主编拒绝、跨账号隔离、缺 confirmed_facts/补拍清单拒绝、空裁决人/非待补重提拒绝/损坏记录跳过。
- `packages/cli/test/proposal-decide.test.ts`（3）：立项 JSON/状态/历史、非主编拒绝、待补补拍清单、缺参退出 2。
- `packages/desktop/test/director.test.ts`（3）：讨论→提案持久化→主编立项→历史；非主编拒绝；跨账号隔离。
- `packages/core/test/workbench-discussion.test.ts`（+1）：decision 三种守卫。

## 全量校验（本地实跑）

- `pnpm build` / `pnpm typecheck` / `pnpm lint`：通过
- `pnpm test`：106 文件 / 848 用例全绿
- `pnpm test:coverage`：全绿，All files lines 83.47% / branches 75.19%
- 未运行 `e2e:desktop`（避免弹窗）。

## 已知限制

- 主编身份来自配置（`MEDIADESK_CHIEF_EDITOR`/构造参数），非真实登录鉴权；跨账号隔离依赖目录与账号 ID。
- 立项建单（F05）不在本 Issue；`approved` 尚未绑定 `sheet_id`（由 F05 填充）。
