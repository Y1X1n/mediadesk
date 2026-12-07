# MediaDesk v3.0 开发规范：编导工作流与工作台外壳

- 状态：可执行规范（供拆 Issue / 评审 / 验收）
- 基线：`main` @ `b0df574`；依据 `docs/PRD_v3.0.md`、附件 PRD v1.0、ADR-0016/0017
- 原则：不写实现代码；不生成/不拆分视频；LLM 多 provider；DeepSeek 只做工具；不复制参考站点资源

## 0. 结论与硬约束

1. **视频能力默认禁用**：`packages/render` 与剪映导出保留代码，但入口、CLI 子命令、桌面按钮、文档均标记 disabled；恢复需 ADR-0017 的显式开关与验收。
2. **外壳重做、功能页保留**：左侧分组导航 + 页头 + 内容区；现有雷达/拆解/改写/看板/发布页迁入新壳，不重写业务。
3. **立项幂等**：同一 `proposal_id` 连续立项/重试只产生一张 `sheet`；以 `proposal.sheet_id` 唯一约束 + 账号级锁。
4. **事实可定位**：`evidence_link` 必须能定位到参考作品或自有素材的具体时间/句子；无法定位时拒绝保存。
5. **跨账号隔离**：候选、证据、私有素材、稿件版本均按 `account_id` 物理隔离；Mode-3 查重仅同组只读。
6. **不改 Sprint 1 已验收行为**；旧制片单无新字段仍可读写。

## 1. 架构与新增模块

```text
packages/
  core/           新增 reference/angle/proposal/decision/evidence 契约与状态机扩展
  radar/          参考作品入库、新鲜度、来源故障、雷达卡片动作
  deconstruct/    提取角度、段落定位、证据链接
  pi-extension/   提案/核查/复审工具；真实模型入口
  desktop/        新外壳（导航/页头/内容区）+ 现有功能页迁入
  render/         保留，默认禁用（ADR-0017）
```

依赖方向不变：`core ← 领域包 ← cli/pi-extension ← desktop(main)`；renderer 不 import 运行时。

## 2. 新增数据契约（Zod，`core/src/schema/workbench.ts`）

### 2.1 `reference_item`

| 字段 | 必填 | 约束 |
| :--- | :--- | :--- |
| `schema_version` | 是 | 1 |
| `reference_id` | 是 | `ref_[a-f0-9]{8}` |
| `source` | 是 | 白名单源 ID（沿用 materials 白名单） |
| `source_item_id` / `canonical_url` | 二选一必填 | 去重键 |
| `author` / `title` | 是 | ≤120 / ≤200 |
| `published_at` | 否 | ISO；未知为 null |
| `observed_at` | 是 | ISO；每次更新保留最新观察时间，历史观察可存 `observations[]` |
| `metrics` | 否 | `{followers?,likes?,saves?,plays?}`；缺失为 null，**不得填 0** |
| `license` / `usage_scope` | 是 | 枚举；`unknown` 不得用于成片/发布 |
| `import_batch_id` | 是 | 批次追溯 |
| `status` | 是 | `active`/`stale`/`removed` |

### 2.2 `angle`

| 字段 | 必填 | 约束 |
| :--- | :--- | :--- |
| `angle_id` | 是 | `ang_[a-f0-9]{8}` |
| `account_id` | 是 | 采用该角度的账号 |
| `reference_id` | 是 | 来源作品 |
| `statement` | 是 | 一句可复用表达方法，≤200 |
| `audience` | 是 | 适用受众，≤120 |
| `locator` | 是 | `{kind:"time"|"sentence"|"manual",start_ms?,end_ms?,quote?}`；至少一种 |
| `limitations` | 否 | ≤300 |
| `rationale` | 是 | 本账号采用理由，≤300（跨账号各自保存） |
| `created_by` | 是 | 角色/人员标识 |

### 2.3 `proposal`

| 字段 | 必填 | 约束 |
| :--- | :--- | :--- |
| `proposal_id` | 是 | `prp_[a-f0-9]{8}` |
| `account_id` / `goal` | 是 | goal 枚举 |
| `title` / `audience_reason` | 是 | ≤120 / ≤500 |
| `angle_ids` / `reference_ids` / `evidence_ids` | 是 | 数组，≥1 且同账号 |
| `objections` | 否 | `[{by,reason,at}]` |
| `gaps` | 否 | `[{kind:"missing_shot"|"missing_fact"|"missing_time",note}]` |
| `status` | 是 | `draft`/`reviewing`/`needs_evidence`/`rejected`/`approved`/`filed` |
| `decision_id` | 否 | 裁决记录 |
| `sheet_id` | 否 | 立项后唯一关联；**唯一约束** |
| `round_id` | 是 | 讨论轮次 |

### 2.4 `review_round`

`round_id`、`account_id`、`proposal_ids[]`、`inputs`（账号/目标/角度/素材）、`tasks[]`（propose/verify/review + 状态 + 输出引用）、`started_at`/`finished_at`。

### 2.5 `decision`

`decision_id`、`proposal_id`、`decided_by`、`outcome`（`approve`/`needs_evidence`/`reject`）、`reason`、`confirmed_facts[]`、`objections_kept[]`、`decided_at`。

### 2.6 `evidence_link`

