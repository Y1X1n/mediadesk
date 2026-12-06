# S4-2 打包、资源与 safeStorage、首启向导证据（Issue #30）

- 日期：2026-12-06
- 环境：Windows 11 本机；electron 45.6.1；electron-builder 26.18.0；**未签名内部包**。
- 依据：`docs/DEV_SPEC_v2.1.md` §9；ADR-0010。

## 安装包（实测，非伪造）

| 项 | 值 |
| :--- | :--- |
| 安装包 | `MediaDesk-0.1.0-setup.exe`（NSIS x64） |
| 大小 | 161,488,323 B（约 154 MiB） |
| SHA-256 | `0740b533022dd0a50d65d4c111758299e4c96823adaa9215d81476272b3ffbb3` |
| 未打包目录 | `win-unpacked/` 538,134,568 B（约 513 MiB） |
| 签名 | 未签名；SmartScreen 提示需写入发布说明 |

- 复现命令（工作树根）：
  ```bash
  pnpm render:resources
  pnpm --filter @mediadesk/desktop build
  cd packages/desktop
  NODE_OPTIONS=--use-system-ca npx electron-builder --win nsis --x64
  ```
- 本机首次 `electron-builder` 因 TLS 证书失败，`NODE_OPTIONS=--use-system-ca` 后成功；Windows 偶发 `EBUSY app.asar` 需换新输出目录重试（已如实记录，非代码问题）。
- NSIS 配置：`oneClick=false`、`perMachine=false`、`allowToChangeInstallationDirectory=true`、桌面/开始菜单快捷方式、`deleteAppDataOnUninstall=false`（卸载不删用户工作区）。

## 资源（`asarUnpack` + `extraResources`）

- `resources/bin/win32-x64/ffmpeg.exe`：82,797,568 B，`6.1.1-essentials_build-www.gyan.dev`，SHA-256 `04e1307…ad00`，GPL-3.0-or-later。
- `resources/bin/win32-x64/ffprobe.exe`：63,059,968 B，`4.0.2`，SHA-256 `4303ec8…98d5`。
- `resources/asr-sidecar/README.md`：占位（#23 本地 sidecar 未合入；不伪造可执行脚本，doctor 缺失时告警）。
- asar 内仅 `dist/main|preload|renderer` 与运行依赖（`@mediadesk/core/credits/deconstruct/materials/radar`、react、zod）；**不含**模型/素材/用户数据/密钥。

## safeStorage（`secure.ts`，仅 main）

- 异步 `isAsyncEncryptionAvailable/encryptStringAsync/decryptStringAsync`；密文落 `~/.mediadesk/secure/secrets.json`。
- 单测（注入 mock 后端）：`set/get` 往返正确；`secrets.json` 与 entries 均**不含明文**；环境变量优先不读盘；`basic_text` 返回 `insecure=true` 告警；不可用拒绝保存（`MD_CFG_INVALID`）；损坏文件稳定错误码。
- 桌面 IPC：`secure:status/set/remove`；值只写 main，renderer 仅看到条目名。

## 首启向导（`OnboardingModal` + `OnboardingStore`）

- 步骤：根目录 / 首个账号 / providers / ASR 模式 / 云上传同意 / 合规确认。
- **合规确认与云上传同意不默认勾选**；未勾选合规「完成设置」按钮禁用；云 ASR 未同意不可完成。
- 可跳过（记录 `skipped`，不伪造同意）；可重入（顶栏「设置向导」再次打开）。
- 关于页展示版本与许可（FFmpeg GPL、Electron MIT、剪映可选）。
- E2E：`e2e:desktop` 11 passed（新增首启向导用例；其余用例在 fixture 下默认视为已完成，避免遮挡）。

## 诊断

- `diagnostics:export` → `~/.mediadesk/diagnostics/{ts}.json`：版本/平台/工作区根（`~` 脱敏）/safeStorage/FFmpeg；日志经 `redactText`，**无密钥**（单测断言 `sk-*`/`Bearer`/家目录均不出现）。

## 测试

- 全量：`pnpm build && pnpm typecheck && pnpm lint && pnpm test && pnpm test:coverage`（见 PR 记录）。
- desktop 49 tests（新增 7：safeStorage 往返/明文/后端告警、向导状态/跳过/损坏、诊断脱敏）。
- 安装/启动/卸载：本机 `--dir` 产物与 NSIS 安装包已生成；**实机安装/卸载点击验收未在本会话执行**（需交互式 GUI），列为待人工确认项。
