# F02 保存角度：验收证据

- 依据：Issue #82；`docs/PRD_v3.0.md` §3 F02；`docs/DEV_SPEC_v3.0.md` §2.2（`angle`）/§2.6（定位）。
- 主体契约与 `extractAngle`/`saveAngle` 已随 PR #101 合并；本分支补齐 Issue #82 的验收缺口。

## 本次补齐的验收点

1. **定位不可越界/不编造**（`packages/director/src/angles.ts`）
   - `assertLocatorWithinSource`：已知来源段落时，`time` 定位必须与至少一个来源段落相交且不超出来源末尾；`sentence`/`manual` 的 `quote` 必须是来源逐字稿原文子串；`manual.start_ms` 不得超出来源末尾。
   - 越界/不在原文时抛 `MD_DIRECTOR_INVALID`（exit 1），带 `reference_id`、`start_ms/end_ms/source_end_ms` 诊断。
   - `resolveAngleLocator`：把定位解析到来源段落时间范围，无法定位时 `available=false` 并给出原因（EvidenceResolver 基础）。
   - `extractAngle`：对引擎候选逐个解析定位，不可解析者丢弃并记入 `droppedCandidates`，不落盘、不编造。
2. **CLI `mdesk angle extract`**（`packages/cli/src/commands/angle-extract.command.ts`）
   - `--account --reference` 必填；`--from-sheet`（拆解报告转写）或 `--segments`（转写段落 JSON）至少其一，否则 `MD_DIRECTOR_INVALID`。
   - 默认仅提取（不落盘）；`--save` 显式保存全部候选（保存时再次核验定位落在来源内）。
   - 参考作品不存在/跨账号 → `MD_DIRECTOR_NOT_FOUND`。
3. **桌面拆解页「提取角度」入口**（`DeconstructPanel.tsx` + `DirectorData.extractAnglesFromReport` / `keepReportReference`）
   - 先幂等留作参考，再从拆解报告段落提取；无报告/无段落明确提示，不伪造时间轴；展示候选数与丢弃数。

## 证据

- `cli-angle-extract.json` / `.txt`：真实 CLI 运行输出（3 个候选，定位 0–2000/2000–4000/4000–6000ms，保存 3 个角度）。

## 测试

- `packages/director/test/director.test.ts`（11）：多角度、定位缺失拒绝、跨账号理由隔离、**定位越界/不在段落/引述不在原文拒绝**、恰好末尾合法、**提取丢弃不可解析候选 + `resolveAngleLocator`**、fixture 引擎确定性等。
- `packages/cli/test/angle-extract.test.ts`（3）：从拆解报告提取多角度、`--save` 落盘、缺来源段落/参考不存在拒绝、跨账号隔离。
- `packages/desktop/test/director.test.ts`（3）：提取/保存/列表、讨论核查、**从拆解报告提取角度（留作参考幂等/无报告拒绝/跨账号隔离）**。

## 全量校验（本地实跑）

- `pnpm build` / `pnpm typecheck` / `pnpm lint`：通过
- `pnpm test`：105 文件 / 842 用例全绿
- `pnpm test:coverage`：全绿，All files lines 83.44% / branches 75.23%
- 未运行 `e2e:desktop`（避免弹窗）。

## 已知限制

- 角度提取使用离线 fixture 引擎（注入式，真实 LLM 引擎留待 F06 接线）。
- 桌面拆解页提取为确认后写角度；角度编辑面板复用现有讨论页选择，未新增独立编辑弹层（F02 主体验收已在 #101）。
