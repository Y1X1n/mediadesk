# PR 说明

<!-- 标题格式：<type>(<scope>): <中文简述>；一个 PR 只对应一个 Issue。 -->

## 关联 Issue

Closes #

## 变更摘要（按包）

- `packages/core`：
- `packages/cli`：
- `packages/pi-extension`：
- `packages/desktop`：
- 其他（CI/文档）：

## 验证证据

> 必须粘贴真实命令与结果，不以描述代替输出。

| 命令 | 退出码 | 关键输出/证据路径 |
| :--- | :--- | :--- |
| `pnpm install --frozen-lockfile` | | |
| `pnpm build` | | |
| `pnpm typecheck` | | |
| `pnpm lint` | | |
| `pnpm test` | | |
| 其余 Issue 指定验证命令 | | |

- 证据归档路径：`docs/evidence/...`
- CI 运行链接：

## 安全与隔离

- [ ] 无字面密钥；密钥只从环境变量读取；日志/JSON 已脱敏
- [ ] 无绝对路径、个人路径、token 缓存入库
- [ ] 写入路径经过 core 守卫（锁 + 原子写，如涉及）
- [ ] pi 会话无内置工具、未联网、未调用真实模型
- [ ] 渲染进程无 Node/FS 直连（桌面相关）

## 契约变更与迁移

- Schema / 状态机 / 退出码 / JSON envelope 是否变化：
- 迁移或兼容策略：

## 回滚方案

- 回滚方式与影响范围：

## 审查清单（DEV_SPEC §11.1）

- [ ] 变更范围与 Issue 一致，无无关重构/格式化
- [ ] 契约只在 `packages/core/src/schema` 定义（本 PR 无契约时勾选）
- [ ] CLI 退出码、stdout/stderr、`--json` envelope 符合 §6
- [ ] 新命令只新增 `commands/*.command.ts`，未改集中注册表
- [ ] 测试离线、断言精确、未 mock 关键验收
- [ ] Windows 行为在 windows-latest 通过（或已说明）
- [ ] PR 关联 Issue；提交信息符合中文 Conventional Commits；CI 绿