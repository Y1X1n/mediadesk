# V22-RWD1 六点改写证据

- 日期：2026-12-06
- 环境：Windows 本机，MEDIADESK_OFFLINE=1；离线 fixture，无真实 LLM/网络
- 命令：`pnpm build`（exit 0）
- 命令：`pnpm typecheck`（exit 0）
- 命令：`pnpm lint`（exit 0）
- 命令：`pnpm test`（exit 0）
  - core 264 / asr 42 / materials 35 / desktop 24 / pi-extension 8 / render 21 / radar 12 / cli 58；合计 464 passed
- 命令：`pnpm test:coverage`（exit 0，53 files / 464 tests）
  - 全仓 lines 83.20%、branches 75.53%（阈值 80/75 未降）
  - `core/src/services/rewrite` lines 89.66%、branches 72.98%（全局阈值 80/75 已通过）

## W5 验收对照

- 六点结构：`rewrite_report.six_point` 必含 hook/pain/solution/evidence/turn/action；缺任一项 `MD_REWRITE_ENGINE_FAILED`（测试「六点缺失拒绝」）。
- 3 版差异：`variants` 必须覆盖 oral/insight/story，正文互不相同（测试断言 3 版唯一）；写 `rewrite_variants/{style}.md`。
- 评论仅授权：`authorized_comment` 仅允许 `official_api|user_export` 且 `authorized=true`；`scraped`/`authorized=false` 直接 `MD_REWRITE_INVALID`（测试「未授权评论拒绝」）。
- 过检：本地违规词/极限词/导流/限流/重复五类；每条含修复建议；`disclaimer` 明确「不替代平台审核，不代表必然过审」（测试「过检检出违规/极限/导流/重复」）。
- 评分：hook/resonance/speakability/structure 各 0–25，total=四项之和（schema 强校验）；`disclaimer` 明确「不代表平台流量或爆款承诺」。
- 标题/话题：模型返回或本地模板候选；标题 ≤60 字、不编造数字；话题去重上限 8。
- 定稿：`--finalize --style` 人工选择，写 `script_final.md` + `sheet.step2_script`（selected_final/deai_passed/variants_generated）；标题下标越界/非法 ID 拒绝；失败恢复旧 `script_final.md` 与旧 sheet（测试「定稿缺 report 版本/非法 ID 拒绝；旧稿不被覆盖」）。
- 缓存/积分：缓存命中 `cache_hit=true` 且不再调用引擎；未命中写入；积分成功 `reserve→commit`，失败 `reserve→rollback`（测试对应两条）。
- 契约：`rewrite_report` Zod 严格校验；引擎不直接写文件，所有写盘在 core 服务（路径经 core guard，账号锁保护定稿）。
- 模型复核：可选 `engine.review`；失败 `MD_REWRITE_REVIEW_FAILED`，风险合并到 `review.risks`。

## 实现位置

- `packages/core/src/schema/rewrite.ts`：rewrite_report / authorized_comment / 六点 / 风险 / 评分 / 标题契约。
- `packages/core/src/services/rewrite/{source,review,run,types,index}.ts`：授权来源、本地过检+rubric、六点/3 版/缓存/积分/定稿。
- `packages/core/src/errors.ts`：`MD_REWRITE_INVALID/REVIEW_FAILED/ENGINE_FAILED/REPORT_INVALID`。
- `packages/pi-extension`：新增 `mdesk_rewrite_review`、`mdesk_rewrite_score` 工具（本地规则，不承诺过审/爆款）。
- `packages/cli/src/commands/sheet-rewrite.command.ts`：`mdesk sheet rewrite`（生成/定稿）。
- 证据：`rewrite-report.sample.json`（六点/3 版/评分 100/0 风险/标题话题）。

## 偏差 / 风险

1. #42 拆解未合并：评论融合目前接受调用方提供的授权评论，未接拆解报告自动提取；合并 #42 后可直接传其授权评论。
2. #38 积分/缓存尚未合并到 main：通过 `RewriteCreditLedger`/`RewriteCacheStore` 接口注入适配，合并后接线；未注入时不做计费。
3. 过检为本地规则 + 可选模型复核，不替代平台审核/法务；不承诺过审或爆款。
4. 离线 fixture 引擎仅用于测试/验收，不代表真实模型质量；真实 provider 未接入。
