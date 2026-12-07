# F06 真实写稿与定稿：验收证据

- 依据：Issue #86；`docs/PRD_v3.0.md` §3 F06；`docs/DEV_SPEC_v3.0.md` §2.7（`script_version`）/§4（幂等与并发）。
- 正常入口调用真实模型（providers.json，provider 无关）；离线演示用 fixture 并显式标识（`offline=true`）。

## 契约（`core/src/schema/script-version.ts`）

- `script_version`：`version_id`（`sv_[a-f0-9]{8}`）、`sheet_id`、`account_id`、`parent_version_id`、`origin`（`model`/`human`）、`author`、`content_ref`、`fact_refs[]`、`revision`（单调，迟到闸门）、`finalized`、`created_at`。
- `script_version_index`：`revision`、`selected_version_id`、`finalized`、`versions[]`（append-only）。

## 服务（`core/src/services/script/versions.ts`）

- `recordScriptVersion`：模型初稿/人工修改写新版本；`revision` 单调递增；**迟到闸门**——模型结果 `expectedRevision` 落后于已有更新的人工版本（`origin=human` 且 `revision > expectedRevision`）时 `dropped=true`，不覆盖人工稿。
- `selectScriptVersion`：选定/定稿，`finalized` 唯一。
- `checkFactsChanged`：已确认事实中的数字必须仍在正文；缺失即返回改动（供复核）。
- `toTeleprompterText` / `deriveFactRefs`：提词稿纯文本、默认事实引用。
- 失败重试：`generateScriptVariants` 既有逻辑保留旧稿（逐版本原子写 + 回滚），失败不写坏稿。

## 入口

- CLI `mdesk script version`：`--record --origin model|human --file [--facts] [--expected-revision]`、`--list`、`--select <id> [--confirm-facts]`、`--teleprompter <id>`。
- 桌面：
  - 写稿任务正常入口调用真实模型（`config/providers.json`）；`MEDIADESK_OFFLINE=1` 或显式 `offline` 时用 fixture 并在任务结果标记 `offline`。
  - 新增「脚本版本与定稿」面板：三态列表、保存人工稿、选定定稿（事实改动需确认复核）、导出提词稿。

## 证据（真实 CLI 运行，离线）

- `model.json`：记录模型初稿（revision 1）。
- `human.json`：记录人工修改（revision 2，含 factChanges 提示）。
- `late-dropped.json`：迟到模型结果（expected-revision 0）→ `dropped=true`，不覆盖人工稿。
- `select-blocked.json`：选定改动事实的人工稿 → `MD_SCRIPT_FACT_REVIEW_REQUIRED`（exit 1）。
- `select-confirmed.json`：`--confirm-facts` 放行 → finalized。
- `teleprompter.json`：提词稿纯文本（去 markdown 标题）。
- `list.json`：三态列表（model 初稿 + human 人工修改，human 定稿）。

## 测试

- `packages/core/test/script-version.test.ts`（4）：三态与 revision、迟到丢弃、事实改动检测、提词稿、选定不存在版本。
- `packages/cli/test/script-version.test.ts`（2）：真实 CLI 全链路（记录/迟到/事实拒绝/确认/列表/提词稿）、用法错误。
- `packages/cli/test/script-version-handler.test.ts`（1）：进程内分支（非法 facts/expected-revision/不可读/空正文、human 摘要）。
- `packages/desktop/test/script-versions.test.ts`（2）：三态列表、事实改动提示、选定拒绝/确认、提词稿、跨账号隔离。
- `packages/desktop/test/workflows.test.ts`：`script_generate` 真实模型未配置 → `MD_CFG_MISSING`；离线演示记录 3 个 model 版本。

## 全量校验（本地实跑）

- `pnpm build` / `pnpm typecheck` / `pnpm lint`：通过
- `pnpm test`：845 用例全绿
- `pnpm test:coverage`：全绿，All files lines 83.74% / branches 75.26%
- 未运行 `e2e:desktop`（避免弹窗）。

## 已知限制

- 真实模型验收需团队配置 providers 与密钥；本机无凭据，故真实调用未在本机执行，离线路径已完整覆盖（provider 无关，接口注入式）。
- 定稿沿用既有制片单状态机（`2_scripted` 守卫）；版本索引只维护三态与事实复核，不改变状态机。

## 补充：明确区分离线演示与真实模型

- CLI `mdesk sheet script` JSON 输出新增 `engine`（`fixture`/`llm`）与 `offline` 布尔；human 摘要首行标注「离线演示（fixture 引擎，未调用真实模型）」或「真实模型生成」。
- 桌面写稿步骤新增 `script-engine-mode` 提示：离线演示 / 真实模型（`config/providers.json`，provider 无关）。
- 真实模型未配置 → `MD_CFG_MISSING` 明确拒绝，不静默回退 fixture（测试断言）。
- 证据：`engine-marker.json`（真实 CLI 输出 engine=fixture、offline=true、generated=3）。
