# ADR-0007：FFmpeg 成片与可选剪映草稿导出

- 状态：Accepted
- 日期：2026-12-05
- 相关：`docs/DEV_SPEC_v2.1.md` §3；`docs/PRD_v2.1.md` §5.4；Issue 组 `render`

## 背景

v2.1 需要确定性的自动剪辑：切片、转场、缩放、贴图、字幕烧录、BGM、响度归一。项目边界明确：不自研视频渲染器；FFmpeg 负责成片，剪映草稿导出仅为可选增强，且剪映草稿 JSON 随版本变化。

核验（2026-12-05）：

- `ffmpeg-static@5.3.0`：npm tarball `48,195 B`，FFmpeg `6.1.1`，支持 macOS x64/arm64、Linux x86/x64/arm/arm64、Windows x86/x64；**license `GPL-3.0-or-later`**。二进制不在 tarball 内，由 `install.js` 下载。
- `ffprobe-static@3.1.0`：npm 元数据 license `MIT`，`dist.unpackedSize=351,499,535 B`（含多平台构建）；其内含 FFmpeg 构建，实际许可需按构建复核。
- `@ffmpeg-installer/ffmpeg@1.1.0`：LGPL-2.1，平台包为 FFmpeg 4.1.x（较旧）。

## 决策

1. `packages/render` 封装 FFmpeg/ffprobe；输入 `render_manifest.json`，输出 `final.mp4` + 证据。
2. 内部 Sprint 2–4 采用 `ffmpeg-static@5.3.0`（FFmpeg 6.1.1）保证可复现；**接受 GPL-3.0-or-later 风险仅限内部使用**。
3. 成片规格：9:16、1080×1920、30fps、H.264 `yuv420p`、CRF 18–23、AAC 192kbps/48kHz 立体声、`loudnorm I=-14:TP=-1.5:LRA=11`；ffprobe 断言分辨率/帧率/编码/音频/时长（±200ms）。
4. 渲染命令使用参数数组 + `spawn`，禁止 shell；二进制构建期复制到 `resources/bin`，`asarUnpack`/`extraResources` 打包；自检记录版本/SHA-256/字节数。
5. 剪映导出为可选：`detectVersion` + 版本白名单；未登记/不匹配 → **不导出草稿，只出 MP4**，明确 `MD_JY_VERSION_UNSUPPORTED`。不承诺未知版本，不改用户母版。
6. **商用分发前**必须法务确认 GPL 义务；可选替代：LGPL `@ffmpeg-installer/ffmpeg@1.1.0`、用户系统 FFmpeg、或取得商业许可的构建。不得把"内部可用"解释为"可闭源商业分发"。

## 后果

- 正面：确定性渲染、可离线验收、许可与版本风险显式；剪映失败不阻断成片。
- 负面：GPL 合规成本；FFmpeg 6.1.1 与 LGPL 替代 4.1.x 行为差异需回归；安装包体积增加（二进制需实测记录，不在规范中臆造）。
- 风险：滤镜/字体/字幕路径在 Windows 中文路径下的转义；剪映版本升级；BGM 版权需用户自有/授权。

## 备选方案

| 方案 | 结论 | 原因 |
| :--- | :--- | :--- |
| 自研渲染器 | 拒绝 | 违反 PRD 边界，成本/风险极高 |
| `@ffmpeg-installer/ffmpeg` LGPL | 备选 | 许可更友好但 FFmpeg 4.1.x 较旧；商用可切换 |
| 用户系统 FFmpeg | 备选 | 零打包但不可复现；需自检/路径配置 |
| 剪映草稿为唯一输出 | 拒绝 | 版本脆弱、无法保证可发布 MP4 |

## 证据

- npm registry：`ffmpeg-static@5.3.0`（license/GPL、tarball 48,195 B）、`ffprobe-static@3.1.0`（unpackedSize 351,499,535 B）、`@ffmpeg-installer/ffmpeg@1.1.0`（LGPL-2.1）。
- `ffmpeg-static` README：FFmpeg 6.1.1、平台列表、二进制来源。
- `docs/DEV_SPEC_v2.1.md` §3、`docs/PRD_v2.1.md` §5.4/§10。