# V3-F05 进入制片单（立项幂等）：验收证据

- 依据：Issue #85（依赖 #84 裁决）；`docs/PRD_v3.0.md` §3 F05；`docs/DEV_SPEC_v3.0.md` §3/§4。
- 实现：`packages/director/src/filing.ts`（`fileProposal` / `filingKey`）；CLI `mdesk proposal adopt`；桌面讨论页「进入制片单（立项）」。

## 契约（`core/src/schema/sheet.ts`）

`step1_brief` 新增**可选**字段（旧单无这些字段仍可读写）：`angle_ids`、`reference_ids`、`evidence_ids`、`proposal_id`、`decision_id`、`own_media_ids`、`time_range`。

## 幂等（连续点击/并发/重试只建一张）

三重保障：
1. `proposal.sheet_id` 唯一：已立项直接返回既有 sheet；
2. 独立 filing 锁（`idempotency/.filing-<account>.lock`，短暂等待重试）串行化并发；**不持有账号锁调用 createSheet**（避免与其内部账号锁死锁）；
3. `idempotency/filing.json` 映射 `sha256(account_id+proposal_id) → sheet_id`：映射命中回填 `proposal.sheet_id` 并返回既有。

立项后 `proposal.status=filed`；`createSheet` 自身失败回滚（不留半成品目录）。

## 带入

账号/目标（proposal.goal）/角度/参考/证据/自有素材/时间段/裁决记录（`decision_id`）写入 `step1_brief`；核心事实缺省用提案标题+受众理由。

## 证据

- `concurrent-adopt.json`：5 次并发 `fileProposal` → `created_count=1`、唯一 sheet_id、仅 1 个 sheet 目录、幂等映射与 `step1_brief` 带入字段。

## 测试

- `packages/director/test/filing.test.ts`（5）：连续两次只一张、**并发 5 次只一张**、带入字段、旧单无新字段可解析、未批准/跨账号拒绝、损坏 idempotency 视为空。
- `packages/cli/test/proposal-adopt.test.ts`（2）：真实 CLI 连续 adopt 只一张 + 幂等返回、未批准/非法时间段拒绝。
- `packages/cli/test/proposal-adopt-handler.test.ts`（2）：进程内用法/时间段/幂等摘要/未批准拒绝。
- `packages/desktop/test/director.test.ts`（+1）：批准→adopt 新建→再次幂等；listProposals 暴露 sheetId。

## 全量校验（本地实跑）

- `pnpm build` / `pnpm typecheck` / `pnpm lint`：通过
- `pnpm test`：905 用例全绿
- `pnpm test:coverage`：全绿，All files lines 83.52% / branches 75.21%
- 未运行 `e2e:desktop`（避免弹窗）。

## 已知限制

- 立项后不自动进入写稿（F06 负责）；讨论页跳转制片单由现有看板导航完成。
- `time_range` 为相对来源/素材的毫秒范围，由调用方提供（不做自动推导）。
