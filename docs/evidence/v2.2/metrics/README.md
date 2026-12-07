# V22-DC2 数据中心：验收证据

- 依据：Issue #39；`docs/DEV_SPEC_v2.2.md` §3；ADR-0012。
- 新增包 `@mediadesk/metrics`：指标快照、7/14 天趋势、来源优先级、CSV/JSON 导入。

## 契约与存储

- `metric_snapshot`（`core` 侧无，本包 `schema.ts`）：`snapshot_id(ms_xxxxxxxx)`、`account_id`、`platform`、`platform_account_id`、`date(YYYY-MM-DD)`、`followers/reads/plays/daily_new`（**均可空，缺失 null 不填 0**）、`source(official_api|user_import|manual)`、`quality(complete|partial)`、`raw_hash`、`observed_at`。
- 存储：`workspaces/<account>/metrics/snapshots/<id>.json`（账号目录 + path-guard，跨账号隔离）。
- 来源优先级：`official_api(3) > user_import(2) > manual(1)`；同日同账号同平台唯一，低优先级不覆盖高优先级；同源相同内容计入 `duplicate`。

## 趋势与汇总

- `aggregateTrend`：按日求和；**无快照日全 null（不插值）**；7/14 天窗口由 `dateWindow` 生成（含今天，升序）。
- `summarize`：总粉丝/阅读/播放/每日新增（取窗口最后一天）、渠道汇总（最新快照 + 粉丝占比 + 平台 `sync_status`）、作品表现（按阅读→播放→点赞降序，缺失最后）、同步汇总（connected/missing/last_synced_at）。
- 平台同步状态：凭据 `expired/disabled` → `expired`；有最新快照 → `synced`；否则 `not_connected`（可随连接器状态转换）。

## 导入

- CSV/JSON：逐行校验 `platform/platform_account_id/date`；缺失值 `N/A`/空 → null；负数/非整数 → 行级失败；不存在的日期（如 2026-13-01）→ 行级失败；同批重复计入 `duplicate`；返回 `added/updated/duplicate/keptExisting/failed(行号+原因)/total`。

## 桌面数据中心页

- 「数据总览」路由新增 `DataCenterPanel`：7/14 天切换、总粉丝/阅读/播放/新增、渠道汇总表（含占比、同步状态与最近同步）、趋势列表、按表现排序的作品列表、CSV/JSON 导入（用户选择文件，main 读取）。
- 空/未连接/错误态显式：无账号、无平台账号、全部平台未同步提示、无作品、加载中、错误面板；缺失指标显示 `N/A`。

## 证据

- `sample.csv`：3 行样例（含 N/A 缺失与两平台）。
- `import-result.json`：真实导入结果（added=3, failed=[]）、来源优先级、空窗口 7 天全 null。

## 测试

- `packages/metrics/test/metrics.test.ts`（6）：缺失 null/quality、重复与优先级覆盖、非法日期、7 天窗口缺失不插值、CSV 行级失败、JSON 导入+汇总占比、作品排序与同步状态转换。
- `packages/desktop/test/data-center.test.ts`（2）：空库全 null 与同步状态、缺失指标 N/A/占比/平台同步态、导入成功/重复/行级失败、跨账号隔离。

## 全量校验（本地实跑）

- `pnpm build` / `pnpm typecheck` / `pnpm lint`：通过
- `pnpm test`：842 用例全绿
- `pnpm test:coverage`：全绿，All files lines 83.78% / branches 75.25%
- 未运行 `e2e:desktop`（避免弹窗）。

## 已知限制

- 官方 API 同步（公众号/YouTube/X/抖音/B站）依赖平台凭据与资质，本机无凭据，仅提供 CSV/JSON/手工导入路径；同步失败不覆盖旧快照（同源同日写入即保留原快照，除非更高优先级）。
- 作品表现（work_metric）契约已定义、读取/展示就绪；作品级官方同步留待各平台适配器接线。
