# V22-PUB3 导出包与人工发布兜底：验收证据

- 依据：Issue #51；`docs/PRD_v2.2.md` §4；`docs/DEV_SPEC_v2.2.md` §7；ADR-0011。
- 实现：`packages/publisher/src/capabilities.ts`（能力矩阵）、`export-service.ts`（导出编排/幂等/标题校验）、`manual.ts`（人工完成回填）；桌面 `PublishPanel.tsx` + `main/publish.ts`。

## 平台能力矩阵（`publishCapabilityMatrix`）

| 平台 | publish | export_only | 可直发 | 资质 | OAuth | 标题上限 |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| 抖音 | export_package（默认） | 是 | 否 | 需企业资质 | 需 OAuth | 30 |
| 小红书 | export_package | 是 | **否** | 需资质 | — | 20 |
| 视频号 | export_package | 是 | **否** | — | — | 16 |
| B 站 | export_package（默认） | 是 | 否 | 需企业资质 | 需 OAuth | 80 |
| YouTube | official_api | 否 | 是 | — | 需 OAuth | 100 |
| X | official_api | 否 | 是 | — | 需 OAuth | 280 |

- UI 仅对 `can_direct_publish=true` 渲染直发按钮（当前 PUB2 适配器独立接线；导出-only 平台绝不显示可点直发）。

## 导出编排（`exportTask`）

- 输出 `workspaces/{account}/exports/{task_id}/`（path-guard）；包含 `manifest.json`、`video.mp4`、`cover-16x9.png`、`cover-3x4.png`、`content.json`、`title.txt`、`description.txt`、`tags.json`、`README.md`、`checksums.sha256`。
- **幂等**：同 `task_id` 已存在完整导出包 → 校验后直接返回（`reused=true`），不覆盖旧包（人工改 README 保留）。
- **拒绝**：标题超平台上限 → `MD_PUBLISH_TITLE_LIMIT`（中文含上限/当前字数）；缺视频/缺 16:9/3:4 封面 → `MD_PUBLISH_MEDIA_MISSING`（中文指出字段）。
- **校验和**：`checksums.sha256` 逐文件 sha256（video + 双封面）；`validateExportPackage` 复核文件存在/封面尺寸/校验和一致。
- **无密钥**：导出包不含 AppSecret/token（测试断言 manifest 文本无 `secret|token`）。

## 人工完成回填（`markManualCompleted`）

- 独立文件 `~/.mediadesk/publish/manual-completion.json`（schema v1），与 `PublishQueue.status` 分离，不改状态机。
- 重复标记幂等：返回既有记录，`completed_at` 不刷新。
- 桌面按钮“标记人工完成”；列表标注“人工完成”。

## 桌面与 IPC

- `PublishPanel`：平台能力表（官方/仅导出/不可用、资质/OAuth/标题上限）、任务列表（状态、导出就绪、失败原因）、生成导出包、复制文案、打开目录、标记人工完成；空态/错误提示；中文标签；键盘可达（button/表格原生）。
- IPC：`mdesk:publish:capabilities|list|export|manual-complete|export-text|reveal`；zod strict（`publishTaskInputSchema` 仅 `pt_xxxxxxxx`；`publishManualCompleteSchema` 加 ≤500 备注，拒绝路径/密钥/多余字段）；`reveal` 仅打开 main 生成的导出目录。

## 证据（真实 ffmpeg 媒体）

- `manifest.json`：真实生成的导出清单（小红书 export_only、双封面尺寸、checksums）。
- `checksums.sha256`：逐文件 sha256（video.mp4 2320 B / cover-16x9.png 8786 B / cover-3x4.png 7697 B）。
- 媒体由 `ffmpeg-static` 生成 1 秒真实 mp4 与 1920×1080 / 1080×1440 PNG（非空文件）。

## 测试

- `packages/publisher/test/export-service.test.ts`（4）：能力矩阵、真实 ffmpeg 导出包结构/校验和/无密钥、幂等复用不覆盖、标题超限/缺封面/缺视频拒绝、人工完成幂等且不改队列状态。
- `packages/desktop/test/publish.test.ts`（3）：能力矩阵 DTO、任务列表/导出/回填/导出文案、标题超限拒绝。
- `packages/desktop/test/ipc.test.ts`：发布入参拒绝路径/密钥/多余字段。

## 验证（本地实跑）

- `pnpm build` / `pnpm typecheck` / `pnpm lint`：通过
- `pnpm --filter @mediadesk/publisher --filter @mediadesk/desktop test`：全绿（publisher 36 / desktop 87）
- `pnpm test`：977 用例全绿
- `pnpm test:coverage`：全绿，All files lines 83.79% / branches 75.99%
- 未运行 `e2e:desktop`。

## 已知限制

- 未做官方直发（PUB2 已合并，另路）；本任务只导出包 + 人工兜底。
- 打开目录依赖 `shell.openPath`；无桌面环境时返回 `opened=false`，提示手动前往。
