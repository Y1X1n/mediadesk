# V22-PUB3 导出包与小红书/视频号兜底：验收证据

- 依据：Issue #51；`docs/DEV_SPEC_v2.2.md` §7；ADR-0011。
- 实现：`packages/publisher/src/export.ts`、`packages/publisher/src/adapters.ts`。

## 导出包

- 输出：`workspaces/{account_id}/exports/{task_id}/`（`exportPackage({root})`，经 `resolveAccountPath` 路径守卫）；旧 `baseDir` 入口保留 `export-{task_id}/` 兼容。
- 结构：`manifest.json`、`video.mp4`、`cover-16x9.png`、`cover-3x4.png`、`content.json`、`title.txt`、`description.txt`、`tags.json`、`platforms/{platform}.json`、`README.md`、`checksums.sha256`。
- 完整性校验（`validateExportPackage`）：文件存在、PNG IHDR 尺寸（16:9=1920×1080、3:4=1080×1440）、manifest JSON schema（zod strict）、媒体 SHA-256 校验和一致。
- README 写明平台人工发布步骤、限制与失败排查；不含密钥、不调用平台 API。

## 小红书/视频号人工兜底

- `isManualOnlyPlatform` / `MANUAL_ONLY_PLATFORMS`；`createFixtureAdapter(...).publish` 返回 `MD_PUBLISH_MANUAL_ONLY`。
- `prepare` 警告与 README、`platforms/{platform}.json` 均标记“无公开个人发布 API，请人工上传”，不声称可自动发布。

## 测试

- `packages/publisher/test/export.test.ts`（5）：账号 exports 路径/包结构/双封面尺寸、尺寸不符与缺视频拒绝、缺文件/损坏 manifest 校验、跨账号隔离、小红书/视频号 manual-only 标记。
- `packages/publisher/test/publisher.test.ts` / `extra.test.ts`：原队列/导出回归更新为合法 PNG 封面。

## 全量校验（本地实跑）

- `pnpm build` / `pnpm typecheck` / `pnpm lint`：通过
- `pnpm test`：955 用例全绿
- `pnpm test:coverage`：全绿，All files lines 83.93% / branches 75.74%

## 已知限制

- 本机无平台凭据，导出包为离线文件生成；实机由用户人工上传。
- 视频尺寸/编码不在本包解码校验范围内（由上游渲染规格保证）；封面尺寸与 PNG 头部强校验。
