# Render 资源打包契约（S3-4）

构建命令：`pnpm render:resources`（root `build` 会先执行）。

## 目录约定

- 构建期从 `ffmpeg-static@5.3.0` / `ffprobe-static@3.1.0` 复制当前平台二进制到：
  `resources/bin/{platform}-{arch}/ffmpeg[.exe]`、`ffprobe[.exe]`。
- 同时生成 `resources/bin/{platform}-{arch}/render-resources.json`，记录 `version`、`version_line`、`bytes`、`sha256`、`license`、`package`。
- 运行期查找顺序：显式 `MEDIADESK_FFMPEG_PATH` / `MEDIADESK_FFPROBE_PATH` → `resources/bin/{platform}-{arch}` → 开发依赖 `ffmpeg-static`/`ffprobe-static` → `PATH`。
- 二进制与 `resources/bin/` 不提交；仅在构建/打包阶段生成。

## electron-builder 契约

```yaml
asarUnpack:
  - resources/bin/**
extraResources:
  - from: resources/bin
    to: bin
```

打包器需把 `resources/bin` 放到应用 `resources/bin`，运行时 `process.resourcesPath/bin/{platform}-{arch}` 可见。构建脚本会验证源二进制存在、可执行、版本可读和 SHA-256 可计算；缺任一项即失败，不生成伪造资源。

## 许可风险

- `ffmpeg-static@5.3.0` 为 **GPL-3.0-or-later**，内部使用不等于可闭源商业分发；商用发布前必须法务确认 GPL 义务，或切换 LGPL 构建/用户系统 FFmpeg。
- `ffprobe-static@3.1.0` 是包版本，实际内含 `ffprobe 4.0.2`（2026-12-06 实测）；诊断 JSON 的 `version` 记录二进制实际版本，`package` 记录包版本，两者不一致属预期，不得混写。npm 元数据为 MIT，但其包含的 FFmpeg 构建许可需按构建复核；诊断不记录二进制绝对路径。
