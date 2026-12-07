# V3-F07 可交付与可追溯：事实定位与失效提示

- 依据：Issue #87；`docs/PRD_v3.0.md` §3 F07；`docs/DEV_SPEC_v3.0.md` §5。
- 实现：`packages/director/src/evidence.ts`、`packages/director/src/delivery.ts`；CLI `mdesk sheet delivery`；桌面定稿页「查看立项依据」。

## 交付视图

- 输出：`buildSheetDelivery` → 定稿 `script_final.md`、提词稿、拍摄清单（存在性 + 相对路径），待补镜头（提案 gaps + 逐条裁决 reshoot_list 汇总去重）。
- 立项依据：提案/裁决 ID、角度/参考 ID、当前参考说明、裁决结论与主编确认事实。
- 旧单兼容：缺 F05/F06 字段仍可打开；交付物缺失与“旧单未登记”在 notes 明示，不报错。

## 事实定位接口

- 存储：`public_pool/director/evidence/<account>/<ev>.json`（evidence_link + 来源说明快照，账号路径隔离）。
- 查询：`resolveEvidenceLink(root,{accountId,evidenceId})` →
  `{source_kind,source_id,start_ms,end_ms,quote,shot_note,locator_kind,estimated,available,reason,source_description,rebind_path}`。
- 参考作品：读取 `public_pool/radar/references/items/<ref>.json`；失效时 `available=false, reason=reference_missing`，保留来源说明（标题/作者/来源/观察时间/URL）。
- 自有素材：读取素材记录/绑定文件；文件缺失时 `reason=media_file_missing` 并给出 `rebind_path`；无绑定文件时 `media_missing`。
- 估算定位：`locator_kind=estimated` → `estimated=true`，notes/UI 明确“不得当作精确时间”。
- 跨账号：evidence/reference/material 读取均按 account 过滤，其他账号返回 `evidence_missing`。

## 桌面与 CLI

- 桌面 `ScriptVersionPanel` 新增 `delivery-basis-button`「查看立项依据」；展示交付物、待补镜头、事实定位（失效/重绑提示/估算标注）与立项依据。
- CLI：`mdesk sheet delivery --account <id> --sheet <id>`，JSON 输出 `buildSheetDelivery`，人类摘要含缺失/失效/估算说明。

## 测试

- `packages/director/test/delivery.test.ts`（3）：参考段落/自有素材定位、估算标注、参考失效保留说明、素材缺失 rebind_path、跨账号 evidence_missing、交付四类+待补汇总+立项依据、旧单兼容、无证据说明。
- `packages/cli/test/sheet-delivery-handler.test.ts`：进程内 CLI 输出与缺参错误。
- 桌面 `ScriptVersionPanel` 接线由现有组件构建/类型检查覆盖（未跑 e2e:desktop）。

## 全量校验（本地实跑）

- `pnpm build` / `pnpm typecheck` / `pnpm lint`：通过
- `pnpm test`：973 用例全绿
- `pnpm test:coverage`：全绿，All files lines 83.77% / branches 75.70%
- 未运行 `e2e:desktop`（避免弹窗）。
