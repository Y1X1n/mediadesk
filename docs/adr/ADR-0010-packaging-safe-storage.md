# ADR-0010：内部可用打包、safeStorage 与首启/崩溃恢复

- 状态：Accepted
- 日期：2026-12-05
- 相关：`docs/DEV_SPEC_v2.1.md` §9；`docs/PRD_v2.1.md` §5.6；Issue 组 `packaging`

## 背景

Sprint 1 只有 Electron 开发/预览与 E2E，没有安装包、密钥安全存储、首启向导或崩溃恢复。v2.1 要求"先内部可用"，商业授权/支付后置；同时要打包 FFmpeg/ASR 资源、保护 API Key，并能在崩溃后恢复任务。

核验（2026-12-05）：

- Electron `45.6.1`；`safeStorage` 同步 API（`isEncryptionAvailable`/`encryptString`/`decryptString`）已废弃，Electron 46 移除；应使用异步 `isAsyncEncryptionAvailable()`/`encryptStringAsync()`/`decryptStringAsync()`。
- Windows 使用 DPAPI：同一登录用户可解密，同机其他用户不可；不防同用户其他应用。Linux 可能回退 `basic_text`（硬编码明文密钥），必须诊断告警。
- `electron-builder@26.18.0` 支持 NSIS Windows 安装包。

## 决策

1. `electron-builder` NSIS x64；`oneClick=false`、`perMachine=false`、`allowToChangeInstallationDirectory=true`；内部未签名，发布说明提示 SmartScreen；签名/公证后置。
2. `asar` 开启；FFmpeg/ffprobe 通过 `asarUnpack`/`extraResources` 放 `resources/`；不把模型/素材/用户数据打进安装包。ASR 走云端 API（DeepSeek / OpenAI 兼容 Whisper），**不打包本地 sidecar**（本地 faster-whisper 方案已取消）。
3. API Key：优先环境变量；否则 `safeStorage` **异步 API** 加密，密文 `~/.mediadesk/secrets.json`；解密仅在 main；禁止明文落盘/日志/诊断/IPC。Linux `basic_text` 时 UI 明示不安全。
4. 首启向导：根目录、账号、providers 导入/环境变量、ASR 模式、云上传同意、合规确认、自检；可跳过但记录状态。
5. 崩溃恢复：任务队列持久化；`render-process-gone`/`child-process-gone`/未捕获异常捕获；`running` 无心跳→`failed` 可重试，不自动重烧。
6. 诊断包：`~/.mediadesk/diagnostics/{ts}.zip`，含版本、doctor JSON、脱敏日志、FFmpeg 信息；不含密钥/音频/成片。
7. License/订阅/支付：仅预留接口与功能开关，不实现校验/计费/支付；不阻断内部使用。

## 后果

- 正面：可安装、可诊断、可恢复；密钥不落明文；资源可复现。
- 负面：安装包体积（FFmpeg/ffprobe 实测）、未签名警告、Linux 密钥后端差异、ASR 依赖网络（云端）。
- 约束：不得用同步 safeStorage（46 将移除）；不得把解密 API 暴露给 renderer；诊断包必须脱敏。

## 备选方案

| 方案 | 结论 | 原因 |
| :--- | :--- | :--- |
| 明文/配置文件存 key | 拒绝 | 泄露风险 |
| OS Keychain 直连 | 暂不采用 | 跨平台复杂；safeStorage 已封装 DPAPI/Keychain |
| MSI/MSIX | 暂不采用 | NSIS 足够内部使用；MSIX 签名要求高 |
| 自动更新 | 后置 | 内部可用不依赖；需签名/发布通道 |

## 证据

- Electron safeStorage 官方文档：同步 API 废弃/46 移除；异步 API；Windows DPAPI；Linux `basic_text` 风险。
- npm：`electron-builder@26.18.0`。
- `docs/DEV_SPEC_v2.1.md` §9。