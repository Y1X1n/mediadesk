# V3-F07 可交付与可追溯：事实定位与失效提示

- 依据：Issue #87；`docs/PRD_v3.0.md` §3 F07；`docs/DEV_SPEC_v3.0.md` §5。
- 实现：`packages/director/src/evidence.ts`（`EvidenceResolver`）、`packages/director/src/delivery.ts`；CLI `mdesk delivery read`；桌面 `DeliveryPanel`。

## 交付视图

- 输出：`buildSheetDelivery` → 定稿 `script_final.md`、提词稿、拍摄清单（存在性 + 相对路径），待补镜头（提案 gaps + 逐条裁决 reshoot_list 汇总去重）。
- 立项依据：提案/裁决 ID、角度/参考 ID、当前参考说明、裁决结论与主编确认事实。
- 旧单兼容：缺 F05/F06 字段仍可打开；交付物缺失与“旧单未登记”在 notes 明示，不报错。

## 事实定位接口

- 存储：`public_pool/director/evidence/<account>/<ev>.json`（evidence_link + 来源说明快照，账号路径隔离）。
- 接口（DEV_SPEC §5）：`new EvidenceResolver(root).locate({accountId,evidenceId})` →
  `{sourceKind,sourceId,timeRange:{startMs,endMs},quote?,locatorKind,available,reason?}`；
  证据不存在/跨账号抛 `MD_DIRECTOR_NOT_FOUND`（不泄露存在性）。
- 兼容视图：`resolveEvidenceLink(root,{accountId,evidenceId})` →
  `{source_kind,source_id,start_ms,end_ms,quote,shot_note,locator_kind,estimated,available,reason,source_description,rebind_path,unavailable_reason}`。
- 参考作品：读取 `public_pool/radar/references/items/<ref>.json`；失效时 `available=false, reason=reference_missing`，保留来源说明（标题/作者/来源/观察时间/URL）。
- 自有素材：读取素材记录/绑定文件；文件缺失时 `reason=media_file_missing` 并给出 `rebind_path`；无绑定文件时 `media_missing`。
- 估算定位：`locator_kind=estimated` **或** 来源 ASR `timing_mode=estimated`（证据落盘时记录 `source_timing_mode`）→ `locatorKind='estimated'`，notes/UI 显示“估算时间，非精确”。
- 跨账号：evidence/reference/material 读取均按 account 过滤，其他账号返回 `evidence_missing`。

## 交付正文

- 定稿正文优先取 `script_version` 选定稿（F06 三态），回退 `step2_script.selected_final` 文件；`files.final_script.source` 标注 `script_version|file|missing`。
- 提词稿优先读 `step3_prep.teleprompter_file`；无独立文件时由定稿经 `toTeleprompterText` 派生（不伪造）。

## 桌面与 CLI

- 桌面新增 `DeliveryPanel`（`data-testid=delivery-panel`）：四类交付物、定稿/提词稿正文、待补镜头、事实定位按钮（点击展开来源/时间）、失效/缺失/估算提示、「查看立项依据」（提案/角度/参考/裁决）。
- IPC：`mdesk:sheet:delivery`（main → preload → shared DTO），入参经 `sheetInput` zod 严格校验。
- CLI：`mdesk delivery read --account <id> --sheet <id>`，JSON envelope + human 摘要；真实输出见 `delivery-read.json`。

## 真实 CLI 输出（`delivery-read.json`）

- 定稿/提词稿/拍摄清单均 `exists=true`；待补镜头 2 条（提案 gap + 裁决 reshoot）。
- `ev_11112222`：参考 `available=true`，`0–2000ms`。
- `ev_22223333`：自有素材文件缺失 → `available=false`，`locatorKind=estimated`（来源 ASR estimated），`unavailableReason` 含“需重新绑定 workspaces/acc_f07_ev/media/own-2.mp4”。
- `ev_33334444`：参考失效 → `available=false`，保留“已下架参考 · 旧作者 · youtube · 观察于 2026-02-01”。

## 测试

- `packages/director/test/delivery.test.ts`（4）：`EvidenceResolver.locate` camelCase/跨账号 NOT_FOUND/ASR estimated 标注/失效中文 reason、参考段落与自有素材定位、素材缺失 rebind_path、交付四类+待补汇总+立项依据、旧单兼容、无证据说明。
- `packages/cli/test/delivery-read-handler.test.ts`：进程内 CLI 输出与缺参错误。
- 桌面 `DeliveryPanel` 由类型检查与构建覆盖（未跑 e2e:desktop）。

## 全量校验（本地实跑）

- `pnpm build` / `pnpm typecheck` / `pnpm lint`：通过
- `pnpm test`：973 用例全绿
- `pnpm test:coverage`：全绿，All files lines 83.77% / branches 75.70%
- 未运行 `e2e:desktop`（避免弹窗）。
