# 剪映草稿导出（S3-6）证据

日期：2026-12-06；平台：Windows x64；分支 `feat/27-jianying-export`。

## 实现

- `packages/render/src/jianying/draft-locator.ts`：配置覆盖 > `JIANYING_DRAFT_DIR` > 平台默认（Windows `%LOCALAPPDATA%/JianyingPro/User Data/Projects/com.lveditor.draft`，macOS `~/Movies/JianyingPro/User Data/Projects/com.lveditor.draft`）；只读探测与枚举；缺失 → `MD_JIANYING_DIR_NOT_FOUND`。
- `packages/render/src/jianying/version.ts`：读取 `draft_content.json` 的 `version`/`app_version`；白名单来自 `config/jianying_versions.json`（示例 `config/jianying_versions.example.json`，默认 `enabled=false`）；未登记/检测失败 → `MD_JIANYING_VERSION_UNSUPPORTED`，`details.mp4_retained=true`，仅保留 MP4。
- `packages/render/src/jianying/exporter.ts`：先拷贝母版到新草稿目录，再原子改写 `draft_content.json`；写入主轨切片（source/target 时间轴，微秒）、字幕轨（`materials.texts`）、配图副轨（overlay）；目标已存在拒绝覆盖；目录必须位于草稿根内；失败删除半成品，母版只读。
- `packages/render/src/jianying/adapter.ts`：`JianyingAdapter` 提供 `detectVersion()`/`capabilities()`/`exportDraft()`；开关关闭或版本未登记时 `draftExport=false`，零草稿操作。
- 错误码：`MD_JIANYING_DIR_NOT_FOUND`、`MD_JIANYING_VERSION_UNSUPPORTED`、`MD_JIANYING_EXPORT_INVALID`（render 段后追加）。

## 白名单版本

`config/jianying_versions.example.json` 当前仅登记结构夹具版本 `5.9.0`（`app_version=5.9.0`），`enabled=false`。**未做真机剪映打开验收，不得宣称支持任何实际剪映版本**；用户开启并登记实测版本后才导出草稿。

## 结构夹具

`fixture-draft.json` 由真实 `buildDraftContent()` 对固定 manifest 生成，包含：

- `canvas_config` 1080×1920 / `9:16`；
- 3 段主轨：0–1200ms、1200–2500ms（含 `scale=1.2`）、2500–3700ms；
- 2 段字幕轨（第 1、3 段）；
- 1 段配图副轨（第 2 段，offset 200ms，600ms）；
- `materials.videos=4`、`materials.texts=2`、`mediadesk` 元数据。

测试 `packages/render/test/jianying.test.ts` 使用自构造最小 `draft_content.json` 母版，覆盖：白名单通过/未知版本拒绝/`app_version` 不符/缺版本、母版拷贝与结构断言（轨道数/时间轴/字幕/配图）、母版不变、目标已存在拒绝覆盖、路径越界拒绝、写入失败回滚半成品、目录定位优先级、开关关闭零导出。未提交任何真实剪映草稿。

## 检查

- `pnpm --filter @mediadesk/render test`：7 个文件 / 48 测试通过。
- `pnpm build`、`pnpm typecheck`、`pnpm lint`：通过。
- `pnpm test`：全仓通过。
- `pnpm test:coverage`：lines 83.87%、branches 75.39%（全局阈值 80/75 通过；`exporter.ts` lines 96.87%/branches 88.63%）。

## 修复轮（PR #72 blocking）

- 副轨越界：`overlay.offset_ms + duration_ms` 超出所属片段时长 → `MD_JIANYING_EXPORT_INVALID`（exit 1），`details` 含 `segment_index/segment_duration_ms/overlay_offset_ms/overlay_duration_ms/overflow_ms`，不创建半成品草稿。
- 边界测试：恰好到末尾（offset 400 + duration 600 = 段长 1000）合法；超出 1ms 拒绝。
- 草稿名：额外拒绝 Windows 保留名（CON/NUL/COM1/LPT9，含带扩展名）与尾随空格/句点。
- `jianyingCapabilities` 关闭/不支持时返回与 `JianyingAdapter.capabilities()` 一致的结构（不含 `version`）。

## 已知限制

- 未做真机剪映打开验收（人工项）；未登记真实剪映版本前默认关闭，未知版本只出 MP4。
- 仅生成已验证的最小草稿 schema（主轨/字幕/配图），不生成复杂特效/转场 JSON。
- 剪映许可/条款需用户自行确认；不实现绕过剪映授权的自动化。
