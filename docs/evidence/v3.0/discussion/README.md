# F03 编导讨论：验收证据

- 依据：Issue #83；`docs/PRD_v3.0.md` §3 F03；`docs/DEV_SPEC_v3.0.md` §2.3（`proposal`）/§2.4（`review_round`）/§2.6（`evidence_link`）。
- 主体契约与 `runProposalRound`（提案→核查→复审、零产出、依据必附、未附素材不断言）已随 PR #101 合并；本分支补齐 Issue #83 剩余验收缺口。

## 本次补齐的验收点

1. **核查角色/动作/对象**（`packages/director/src/fixture-engine.ts`）
   - 已附素材含 `speaker`/`action_object` 时，核查执行者：同一动作/对象但人物不同 → `speaker` `mismatch`（**角色对调可发现**），并带 `locator` 定位原片；动作/对象不在素材中 → `missing_evidence`；一致 → `ok`。
   - 未附素材时维持 `missing_evidence`，不凭空断言。
2. **复审覆盖重复与分歧**（同文件 `review`）
   - 重复：标题相同；分歧：同一动作/对象在不同候选题里执行者不一致（`disagreement`）。
3. **异议保留**（`discussion.ts`）
   - `ProposalDraft.objections` 原样写入 `proposal.objections`（`by/reason/at`），不因 `needs_evidence` 状态丢弃。
4. **同组只读 / 证据可回溯**（`discussion.ts` `assertSameGroupAndTraceable`）
   - 提案引用的角度/参考作品必须在本轮选择内；证据 `source_id` 必须是本轮已选参考作品或自有素材；跨组/跨账号引用 → `MD_DIRECTOR_INVALID`。
5. **桌面展示异议**（`DiscussionPanel.tsx` + DTO）
   - 第二栏「意见与争议事实」新增异议条目（`data-testid="discussion-objection"`）。

## 证据

- `fixture-round.json`：离线 fixture 引擎一轮的确定性输出，含
  - `zeroOutput`：未附素材 → 0 候选，`propose:succeeded / verify:skipped / review:skipped`，给出缺口说明；
  - `roleSwap`：角色对调 → `speaker` `mismatch` + `locator`（`own_media:own_1` 0–2000ms）+ 异议保留 + `gaps.kind=missing_fact`；
  - `disagreement`：同一动作不同执行者 → 复审 `disagreement`。

## 测试

- `packages/director/test/director.test.ts`（11）：三任务成功/数字不符定位、零产出缺口、缺依据/空来源拒绝、复审重复、**异议保留**、**跨组/证据不可回溯拒绝**、**角色对调 mismatch + 定位**、**动作缺失 missing_evidence**、**复审分歧**、fixture 确定性。
- `packages/desktop/test/director.test.ts`（3）：讨论核查/零产出/跨账号、**异议经 DTO 保留 + 角色对调定位原片**。

## 全量校验（本地实跑）

- `pnpm build` / `pnpm typecheck` / `pnpm lint`：通过
- `pnpm test`：104 文件 / 839 用例全绿
- `pnpm test:coverage`：全绿，All files lines 83.13% / branches 75.47%
- 未运行 `e2e:desktop`（避免弹窗）。

## 已知限制

- 讨论使用离线 fixture 引擎（注入式）；真实 LLM 引擎入口留待 F06 接线。
- 核查角色对调依赖素材带 `speaker`/`action_object` 标注；无标注时退化为数字/文本核对（不凭空断言）。
