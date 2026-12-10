# RELEASE.md（Full 模式发版账本）

## 版本策略
- 展示版本：沿用 MediaDesk 主版本线 `5.x.x`（Go 版首个正式版候选为 `5.2.0`）
- Tag 规则：`v5.x.x`（与 GitHub Release 一一对应）

## 发布记录
| 版本 | 日期 | 基线 Commit | 校验脚本/证据 | 备注 |
| :--- | :--- | :--- | :--- | :--- |
| `0.100.00-spike` | 待定 | 待定 | 里程碑 1 `make check` 输出 | Go+Wails 验证切片（未发布，仅本地验收） |
| `5.2.0`（麦田式安装分发） | 2026-12-10 | `main` 里程碑 14 | `make check` 全绿 + `make package` 产 zip；真实 launchd 安装/卸载冒烟通过 | 用户决策：不用 Apple 证书、不做 .app/DMG/签名。参考麦田：zip（二进制+install.sh+启动器）→ 一键装到 ~/mediadesk + launchd 守护（开机自启）→ 浏览器仪表盘；或双击启动器直开 Chrome 窗 |
