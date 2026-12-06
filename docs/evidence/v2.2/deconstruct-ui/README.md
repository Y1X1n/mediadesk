# V22-DEC2 拆解 3 版 / 评分 / 缓存与桌面页证据（Issue #43）

- 日期：2026-12-06
- 环境：Windows 本机；`MEDIADESK_OFFLINE=1`；输入为授权 `asr.json`（无真实网络素材）。
- 依赖：`#42` 拆解报告、`#18` 三版/去 AI 味、`#38` 积分账本、`#21` 桌面壳。

## 3 版新稿（口语 / 干货 / 故事）

- 基于拆解报告 + handbook 人设生成，写 `sheets/{sheet}/variants/{v1_oral,v2_insight,v3_story}.{md,json}`。
- 事实红线：每版 title/hook/body/cta 复用 `numbersGrounded`（源自 #44），数字必须按源逐字稿保序出现；`三十份→三万份`、`三小时→三天` 被拒绝。去 AI 味（`deaiQa`）后再校验一次，失败不落该版。
- 失败隔离：单版失败记入 `variant_failures`（`{variant_id,style,code,message}`），其余版本照常产出；3 版全失败才整体失败且不写报告。
- 无授权评论时 `pain_points=[]`，不编造。

## 可解释评分

- 四项 `hook/structure/reuse/speakability` 各 0–25，`total` 必须等于四项之和（schema 强校验）。
- 每项附 `reason`；`disclaimer` 明示「本地可解释评分，不代表平台官方流量预测或爆款承诺」。

## 缓存 / 积分（#38）

- 报告写 `cache_expires_at = created_at + 7 天`；桌面 `FileDeconstructCache` 按 `cache_key`（含账号/sheet/源哈希/评论哈希）读写，过期条目删除。
- 命中缓存：不 reserve、不 consume（免扣），返回 `cache_hit=true`；换评论或换源不命中。
- 失败：`reserve` 后引擎/写盘失败 → `rollback`（refund），不写报告、不覆盖旧报告与旧变体；成功才 `commit`（consume）。
- 桌面首次运行 `claimTrial`（幂等）保证离线可跑通预扣/结算。

## 桌面拆解页（1440×900）

- 入口：顶栏「视频拆解」。选择制片单 → 开始拆解（进度提示）→ 钩子/结构、评论痛点/复用、评分、3 版新稿。
- 每版支持「复制」（经 main 进程 `clipboard.writeText`，规避 Electron file:// 下 `navigator.clipboard` 不可用）与「加入选题」（基于报告钩子/逐字稿新建 `1_brief` 制片单）。
- 错误态显示错误码 + 修复建议 + 重试；无评论显示「未生成评论痛点（不编造）」。
- `deconstruct-workspace-1440x900.png`：E2E 实拍，页头、报告、评分、3 版全部可见，`scrollWidth ≤ 1440`，DPR 1.5。

## 测试

- `pnpm test`：585 passed / 68 files（core 292、deconstruct 21、desktop 34、asr 42、materials 35、credits 17、subtitle 33、render 21、radar 18、pi-extension 9、cli 63）。
- 新增 deconstruct 11：3 版生成与落盘、数字篡改拒绝、单版失败隔离、去 AI 味数字守卫、评分四项、缓存命中免扣/换评论不命中、失败退回与旧产物保留、变体写盘失败回滚、creditUnits 覆盖、失败→成功/第 8 天重扣、缓存 A→B→A 不落盘。
- 新增 desktop 5：数据层 3 版/评分/缓存免扣（断言扣费 2）、读报告、加入选题、文件缓存过期/非法键。
- E2E：`pnpm --filter @mediadesk/desktop e2e:desktop` 9 passed，含「视频拆解：报告 → 3 版 → 评分 → 复制 → 加入选题；1440×900 不回退」。
- `pnpm test:coverage`：全仓 lines 82.89% / branches 75.21%；deconstruct/src lines 94.48% / branches 81.27%。

## PR #66 复审修复（B1 扣费单位 / B2 重试与过期重扣 / B3 缓存命中落盘）

- B1：`deconstruct` 预扣单位改为 `options.creditUnits ?? DECONSTRUCT_DEFAULT_CREDIT_UNITS(2)`（与 #38 `deconstruct:2` 一致）；桌面 `DeconstructData.run` 用 `creditCostFor` 传入同一值。
- B2：预扣 taskId 增加每次 run 的随机 nonce；失败→成功重试、第 8 天缓存过期重生成都真实扣费，同 run 内幂等不变。实测（trial 100）：失败后 100（已退回）、重试成功 98、缓存命中 98、day8 重生成 96；reserve=3、consume=2、refund=1。
- B3：缓存命中只返回、不写磁盘，避免评论 A→B→A 时磁盘回滚为 A 而变体仍为 B。测试断言磁盘保持最新 B 报告与变体一致。
