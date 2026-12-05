# ADR-0005：Issue/Worktree/PR 协作与合并门禁

- 状态：Accepted
- 日期：2026-12-05
- 相关：`docs/DEV_SPEC.md` §9、§11、§12

## 背景

用户要求按「PRD → 规范 → 任务拆解 → git worktree 多子代理 → 每功能点独立 Issue/PR → 独立审查 agent → 无误后合并」交付。需要可执行的分支、提交、审查与合并规则，避免并行子代理互相覆盖。

## 决策

1. **一功能点一 Issue、一 worktree、一 PR**；禁止多功能混 PR；禁止实现者自审。
2. 分支命名：`feat/<issue>-<slug>`、`fix/<issue>-<slug>`、`docs/<slug>`、`test/<issue>-<slug>`、`chore/<slug>`；worktree 放 `.worktrees/<issue>-<slug>/`（gitignore）。
3. **中文 Conventional Commits**：`<type>(<scope>): <中文简述>`；scope 用包名；footer `Closes #N`；不混无关格式化。
4. Issue 模板：背景/范围/非目标/可命令验证的验收标准/证据要求/依赖/风险/回滚。
5. PR 模板：关联 Issue、变更摘要、验证证据（命令、退出码、关键输出、截图）、安全与隔离影响、契约变更与迁移、回滚方案、审查清单。
6. **独立审查 agent**：只读 diff，在干净 worktree 复跑验收命令；给出 `approve` 或 `request changes`（附可复现理由）；不得改代码、不得合并。
7. **Team Leader 合并**：CI 绿 + 审查通过后 squash merge；禁止审查 agent 合并；禁止 force push main；合并后删分支/worktree。
8. **文档基线例外**：本阶段允许 docs 直接提交 main（用户明确授权）；代码一律 PR。
9. CI 门禁：Node 24、`pnpm install --frozen-lockfile`、typecheck、lint、unit/integration、build、desktop E2E（Windows）；Sprint 1 离线。

## 后果

- 正面：并行安全、审查可追溯、每个功能点可独立回滚；Issue/PR/证据一一对应。
- 负面：流程开销增加；worktree 与依赖安装占用磁盘；需要维护模板与 CI。
- 约束：任何"先合并再补测试/证据"的做法视为违规；审查必须基于真实命令输出，不看描述。

## 备选方案

| 方案 | 结论 | 原因 |
| :--- | :--- | :--- |
| trunk-based 直接提交 main | 不采用 | 无法满足独立审查与一功能点一 PR |
| 单一大 PR 交付 Sprint 1 | 不采用 | 审查不可聚焦，回滚困难，违背用户流程 |
| 审查 agent 直接改代码 | 不采用 | 失去独立性；实现与审查职责混淆 |

## 证据

- 用户已确认的研发流程（本任务说明）
- `docs/DEV_SPEC.md` §9 流程、§11 清单/DoD、§12 Issue 拆分