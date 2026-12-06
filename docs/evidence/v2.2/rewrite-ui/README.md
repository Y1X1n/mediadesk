# V22-RWD2 改写工作台与人工定稿证据（Issue #45）

- 日期：2026-12-06
- 环境：Windows 本机；`MEDIADESK_OFFLINE=1`；改写引擎复用 #44，桌面为离线 fixture 引擎。
- 依赖：`#44` 改写引擎、`#21` 桌面/任务、`#38` 积分账本。

## 改写页（1440×900）

- 入口：顶栏「文案改写」。选择制片单 → 开始改写；可勾选「使用自定义原文」或「从拆解报告导入」（读取拆解逐字稿）。
- 展示：六点结构（钩子/痛点/方案/证据/转折/行动）、过检风险与修复建议、评分四项（钩子/共鸣/口播/结构）、3 版并列（口语/干货/故事，可切换选中）、标题单选、话题 chip、积分明细。
- 风险与免责：过检「不替代平台审核或法务意见」、评分「不代表平台流量或爆款承诺」常驻可见。
- 错误态：错误码 + 修复建议 + 重试；`deconstruct` 联动缺报告时给出可操作提示。
- `rewrite-workspace-1440x900.png`：E2E 实拍，页头/六点/评分/3 版/标题全部可见，`scrollWidth ≤ 1440`，DPR 1.5。

## 人工定稿

- 「定稿写入 script_final.md」调用 `finalizeRewrite`（#44）：校验报告归属、style、titleIndex；写 `script_final.md` 与 `step2_script`（`selected_final`/`deai_passed`/`variants_generated`），失败还原旧稿。
- 定稿成功后，桌面在账号锁内重读 sheet，仅当 `1_brief`、Step 1 已确认且 goal 明确时经 v2.1 状态机推进 `2_scripted`；否则保留定稿但不推进。未定稿绝不推进。
- 不覆盖旧稿：报告缺失/非法时 `finalize` 报 `MD_REWRITE_REPORT_INVALID`，`script_final.md` 原样保留。

## 缓存 / 积分

- 7 天文件缓存（键含账号/制片单/模型/内容/评论）；命中 `cache_hit=true`、不 reserve/consume（免扣），UI 显示「缓存命中免扣」。
- 未命中：`reserve` 预扣 → 成功 `consume`；失败 `refund` 退回。桌面首次运行 `claimTrial`（幂等）。
- 积分面板显示余额、最近 reserve/consume/refund 明细与本地账本免责声明。

## 与拆解/雷达联动

- 「从拆解报告导入」读取同 sheet `deconstruct_report.json` 的逐字稿作为改写源（授权输入），评论仅接受 official_api/user_export 且 authorized=true。

## 测试

- `pnpm test`：576 passed / 67 files（desktop 36，新增 7：报告/3 版/评分/缓存免扣、定稿推进、未确认不推进、失败保留旧稿、报告错误码、文件缓存、拆解联动）。
- E2E：`pnpm --filter @mediadesk/desktop e2e:desktop` 9 passed，含「文案改写 → 定稿写入 script_final 并推进 2_scripted」。
- `pnpm test:coverage`：全仓 lines 82.73% / branches 75.46%。

## PR #67 复审修复（B1 扣费单位 / B2 缓存过期重扣 / B3 定稿覆盖）

- B1：`runRewrite` 预扣单位改为 `options.creditUnits ?? REWRITE_DEFAULT_CREDIT_UNITS(2)`，与 #38 成本表 `rewrite:2` 一致；桌面 `RewriteData.run` 用 `creditCostFor(DEFAULT_CREDIT_COSTS,'rewrite')` 预检一致。
- B2：预扣 `taskId` 增加每次 run 的随机 nonce（`rewrite_<acc>_<sheet>_<key12>_<nonce>`）；缓存过期后重跑真实再扣，同 run 内重试仍幂等。测试：day0 扣 2、同日缓存命中不扣、day8 再扣 2（累计 reserve/commit 各两次，taskId 两个）。
- B3：`finalizeRewrite` 在账号锁内检查：已非 `1_brief` 且旧 `script_final.md` 内容不同 → `MD_REWRITE_FINALIZE_LOCKED`（exit 4），需 `--force`；同内容重定稿不锁。桌面暴露「强制覆盖定稿」按钮，CLI 增 `--force`。
- 测试：core 295（新增 B1 自定义单位、B2 day0/day8、B3 锁定/force/同内容）；desktop 37（新增已 2_scripted 再定稿拒绝 + force）；全仓 580 tests；coverage lines 82.65% / branches 75.43%；E2E 9 passed。
