# ChatCut 核心剪辑链路 Phase 1（MediaDesk）

本目录记录转写驱动剪辑链路的实现范围、验证方式与已知边界。

## 能力

- 项目级时间线（SQLite 迁移 v13，`edit_timelines`，additive）：视频轨 + 音频轨，轨/片段模型可扩展多轨。
- 转写驱动剪辑：cue 开关/删除、选中文字局部删除，自动换算为保留区间（cut list）。
- 自动清理：`ffmpeg silencedetect` 去静音（阈值/最短静音/边距可配）+ 中英文口癖词表去填充词。
- 字幕：样式预设/字体/字号/颜色/描边/位置，生成 ASS 并烧录；导出与保留 cues 一致的 SRT。
- 渲染：trim/atrim + concat 重编码，H.264/AAC，默认 1080p，进度上报、可取消，输出到项目 `exports/`。
- MCP 工具：`get_edit_timeline`、`update_edit_timeline`、`auto_clean_transcript`、`render_timeline`。
- 前端：`剪辑与素材 → 转写剪辑` 标签页，含素材选择、cue 面板、清理参数、cut list、样式表单、预览与渲染入口。

## 界面流程

1. 在 `剪辑与素材` 选择项目，点击「导入媒体」，粘贴素材绝对路径导入。
2. 在「字幕时间轴」完成语音转写或手动录入 cues（也可通过 `media.saveSubtitles` 写入）。
3. 切到「转写剪辑」，选择主素材 → 「载入为剪辑源」。
4. 调整 cue 勾选/文字，设置去口癖与去静音参数，点「一键清理」。
5. 选择字幕样式预设并「保存字幕文本与样式」，按需导出 SRT。
6. 选择分辨率/预设，勾选「烧录字幕」，点「开始渲染」，完成后在页面预览并「打开所在位置」。

截图：

- `ui-transcript-clean.png`：源素材预览、清理前后时长、清理参数、cue 开关/文本。
- `ui-render-cutlist.png`：渲染结果视频、输出路径、保留区间（cut list）。
- `rendered-subtitle-frame.png`：渲染输出中烧录的 ASS 字幕帧（黄色加粗、黑描边）。

## 验证

```bash
# 前端类型检查 + 构建
cd frontend && pnpm typecheck && pnpm build

# Go 静态检查与全量测试（ffmpeg/ffprobe 在 PATH 时包含真实渲染冒烟）
go vet ./...
go test ./...
```

- `internal/edit`：区间合并/切分、口癖匹配（中英文边界）、静音解析、ASS/SRT 转义、cut list 边界、字幕时间重映射；另覆盖重叠区间分项统计、口癖重算/清空词表恢复、零时长素材轨、终端渲染任务取消、零描边/阴影/边距样式。
- `internal/api`：timeline API 全流程、项目媒体 Range 服务、迁移 v13；`TestChatCutSmokeWithFFmpeg` 用 `testsrc2 + sine` 生成 8s 带静音视频，清理后渲染 5.43s MP4，校验 H.264/AAC、可解码、时长变短、烧录字幕与 SRT 一致。
- `internal/mcp`：四个工具经 Bearer auth 的 tools/list、tools/call 实测。
- `internal/store`：旧库（模拟 v12）重开后自动补 v13 表且既有设置不丢。

## 已知限制（Phase 1）

- cut list 以单一主素材为源；多轨表结构已预留，但多轨合成/画中画/转场不在本期。
- 系统文件选择器未接入：导入使用绝对路径文本输入。
- 口癖匹配为字面/英文词边界匹配；`那个`/`这个` 后接中文时不删除以避免误伤（`那个内容`），词表可按项目调整。
- 字幕时间在 cue 内按字符比例映射；无词级时间戳时局部删词的切点精度受 cue 边界限制。
- 烧录字幕依赖 ffmpeg 的 libass 与系统 CJK 字体；字体留空时 Windows 用微软雅黑、macOS 用 PingFang SC，可用 `MEDIADESK_SUBTITLE_FONT` 覆盖。
- MCP `render_timeline` 同步等待渲染完成（最长 30 分钟），前端走后台任务 + 轮询/事件。

## Phase 2 建议

- 词级时间戳（Whisper word timestamps）驱动的精确局部删词与文本重排。
- 多素材/多轨剪辑与音轨独立编辑、B-roll/画中画、转场。
- 原生文件选择器与拖拽导入；波形/时间轴可视化与拖拽裁剪。
- 渲染队列持久化、后台并行与失败重试；硬件编码（VideoToolbox/NVENC）。
- 字幕逐句样式编辑、双语字幕与字体可用性探测。
