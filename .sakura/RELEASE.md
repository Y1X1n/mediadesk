# RELEASE.md（Full 模式发版账本）

## 版本策略
- 展示版本：沿用 MediaDesk 主版本线 `5.x.x`（Go 版首个正式版候选为 `5.2.0`）
- Tag 规则：`v5.x.x`（与 GitHub Release 一一对应）

## 发布记录
| 版本 | 日期 | 基线 Commit | 校验脚本/证据 | 备注 |
| :--- | :--- | :--- | :--- | :--- |
| `0.100.00-spike` | 待定 | 待定 | 里程碑 1 `make check` 输出 | Go+Wails 验证切片（未发布，仅本地验收） |
| `5.2.0`（Chrome 壳, ad-hoc） | 2026-12-10 | `main` 里程碑 12 | `make check` 全绿 + `make package`（codesign verify 通过，DMG 14M） | 默认 Chrome `--app` 窗口 + 回环服务；ad-hoc 签名未公证，他人首次打开需右键允许；正式 Developer ID 公证待证书 |