| 字段 | 必填 | 约束 |
| :--- | :--- | :--- |
| `evidence_id` | 是 | `ev_[a-f0-9]{8}` |
| `account_id` | 是 | 隔离 |
| `source_kind` | 是 | `own_media`/`reference` |
| `source_id` | 是 | 素材 ID 或 `reference_id` |
| `quote` / `shot_note` | 二选一 | 原话或镜头说明 |
| `speaker` / `action_object` | 否 | 人物/对象 |
| `time_range` | 是 | `{start_ms,end_ms}`；无法定位时拒绝保存 |
| `locator_kind` | 是 | `manual`/`transcript`/`estimated` |
| `stale` | 否 | 素材更换后置 true，触发关联提案复核 |

### 2.7 `script_version`（扩展既有）

`version_id`、`sheet_id`、`parent_version_id`、`origin`（`model`/`human`）、`author`、`content_ref`、`fact_refs[]`、`finalized`、`created_at`。**不替代**现有 `sheet.step2_script`；人工定稿仍走既有状态机。

## 3. 状态机扩展

```text
proposal: draft → reviewing → (needs_evidence ⇄ reviewing) | rejected | approved → filed
                                   approved --立项--> filed（唯一 sheet_id）
needs_evidence --补证--> reviewing
rejected: 终态，可克隆为新 proposal（保留来源）
```

- 守卫：
  - `approved → filed` 必须存在 `decision.outcome=approve` 且 `confirmed_facts` 非空。
  - `filed` 必须绑定 `sheet_id`；重复触发返回既有 sheet（幂等），不新建。
  - `rejected` 不得被直接改回；只能新建提案。
- 制片单状态机（`1_brief…6_reviewed`）不变；立项写入 `1_brief` 并带入 `angle_ids/reference_ids/evidence_ids`。

## 4. 幂等与并发

- 立项幂等键：`sha256(account_id + proposal_id)`；落 `~/.mediadesk/idempotency/filing.json`（或 sheet 索引）并加账号锁。
- 连续点击/重试/超时重放：先查 `proposal.sheet_id`，存在即返回；不存在才创建；创建失败回滚标记。
- 参考导入幂等：`source + source_item_id` 或 `canonical_url`；同批重复导入不新增。
- 稿件版本：模型重试写新 `script_version`（`origin=model`）；人工稿 `origin=human` 不可被模型版本覆盖；迟到结果只写新版本，不改 `finalized`。

## 5. 事实定位接口

```ts
interface EvidenceResolver {
  locate(input: {accountId:string; evidenceId:string}): Promise<{
    sourceKind:'own_media'|'reference';
    sourceId:string;
    timeRange:{startMs:number;endMs:number};
    quote?:string;
    locatorKind:'manual'|'transcript'|'estimated';
    available:boolean;
    reason?:string;
  }>;
}
```

- `available=false` 时 UI 必须显示"来源不可用/需重新绑定"，不得静默。
- 参考链接失效保留 `title/author/source/observed_at` 说明。
- 估算定位（`estimated`）必须标注，不得当作精确时间。

## 6. UI 外壳边界（ADR-0016）

- 结构：`AppShell = Sidebar + Header + Content`。
- 导航分组：**数据中心**（总览/账号/指标）、**拆解中心**（雷达/参考/拆解）、**文案中心**（讨论/改写/定稿）、**发布中心**（导出/发布/复盘）。分组可折叠；当前路由高亮。
- 页头：面包屑、账号选择、全局搜索（可选）、通知/状态。
- 内容区：现有页面组件迁入；不改业务逻辑。
- 品牌：自有名称/配色/字体栈；**不使用**参考站点 logo、渐变、图标、base64 素材、文案。
- 响应式：1440×900 基准（沿用 ADR-0006）；窄屏折叠侧栏。
- 可访问性：键盘可达、焦点环、对比度 ≥4.5:1、`aria-current`。

## 7. 视频禁用（ADR-0017）

- `render` 包保留；CLI `mdesk sheet render` 返回 `MD_CAPABILITY_DISABLED`（退出 2）并提示"v3.0 不提供视频生成"。
- 桌面不渲染渲染/剪映入口；如历史链接进入，显示禁用说明。
- 配置：`features.video_render=false`、`features.jianying_export=false`（默认）。
- 恢复：改配置 + ADR 评审 + 真实验收；不得仅改开关上线。

## 8. 测试与验收

- 全离线；真实模型验收单独记录（脱敏）。
- 必测：
  - 导入两次作品数稳定；缺失指标为 null 且不进筛选。
  - 角度定位缺失拒绝；跨账号理由隔离。
  - 提案零产出；证据不足不立项。
  - 立项幂等（并发/重试/超时）；旧 sheet 兼容。
  - 人工稿不被模型覆盖；迟到结果不改定稿。
  - 证据失效/素材缺失提示。
  - 外壳导航/路由/键盘/对比度。
  - 视频命令/入口禁用。
- 上线门槛见 PRD §7；阻断项必须为零。

## 9. 追溯

- PRD：`docs/PRD_v3.0.md`
- ADR：`docs/adr/ADR-0016-workbench-shell.md`、`ADR-0017-video-capability-disabled.md`
- 任务：`docs/TASKS_v3.0.md`