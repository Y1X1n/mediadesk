# V22-RAD2 雷达工作台证据

- 日期：2026-12-06
- 环境：Windows 本机，Electron 45 + Playwright 真实窗口；离线 fixture，无真实网络/无 LLM
- 命令：`pnpm build`（exit 0）
- 命令：`pnpm typecheck`（exit 0）
- 命令：`pnpm lint`（exit 0）
- 命令：`pnpm test`（exit 0）
  - core 248 / asr 42 / render 21 / materials 35 / desktop 29 / radar 18 / pi-extension 6 / cli 56；合计 455 passed
- 命令：`pnpm test:coverage`（exit 0，53 files / 449 tests）
  - 全仓 lines 82.78%、branches 75.73%（阈值 80/75 未降）
  - `desktop/src/main/radar.ts` lines 90.19%；`radar/src/export.ts` 100%；`desktop/src/main/ipc-schemas.ts` 100%
- 命令：`pnpm e2e:desktop`（exit 0，8 passed / 20.3s）

## 复审修复（PR #60）

- B1 跨账号隔离：`public_pool/radar` 根/items/topics 及候选文件逐段 lstat 拒绝 symlink/junction（含悬空），realpath 必须位于 `public_pool/radar` 且不得落在 `workspaces/` 下；search/get/export/addTopic/listTopics/removeTopic/save 全部经 guard。真实 junction 测试覆盖 items、topics、根三类，断言 `MD_PATH_ESCAPE` 且 acc_b 零读零写。
- B2 CSV 公式注入：以 `= + - @`、Tab、CR 开头的前置 `'`；正常文本不变；`=cmd|calc`、`=HYPERLINK(...)` 用例。
- B3 CSV 截断提示：`exportCsv` 返回 `{rows,total,truncated}`；UI 提示“已导出前 100 条（共 N 条）”；150 条用例断言 rows=100/total=150/truncated=true。
- 测试：radar 18（含 guard 5）、desktop 29、全量 54 files；E2E 8 passed（22.5s）。

## W3 验收对照

- 筛选/搜索/排序/分页：源/形式/发布起止/低粉/今日新增 + 综合/粉丝/赞/赞粉比/发布时间排序；分页 10/页，上一页/下一页与「共 N 条」。E2E「雷达工作台」断言低粉过滤后 2 行、赞排序首行高粉案例、关键词唯一命中、无结果空态、恢复 4 行。
- 今日新增：`radar-today-count` = 4（按 imported_at 与数据层一致）；低粉阈值 5000。
- 赞粉比：`radar-ratio` 逐行断言；无粉丝条目为 `N/A`（10.0% / 20.0% / 1.0% / N/A）。
- 加入选题：行内备注 → 写入选题库（账号+备注）；「我的选题」列表 1 条并显示备注；删除后空态；跨账号隔离由 `test/radar.test.ts` 覆盖（acc_a 1 条、acc_b 0 条、跨账号删除 `MD_RADAR_NOT_FOUND`）。
- CSV：UTF-8 BOM（charCode 0xFEFF）、固定 15 列、空值 `"N/A"`；无正文/成片字段；文件名 `radar-YYYY-MM-DD.csv`。
- 源状态/许可：三源展示（user_import 可用 / youtube licensed_api 可用 / commercial_api 商业骨架未接入）；关闭配置与空库显示明确提示。
- 空库/配置缺失：`radar-config-error` = `MD_RADAR_CONFIG`，空态「尚未导入任何雷达数据」。
- 布局：1440×900 截图 `radar-workspace-1440x900.png`、`radar-empty-1440x900.png` 实测 1440×900；雷达页 scrollWidth ≤1440；键盘可达（原生按钮/表格链接/表单控件，`nav-tab` 可 Tab/Enter）。
- 合规：仅展示 fixture 授权导入元数据；无目标站点品牌/图片/3052 数据；CSV 不含未授权正文/成片。

## 实现位置

- `packages/desktop/src/main/radar.ts`：配置/搜索/选题/CSV 数据封装（RadarService + radarItemsToCsv）。
- `packages/radar/src/export.ts`、`store.removeTopic`、`service.removeTopic`：CSV 与选题删除（数据层最小扩展，不改筛选/许可语义）。
- `packages/desktop/src/main/ipc.ts`、`ipc-schemas.ts`、`preload/index.ts`、`shared/ipc.ts`：`mdesk:radar:*` 白名单 + Zod。
- `packages/desktop/src/renderer/src/components/RadarPanel.tsx` + `App.tsx` 顶部视图切换。
- E2E：`packages/desktop/e2e/dashboard.spec.ts`、`fixtures.ts`（新增 radar/radar-empty fixture）。

## 偏差 / 风险

1. 雷达页复用只读 fixture 数据；未接真实源采集（RAD1 已提供采集，但本 Issue 只做工作台展示）。
2. CSV 单次导出最多 100 条（首屏结果集）；更大导出需后续分页拼接。
3. 删除选题会把对应 radar_item 从 shortlisted 回退为 new（仅当账号匹配/无账号），不做物理删除条目。
4. 商业 API 仅提示「未购买/未接入」，不提供购买/计费。
