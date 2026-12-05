# ADR-0004：账号隔离、凭证与 Agent 权限边界

- 状态：Accepted
- 日期：2026-12-05
- 相关：`docs/DEV_SPEC.md` §7；`docs/PRD_ANALYSIS.md` §2、§8

## 背景

Mode-1/2/3 必须"零串味"；PPT 级别的人设/口癖/门店事实一旦跨账号注入就会污染内容。同时 Agent 会读取不可信语料与字幕，存在提示词注入与越权文件访问风险。凭证（OAuth/API key）不能入库、不能进日志。

## 决策

1. **物理隔离**：一账号一目录 `workspaces/{account_id}/`；所有读写经 `resolveAccountPath(root, accountId, rel)`；通用路径 API 不接受跨账号相对路径。
2. **公海只读**：账号侧只读 `public_pool/`；写入只由全局命令（S2+）。
3. **Mode-3 例外**：`handbook.matrix_group_id` 定义矩阵组；S2 提供**同组只读**查重 API，禁止写入，记录审计日志；跨组/跨账号一律拒绝。
4. **密钥**：只从环境变量读取；`providers.json` 只存变量名；禁止字面 `api_key/token/secret/password`；发现即失败。日志与 IPC 输出脱敏。
5. **OAuth**：`PI_CODING_AGENT_DIR=~/.mediadesk/pi-agent`；`auth.json` 仅当前用户可读，不入库、不进日志、不进渲染进程；不复用 `~/.pi/agent`。
6. **Agent 权限最小化**：`noTools: true`，不暴露 `bash/read/write/edit`；只注册 `mdesk_*` 工具；工具内部走 core 校验/锁/路径守卫；不执行模型生成的命令；不加载项目 `.pi` 扩展。
7. **并发控制**：账号级与制片单级锁；`open(...,"wx")`；PID+主机+10 分钟陈旧回收；写入原子化。
8. **桌面边界**：渲染进程 sandbox、无 Node、IPC 白名单 + Zod；main 只返回 DTO；外部链接/导航/权限请求全部限制。

## 后果

- 正面：串味风险可验证；密钥面收敛；Agent 越权路径可审计；并发写不损坏数据。
- 负面：Mode-3 查重需要专门只读接口；OAuth 登录体验需自建引导；文件锁在异常退出后需回收逻辑。
- 约束：任何"图方便直接读另一个账号目录"的实现都视为违规，Review 必须拒绝。

## 备选方案

| 方案 | 结论 | 原因 |
| :--- | :--- | :--- |
| 单目录 + `account_id` 字段区分 | 不采用 | 路径误用即串味；无法物理隔离 |
| OS Keychain 存 OAuth | 暂不采用 | pi 的契约是 `auth.json`；S2 可评估加密/Keychain 包装，但不改 pi 契约 |
| Agent 使用内置 shell 工具 | 不采用 | 提示词注入可直接执行命令；无法保证账号边界 |
| 共享全局会话 | 不采用 | 上下文泄漏跨账号；难以预算与审计 |

## 证据

- pi 配置文档：`PI_CODING_AGENT_DIR`、`auth.json`
- pi 扩展文档：扩展以完整系统权限运行，须仅信任来源；`noTools`/`registerTool`
- `docs/PRD_v2.0.md` §1.2 隔离矩阵、§4.4 Orca 并发
- `docs/DEV_SPEC.md` §7 安全清单