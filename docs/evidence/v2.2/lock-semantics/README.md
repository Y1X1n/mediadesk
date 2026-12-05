# 锁回收语义统一证据（fix/lock-semantics）

- 日期：2026-12-06
- 环境：Windows 本机，MEDIADESK_OFFLINE=1
- 命令：`pnpm build` / `pnpm typecheck` / `pnpm lint` / `pnpm test` / `pnpm test:coverage`（全部 exit 0）
- 测试：55 files / 471 tests；全仓 lines 83.66% / branches 76.21%（阈值 80/75 未降）；`core/src/fs/lock.ts` lines 75%、branches 69.76%
- 重复：`lock.test.ts + lock-semantics.test.ts` 连续 10 次全绿；`ai-engine.test.ts`（5 路预算并发）连续 10 次全绿；8 进程 × 5 轮互斥探针连续 10 轮无 OVERLAP。

## 判定矩阵（`evaluateLock`，acquireLock 与 doctor 共用）

| 场景 | 判定 | 依据 |
| --- | --- | --- |
| 同主机 PID 存活（任意锁龄，含 >10min） | live | kill(pid,0) 成功；EPERM/EACCES 也视为存活 |
| 同主机 PID 已退出，锁龄 < 2s | unknown | 短宽限，避免与刚创建/刚退出进程竞态 |
| 同主机 PID 已退出，锁龄 ≥ 2s | stale | ESRCH 连续 3 次（50ms 间隔）确认死亡 |
| 异主机，未超 10min | live | mtime/created_at 未超窗 |
| 异主机，超 10min | stale | mtime/created_at 超窗 |
| 损坏/缺字段，未超窗 | live | 保守，防半写 |
| 损坏/缺字段，超窗 | stale | 保守回收 |
| 文件不存在 | unknown | 交由调用方重试 |

## 实现

- `packages/core/src/fs/lock.ts`：新增 `evaluateLock`（导出 `LockEvaluation`/`LockAssessment`/`LockAssessmentReason`），`acquireLock` 与陈旧 tomb 复核均调用；`probeSameHostPid` 对 ESRCH 重试 3 次 × 50ms；`deadGraceMs` 默认 2s，`staleAfterMs` 默认 10min 仅用于异主机/损坏锁。
- `packages/core/src/services/doctor.ts`：删除私有 `isStaleLockFile`，直接调用 `evaluateLock({staleAfterMs: STALE_LOCK_MS})`，保证与 acquireLock 同源。
- 原子回收路径不变：rename→tomb→重读校验→link 回滚；回收失败保留 tomb，不覆盖活锁。
- `packages/core/test/lock-semantics.test.ts`：判定矩阵 9 条，含死 PID 2s 回收、活 PID 11min 不回收、ESRCH 前两次后存活、EPERM/EACCES 存活、异主机 10min、doctor 参数化一致。

## 风险

- 极短命进程（<2s）崩溃后需等满 2s 宽限，属有意取舍。
- Windows 若持续误报 ESRCH 超过 3 次（50ms×2），理论上仍可能误判；未复现，保留 tomb 回滚兜底。
- 网络盘 rename/link 原子性不保证；仅支持本地盘。
