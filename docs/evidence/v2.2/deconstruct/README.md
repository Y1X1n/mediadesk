# V22-DEC1 视频拆解证据

- 日期：2026-12-06
- 环境：Windows 本机，MEDIADESK_OFFLINE=1；ASR 逐字稿来自 asr.json，分析使用注入式离线 fake，无真实网络/LLM
- 命令：`pnpm build` / `pnpm typecheck` / `pnpm lint` / `pnpm test` / `pnpm test:coverage`（全部 exit 0）
- 测试：56 files / 478 tests（core 252 / deconstruct 7 / pi-extension 7 / cli 58 等）；全仓 lines 82.89% / branches 75.23%（阈值 80/75 未降）；`packages/deconstruct/src` lines 88.32% / branches 85.71%
- 样本：`deconstruct-report.sample.json`（由 CLI fixture 生成；逐字稿/钩子/结构/情绪/转化/复用建议）

## W4（部分）验收对照

- 自有/授权文件：通过 asr.json（FFmpeg 抽音 + #22 ASR 产物）或调用方提供的授权导出段（`buildProvidedSource`）进入拆解；逐字稿含分段/字数/时长。
- 链接：仅接受官方 API 可取/用户导出；CLI `--url` 直接 `MD_DECONSTRUCT_SOURCE_UNAVAILABLE`（exit 4），明确提示上传自有/授权文件或导出，**不抓取**。
- 评论：仅 `official_api`/`user_export` 且 `authorized=true`；其他来源 `MD_DECONSTRUCT_INVALID`；无评论时 `pain_points=[]`（schema 拒绝无评论却编造痛点）。
- 报告：`deconstruct_report` Zod 严格校验（逐字稿拼接一致、时间不越界/不重叠、结构/钩子在 duration 内）；写 `deconstruct_report.json`，不写 sheet。
- 缓存：`sha256(deconstruct + accountId + sheetId + source_hash + params_version)`；命中 `cache_hit=true` 且不重跑引擎；跨账号/换 sheet 不命中。
- 积分：接口注入，成功 commit、失败 rollback；未注入不计费。
- 失败：引擎失败不写半成品、旧报告保留；缺失/损坏报告统一 `MD_DECONSTRUCT_REPORT_INVALID`。
- 工具：pi `mdesk_deconstruct_submit` 校验账号/sheet/授权评论（重复 id、空文本拒绝），不抓取。

## 偏差

1. #24 字幕未合入 main：本 Issue 直接用 ASR segments 接口；#24 合并后可在 service 层接入 `packages/subtitle` 断句（契约已留 `transcript.segments`）。
2. LLM 用注入式 fake；真实 provider 未接入（与 #18 一致，后续统一接线）。
3. 3 版新稿/评分/UI 属 DEC2（#43/#45），不在本 Issue。
4. 评论痛点按评论原文聚合（截断 80 字），不做语义聚类/伪造。
