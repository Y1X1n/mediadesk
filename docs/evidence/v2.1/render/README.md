# S3-4 Render 基础证据

- `ffmpeg-version.json`：实测当前平台 ffmpeg/ffprobe 版本、字节数、SHA-256（由 `checkRenderResources` 生成；不含绝对路径）。
- `resources.json`：`pnpm render:resources` 生成清单的同 schema 副本（含 generated_at/platform_key/ffmpeg/ffprobe/package）；asarUnpack/extraResources 契约见 `packaging-contract.md`。
- `ffprobe-sample.json`：`lavfi` 合成 1080×1920/30fps H.264 + AAC 样本的 ffprobe JSON（样本文件不入库）。
- `packaging-contract.md`：打包与 GPL/许可风险说明。
- `render-tests.log`：测试命令、数量与结果（由实现生成）。
- `pipeline/`：S3-5 成片管线实测证据（真实 ffprobe JSON、响度、关键帧、manifest.used、滤镜链与失败语义），见 `pipeline/README.md`。
