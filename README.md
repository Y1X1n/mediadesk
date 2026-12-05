# mediadesk

MediaDesk v2.0 - 短视频编导全案智能体工作台（pi 内核 + Electron）。

## 环境要求

- Node.js `>=22.19.0`（CI 与 `.nvmrc` 使用 24）
- pnpm `12.26.0`（`packageManager` 已锁定；`corepack` 或全局安装均可）

## 仓库结构

```text
packages/
  core/          @mediadesk/core       错误/日志/根解析、Zod 契约、状态机、路径守卫、锁与原子写
  cli/           @mediadesk/cli        mdesk 命令、自动发现与 JSON envelope
  pi-extension/  @mediadesk/pi-extension  pi 会话工厂与扩展入口（I1 仅 mdesk_ping 冒烟）
  desktop/       @mediadesk/desktop    占位；Electron/React 归 I7
```

依赖方向严格向下：`core ← cli`、`core ← pi-extension`、`core ← desktop(main)`。

## 开发命令

```bash
pnpm install --frozen-lockfile
pnpm build
pnpm typecheck
pnpm lint
pnpm test
pnpm test:coverage
```

> `typecheck` 使用 TypeScript project references；首次请先执行 `pnpm build`。
> `test:coverage` 汇总全仓覆盖率（lines ≥80%、branches ≥75%；path-guard / state 100%）。

## CLI

```bash
pnpm --filter @mediadesk/cli exec mdesk --help
node packages/cli/dist/main.js --help
node packages/cli/dist/main.js --root ./sandbox --json <command>
```

- 全局参数：`--root <dir>`（默认 `MEDIADESK_ROOT` 或 `~/.mediadesk/workspace`）、`--json`、`--verbose`、`--no-color`、`--version`、`--help`。
- 命令由 `packages/cli/src/commands/*.command.ts` 自动发现；禁止集中注册表。
- I1 的 `doctor` / `account init` / `corpus add` / `sheet new` 为占位：执行返回 `MD_NOT_IMPLEMENTED`、退出码 6。
- 退出码：`0` 成功、`1` 用户/领域错误、`2` 用法、`3` 环境、`4` 冲突/锁、`5` 外部/网络、`6` 内部/未实现。

## pi 冒烟

`pnpm --filter @mediadesk/pi-extension test` 在无 API key、`MEDIADESK_OFFLINE=1` 下创建
`noTools: "builtin"` 会话，断言仅暴露 `mdesk_ping`、直接调用工具、零 fetch、并 dispose。

## 文档

- `docs/PRD_v2.0.md`、`docs/PRD_ANALYSIS.md`
- `docs/DEV_SPEC.md`（开发规范与 Sprint 1 验收）
- `docs/TASKS.md`（Issue 树与 DoD 映射）
- `docs/adr/`（ADR-0001..0005）