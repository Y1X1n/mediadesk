# RELEASE.md（Full 模式发版账本）

## 版本策略
- 展示版本：沿用 MediaDesk 主版本线 `5.x.x`（Go 版首个正式版候选为 `5.2.0`）
- Tag 规则：`v5.x.x`（与 GitHub Release 一一对应）

## 发布记录
| 版本 | 日期 | 基线 Commit | 校验脚本/证据 | 备注 |
| :--- | :--- | :--- | :--- | :--- |
| `0.100.00-spike` | 待定 | 待定 | 里程碑 1 `make check` 输出 | Go+Wails 验证切片（未发布，仅本地验收） |
| `5.2.0`（Chrome 壳, ad-hoc） | 2026-12-10 | `main` 里程碑 12–13 | `make check` 全绿 + `make package`（codesign verify 通过，DMG 14M） | 用户决策：不用 Apple 证书。默认 Chrome `--app` 窗口 + 回环服务；二进制 ad-hoc 自签（无证书），DMG 附 `fix-quarantine.command` 一键解除隔离 + 安装说明，他人首次打开跑一次脚本即可 |
