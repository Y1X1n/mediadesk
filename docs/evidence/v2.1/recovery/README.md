# S4-3 崩溃恢复、诊断包与 License 占位：验收证据

- 依据：Issue #31；`docs/PRD_v2.1.md` §S4；`docs/DEV_SPEC_v2.1.md` 诊断/崩溃章节。
- 实现：
  - `packages/desktop/src/main/crash.ts`（崩溃捕获与最近记录读取）
  - `packages/desktop/src/main/diagnostics-bundle.ts`（诊断包 + 日志保留/清理）
  - `packages/core/src/license.ts`（License 接口占位）
  - `packages/desktop/src/main/tasks.ts`（启动恢复统计）

## 崩溃捕获

- 覆盖 `app.on('render-process-gone')`、`app.on('child-process-gone')`、`process.on('uncaughtException')`、`process.on('unhandledRejection')`。
- 写 `~/.mediadesk/logs/crash-<ts>.jsonl`：`message`/`stack`/`details` 全部经 `redactText`（`sk-*`→`sk-***`、`Bearer *`→`Bearer ***`、家目录→`~`）；**不落原始异常对象、不云端上报**。
- 启动读取最近一次崩溃（`readLatestCrash`），桌面任务面板顶部提示“上次异常退出”；崩溃记录写入失败不影响主流程。

## 任务恢复可见

- `TaskQueue` 启动扫描保持原语义：running 无心跳 → `failed` + `MD_TASK_INTERRUPTED`（不自动重烧）；queued 保留；损坏文件跳过。
- 新增 `recoverySummary()` 返回 `{failedFromRunning, queuedKept, at}`；`mdesk:tasks:list` 返回 `recovery` 字段。
- 桌面任务面板：`recovery-summary` 显示“running 标记失败 N 条（需重试）· queued 保留 M 条”；`recovered` 日志的任务显示“已恢复”徽标。

## 诊断包（`writeDiagnosticsBundle`）

- 输出 `~/.mediadesk/diagnostics/{ts}/`：`manifest.json`（文件清单 + 逐文件 sha256 + 字节数）、`diagnostics.json`（脱敏）、`doctor.json`（真实 doctor 输出）、`logs/`（最近 3 个脱敏日志）。
- 日志按行 `redactText` 后再落盘；不含密钥/音频/成片/正文（测试断言）。
- IPC `mdesk:diagnostics:bundle`；桌面设置向导新增“生成诊断包”按钮。
- 真实样例：`bundle-sample/manifest.json`（3 文件，sha256 与字节数均为真实计算结果）、`diagnostics.json`、`logs/t_12345678.jsonl`。

## 日志保留/清理

- `mdesk:logs:list`：文件名/大小/时间（倒序）。
- `mdesk:logs:clean`：只删除 `logs/` 下 mtime 超过 14 天的文件；**最近 5 个任务日志始终保留**；返回 `{removed, kept}`。
- 桌面设置向导“清理过期日志”按钮；不做全局轮转/统一日志系统。

## License 占位

- `packages/core/src/license.ts`：`LicenseProvider`（`getStatus`/`hasFeature`）、`NullLicenseProvider`（恒未启用、无网络）、`LICENSE_FEATURE_FLAGS`（全部默认 false）。
- 桌面“版本与许可”显示 `License：未启用（接口预留）`；**无订阅/支付/发票/退款/联网校验**。

## 测试

- `packages/desktop/test/recovery.test.ts`（6）：License 占位（未启用/能力位 false/无网络字段）、崩溃脱敏（sk/Bearer/家目录）与最近记录、诊断包目录结构与逐文件 sha256、密钥不入包、日志 list 大小/时间、清理只删 >14 天且保留最近 5 个。
- `packages/desktop/test/tasks.test.ts`：新增 `recoverySummary` 计数断言（failedFromRunning=1 / queuedKept=1）。
- 崩溃模拟为直接调用 handler/函数，未杀真实进程。

## 全量校验（本地实跑）

- `pnpm build` / `pnpm typecheck` / `pnpm lint`：通过
- `pnpm test`：985 用例全绿
- `pnpm test:coverage`：全绿，All files lines 83.40% / branches 75.53%
- 未运行 `e2e:desktop`（避免弹窗）。

## 无法在本机验证

- 真实渲染/子进程崩溃（需实际杀进程或 GPU 崩溃），仅以 handler 单测覆盖写入与脱敏。
- Windows 安装态下的崩溃日志落盘路径与 `app.getPath` 差异；本机以注入 `appDir` 验证。
