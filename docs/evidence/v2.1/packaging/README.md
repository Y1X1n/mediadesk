# S4-2 打包、资源与 safeStorage、首启向导证据（Issue #30）

- 日期：2026-12-06（修复轮次）
- 环境：Windows 11 本机；electron 45.6.1；electron-builder 26.18.0；**未签名内部包**。
- 依据：`docs/DEV_SPEC_v2.1.md` §9；ADR-0010。

## 结论（如实标注）

- **本次产出真实安装包并计算哈希**；**未执行安装/启动/卸载的人工点击验收**（需交互式 GUI，本会话未做）。安装验收列为待人工确认项，本文不作"已安装成功"陈述。

## 安装包（本次实测产物，非伪造）

| 项 | 值 |
| :--- | :--- |
| 安装包 | `MediaDesk-0.1.0-setup.exe`（NSIS x64，oneClick=false） |
| 大小 | **161,405,087 B**（约 153.9 MiB） |
| SHA-256 | **`09be1deff5ddf129a302eb41b3d77aff2e4a2a09a7e259ee5724873821aa5fee`** |
| 未打包目录 | `win-unpacked/` **537,916,823 B**（约 513.0 MiB） |
| 签名 | 未签名；SmartScreen 提示需写入发布说明 |

- 复现命令（**必须指定仓库盘以外的输出目录**，否则 Windows 可能 `EBUSY default_app.asar`）：

  ```bash
  pnpm render:resources
  pnpm --filter @mediadesk/desktop build
  cd packages/desktop
  OUT="$(cygpath -w "$TEMP/mdesk-release")"
  NODE_OPTIONS=--use-system-ca npx electron-builder --win nsis --x64 -c.directories.output="$OUT"
  ```

- 本机首次 `electron-builder` 因 TLS 证书失败，`NODE_OPTIONS=--use-system-ca` 后成功；Windows 偶发 `EBUSY app.asar` 需换新输出目录重试（已如实记录，非代码问题）。
- NSIS 配置：`oneClick=false`、`perMachine=false`、`allowToChangeInstallationDirectory=true`、桌面/开始菜单快捷方式、`deleteAppDataOnUninstall=false`（卸载不删用户工作区）。
- **待人工验收**：双击安装 → 启动 → 卸载，确认快捷方式、卸载不删 `~/.mediadesk` 工作区；本会话未执行。

## 资源（`asarUnpack` + `extraResources`）

- `resources/bin/win32-x64/ffmpeg.exe`：82,797,568 B，`6.1.1-essentials_build-www.gyan.dev`，SHA-256 `04e1307997530f9cf2fe35cba2ca7e8875ca91da02f89d6c7243df819c94ad00`，GPL-3.0-or-later。
- `resources/bin/win32-x64/ffprobe.exe`：63,059,968 B，`4.0.2`，SHA-256 `4303ec85855340689b1f8aa5d9c1dc06ef3e3090682de3034edc3fca2b0798d5`。
- **ASR 走云端 API（DeepSeek / OpenAI 兼容 Whisper），无本地 sidecar**：本地 faster-whisper 方案已取消，`resources/asr-sidecar` 占位与打包引用已移除。
- asar 内仅 `dist/main|preload|renderer` 与运行依赖（`@mediadesk/core/credits/deconstruct/materials/radar`、react、zod）；**不含**模型/素材/用户数据/密钥。

## safeStorage（`secure.ts` + `safe-storage-backend.ts`，仅 main）

- 异步 `isAsyncEncryptionAvailable/encryptStringAsync/decryptStringAsync`；密文落 `~/.mediadesk/secure/secrets.json`。
- **Electron 45 返回值处理**：`decryptStringAsync` 返回 `{shouldReEncrypt,result}`，适配器取 `.result`（不再 `String(...)` 得到 `"[object Object]"`）；`shouldReEncrypt=true` 时 `SecureStore.get` 重新加密并写回；`encryptStringAsync` 同样兼容 `Buffer` 与 `{result}`。
- **真实 Electron 往返 E2E**（`e2e/secure.spec.ts`，非 mock）：写入 → 主进程真实解密等于原值 → 关闭应用 → 新进程同一 appDir 仍可解密 → `secrets.json` 不含明文。产物：`safeStorage-roundtrip.png`、`safeStorage-roundtrip.json`（backend=safeStorage、available=true、decryptedMatchesPlaintext=true、plaintextAbsentFromFile=true）。
- 单测（注入后端）：`set/get` 往返、`secrets.json` 无明文、环境变量优先、`basic_text` 告警、不可用拒绝、损坏文件稳定错误码、异步返回结构与轮换重写。

## 首启向导（`OnboardingModal` + `OnboardingStore`）

- 步骤：根目录 / 首个账号 / providers / ASR 模式 / 云上传同意 / 合规确认。
- **合规确认与云上传同意不默认勾选**；未勾选合规「完成设置」按钮禁用；云 ASR 未同意不可完成。
- 可跳过（记录 `skipped`，不伪造同意）；可重入（顶栏「设置向导」再次打开）。
- 关于页展示版本与许可（FFmpeg GPL、Electron MIT）。
- E2E：`e2e:desktop` 含首启向导与 safeStorage 往返用例（见 CI）。

## 诊断

- `diagnostics:export` → `~/.mediadesk/diagnostics/{ts}.json`：版本/平台/工作区根（`~` 脱敏）/safeStorage/FFmpeg；日志经 `redactText`，**无密钥**（单测断言 `sk-*`/`Bearer`/家目录均不出现）。

## 测试

- 全量：`pnpm build && pnpm typecheck && pnpm lint && pnpm test && pnpm test:coverage`（见 PR 记录）。
- desktop 单测含 safeStorage 往返/明文/后端告警/异步结构与轮换；向导状态/跳过/损坏；诊断脱敏。
- E2E：`e2e/secure.spec.ts` 真实 Electron safeStorage 往返（Windows 通过；Linux CI 无密钥环时按 `available=false` 跳过并保留单测）。
