# v3.0 任务树：编导工作流与工作台外壳

- 状态：已建单（Epic + 9 功能/横切 Issue + `v3.0` milestone）
- 基线：`main` @ `b0df574`
- 依据：`docs/PRD_v3.0.md`、`docs/DEV_SPEC_v3.0.md`、ADR-0016/0017
- 建单日期：2026-12-06
- 说明：只登记任务/验收；未写实现代码、未创建 PR；不复制参考站点资产。

## 1. 任务树

```text
v3.0（Epic #90）
├─ F01 #81 参考入库
├─ F02 #82 保存角度                 ← #81
├─ F03 #83 编导讨论                 ← #81,#82,#18,#17
├─ F04 #84 人工裁决                 ← #83
├─ F05 #85 进入制片单（幂等）        ← #84,#6
├─ F06 #86 真实写稿与定稿            ← #85,#18,#17
├─ F07 #87 可交付与可追溯            ← #86,#82
├─ X1 #88 视频能力禁用               ← 独立
└─ X2 #89 工作台外壳重构             ← 独立（入口收口在 F 系列后）
```

## 2. Issue 一览

| 编号 | 标题 | 分支 / worktree | 前置 | 里程碑 |
| :--- | :--- | :--- | :--- | :--- |
| [#90](https://github.com/Y1X1n/mediadesk/issues/90) | [Epic] v3.0 编导工作流与工作台外壳 | — | — | v3.0 |
| [#81](https://github.com/Y1X1n/mediadesk/issues/81) | F01 参考入库 | `feat/81-reference-import` | #40,#19 | M1 |
| [#82](https://github.com/Y1X1n/mediadesk/issues/82) | F02 保存角度 | `feat/82-angle-save` | #81 | M1 |
| [#83](https://github.com/Y1X1n/mediadesk/issues/83) | F03 编导讨论 | `feat/83-discussion` | #81,#82,#18,#17 | M2 |
| [#84](https://github.com/Y1X1n/mediadesk/issues/84) | F04 人工裁决 | `feat/84-decision` | #83 | M2 |
| [#85](https://github.com/Y1X1n/mediadesk/issues/85) | F05 进入制片单 | `feat/85-filing` | #84,#6 | M2 |
| [#86](https://github.com/Y1X1n/mediadesk/issues/86) | F06 真实写稿与定稿 | `feat/86-finalize` | #85,#18,#17 | M3 |
| [#87](https://github.com/Y1X1n/mediadesk/issues/87) | F07 可交付与可追溯 | `feat/87-traceability` | #86,#82 | M3 |
| [#88](https://github.com/Y1X1n/mediadesk/issues/88) | X1 视频能力禁用 | `feat/88-disable-video` | — | 横切 |
| [#89](https://github.com/Y1X1n/mediadesk/issues/89) | X2 工作台外壳重构 | `feat/89-shell` | #7 | 横切 |

## 3. 依赖图

```mermaid
flowchart LR
  F01[#81] --> F02[#82]
  F02 --> F03[#83]
  F03 --> F04[#84]
  F04 --> F05[#85]
  F05 --> F06[#86]
  F06 --> F07[#87]
  F02 -. 证据定位 .-> F07
  X1[#88]
  X2[#89]
```

## 4. 合并顺序

1. **#88**（视频禁用）与 **#89**（外壳）可先行，互不依赖。
2. **#81 → #82 → #83 → #84 → #85 → #86 → #87** 串行（每步是下一步的输入）。
3. 外壳 #89 合并后，F 系列页面入口按新导航收口；E2E 在 #89 后统一更新。
- 每 Issue 一 worktree/PR；`Closes #N`；独立审查；不自行合并。

## 5. 关键设计

### 5.1 数据与状态

- 六类记录：`reference_item`、`angle`、`proposal`、`review_round`、`decision`、`evidence_link`；`script_version` 扩展。
- 提案：`draft → reviewing → needs_evidence ⇄ reviewing → approved → filed`；`rejected` 终态可克隆。
- 制片单状态机不变；立项写 `1_brief`。

### 5.2 幂等

- 立项键 `sha256(account_id+proposal_id)`；`proposal.sheet_id` 唯一 + 账号锁；连续点击/重试返回既有 sheet。
- 导入键 `source+source_item_id` 或 `canonical_url`。
- 模型重试写新 `script_version`；人工稿不可被覆盖；迟到结果不改 `finalized`。

### 5.3 UI

- 外壳：Sidebar（四组）+ Header + Content；自有品牌；1440×900；键盘可达。
- 雷达卡片两动作；讨论三栏；定稿"查看立项依据"。
- 视频入口不展示；历史链接显示禁用说明。

## 6. 追溯

- PRD：`docs/PRD_v3.0.md`；规范：`docs/DEV_SPEC_v3.0.md`；ADR：0016/0017。
- 上线门槛：PRD §7；阻断项（重复立项/覆盖人工稿/跨账号泄露）必须为零。

## 7. 核对命令

```bash
gh issue list -R Y1X1n/mediadesk --milestone "v3.0" --state all --limit 20
for n in 81 82 83 84 85 86 87 88 89 90; do gh issue view "$n" -R Y1X1n/mediadesk; done
gh api repos/Y1X1n/mediadesk/milestones --jq '.[] | [.number,.title,.state] | @tsv'
```