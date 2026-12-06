# 图像降级与本地封面模板（V23-5）证据

日期：2026-12-06；平台：Windows x64；分支 `feat/image-fallback`。

## 交付

- `packages/cover/`
  - `template.ts`：确定性 SVG 模板，三种预设：
    - 公众号头图 `wechat_head` **2350×1000（2.35:1）**；
    - 视频竖封面 `video_vertical` **1080×1440（3:4）**；
    - 横封面 `video_horizontal` 1920×1080（16:9）。
    - 标题自动换行（CJK 按字、ASCII 词不拆）、字号自适应（下限 28 px @1080 宽）、最多 2 行，到下限仍溢出则截断并标 `truncated:true`；安全边距 6%；系统字体栈（微软雅黑/苹方/思源黑体），无外链字体/图片/脚本。
  - `rasterize.ts`：SVG 必落盘；PNG 由 ffmpeg `drawtext/drawbox` + 系统中文字体渲染（注入 `rasterizer` 可替换），缺 ffmpeg/字体 → `MD_COVER_TEMPLATE_INVALID`，不静默出空白。
  - `channel.ts`：OpenAI 兼容图像通道 `POST {baseUrl}/images/generations`，仅从 `task_routing.image_generation` 指向的 `api_key` 通道读取；关闭/缺路由/缺 key → `MD_IMAGE_CHANNEL_DISABLED`；请求失败 → `MD_IMAGE_GENERATION_FAILED`，均标注 `fallback: template`。
  - `service.ts`：`createCover()` 降级链 `generated → template`，UI DTO 字段 `coverSource: 'template' | 'generated'` 与 `fallbackReason`（`missing_route`/`missing_key`/`disabled`/`generation_failed`）。
- 错误码：`MD_IMAGE_CHANNEL_DISABLED`(1)、`MD_IMAGE_GENERATION_FAILED`(6)、`MD_COVER_TEMPLATE_INVALID`(1)。

## 真实产物（本机 ffmpeg 6.1.1 + 微软雅黑）

- `wechat_head.png`：PNG IHDR 实测 **2350×1000**，51,732 B。
- `video_vertical.png`：PNG IHDR 实测 **1080×1440**，36,059 B。
- 对应 `*.svg` 与 `dto.json`（`coverSource: "template"`、`fallbackReason: "missing_route"`）同目录；截图即真实渲染结果（标题/角标/装饰带/双色背景）。

## 测试（全离线）

`packages/cover/test/`：

- `template.test.ts`（8）：三预设尺寸/比例、确定性、无外链/脚本/字体、长标题缩字号 ≤2 行、超长截断标 `truncated`、行宽不超安全边距、字符权重与换行、非法输入稳定错误、XML 转义。
- `channel.test.ts`（9）：无路由/关闭/无 key 不可用、可用时只保留变量名、禁用/失败错误码、b64_json 解析、`coverSource` 回退与生成标注、`allowGenerated=false` 零请求、SVG 落盘、默认 ffmpeg 渲染真实 2.35:1 与 3:4 PNG（IHDR 断言）。
- `rasterize.test.ts`（4）：平台字体候选、缺 ffmpeg/缺字体报错、渲染器异常包装且 SVG 已落盘。

## 检查

- `pnpm --filter @mediadesk/cover test`：3 文件 / 21 测试通过。
- `pnpm build`、`pnpm typecheck`、`pnpm lint`：通过。
- `pnpm test`：全仓通过。
- `pnpm test:coverage`：lines 83.3%、branches 75.4%（阈值 80/75）；`cover` 各文件 lines 87.75–100%、branches 78.94–100%。

## 已知限制

- PNG 渲染依赖系统 ffmpeg 与中文字体；纯 SVG 不依赖字体文件，可直接用于公众号/前端。
- 图像通道仅实现 OpenAI 兼容 `images/generations` 的最小子集；未接真实通道（默认关闭），未做风格库。
- 公众号画布（#46）与发布双封面的 UI 接线在对应 PR 完成；本 PR 提供统一入口 `createCover()`。
