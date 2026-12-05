# Sprint 1 验收报告（D1–D14）

- 验收对象：`Y1X1n/mediadesk` `main` @ `3ea89db`（`feat(desktop): 实现只读 6 步看板骨架（I7）(#15)`）
- 验收环境：Windows 10.0.26200 / x64；Node `v24.11.1`；pnpm `12.26.0`；Electron `45.6.2`；Playwright `1.65.2`；`MEDIADESK_OFFLINE=1`，无 API key / OAuth 环境变量
- 验收工作树：`.worktrees/acceptance`（独立从 `origin/main` 检出，未改动 `main` 工作树）
- 验证时间：2026-12-05 UTC
- 结论：**PASS（14/14）**

## 0. 范围与门禁

本轮只验收，不改代码、测试或断言；允许写入 `sandbox/` 和 `docs/evidence/sprint1/`。使用目标构建 `3ea89db`，质量与 CLI 命令均在验收工作树内离线执行。

## 1. 结果表

| ID | 检查项 | 结果 | 证据 |
| :--- | :--- | :--- | :--- |
| D1 | Node ≥22.19、pnpm 安装可复现 | **PASS** | `node -v` 为 `24.11.1`；`pnpm install --frozen-lockfile` EXIT=0，使用本地 store 重放 409 包 |
| D2 | 构建/类型/Lint/单测/覆盖率全绿 | **PASS** | `build/typecheck/lint/test/coverage` EXIT=0；24 文件 / **260 测试通过**；lines **83.30%**、branches **81.81%**；`path-guard`、`state/transitions` 100%，`doctor` 分支 100% |
| D3 | 命令发现可用 | **PASS** | `mdesk --help` 含 `doctor`/`account`/`corpus`/`sheet`；`--version` 为 `0.1.0` |
| D4 | `doctor` 离线通过 / `--strict` 行为正确 | **PASS** | 离线 JSON EXIT=0、stdout 单行、`summary={pass:6,warn:3,fail:0}`；warning 夹具 `--strict` EXIT=3（3 项升 fail）；无 warning strict 根 EXIT=0、`fail=0` |
| D5 | 两个 Mode 账号物理隔离 | **PASS** | `acc_a --mode 1`、`acc_b --mode 3` 各自生成 `workspaces/{id}/{handbook.json,corpus,sheets}`；handbook 解析通过；`acc_b.matrix_group_id=acc_b`；重复创建 `acc_a` EXIT=4、`MD_ACC_EXISTS` |
| D6 | `corpus add` 文件/文本、原样保留、去重 | **PASS** | 文本 `c_6ce7bec4`（`charCount=20`）；同文重复返回同 ID + `duplicate` warning；文件 `c_3eae0b7d`（BOM 去除、CRLF 转 LF、`charCount=18`、`original_filename=corpus-b.txt`）；`sha256` 与 `.txt` 实算一致；meta 无绝对路径 |
| D7 | `sheet new` 生成合法 `1_brief` 制片单 | **PASS** | `acc_a` 生成 `20261205_211336_f0da`：`status=1_brief`、`goal_type=persona`、`confirmed_at=null`、`status_history=1`、framework/corpus 绑定；`acc_b` 生成 `20261205_211336_baef`（ID 唯一、`goal_type=null`）；`parse` 校验通过 |
| D8 | 非法输入稳定失败（退出码/错误码/envelope） | **PASS** | 非法账号 `a1`、重复账号、非法/绝对/含 `..` framework、跨账号 corpus、`--file`+`--text` 同用、未知命令、`sk-...` 类命令、配置字面密钥、空 `auth_channels` schema：依次 `MD_ACC_INVALID_ID`/`MD_ACC_EXISTS`/`MD_SHEET_FRAMEWORK_NOT_FOUND`/`MD_SHEET_CORPUS_NOT_FOUND`/`MD_CORPUS_INPUT`/`MD_USAGE`/`MD_CFG_INVALID`，退出码 1/2/3/4；stdout 单行 envelope；stderr 无明文密钥，绝对路径脱敏为 `<path>` |
| D9 | pi 会话/工具注册冒烟（无 LLM） | **PASS** | `pnpm --filter @mediadesk/pi-extension test`：1 文件 / 1 测试通过；无模型调用、无网络请求 |
| D10 | 桌面三栏 + 1440×900 六列全可见、切换账号、看详情 | **PASS** | `pnpm e2e:desktop`：**5 passed (11.3s)**；1440×900 CSS 视口下 6 列列头均在视口内、每列宽 ≥130px、`board.scrollWidth <= clientWidth`（无横向滚动）；账号切换与 inspector 详情可操作 |
| D11 | 桌面空/错/加载态可用，非法数据不崩溃 | **PASS** | 空账号/空列表/错误态三张截图；非法 `sheet.json` 显示 `MD_SCHEMA_INVALID` 错误面板与重试按钮，进程不崩溃 |
| D12 | 离线验收：无 API key、无网络、无剪映也能全绿 | **PASS** | 清空 API key/OAuth 变量并 `MEDIADESK_OFFLINE=1` 重跑 D1–D11；doctor 离线通过（依赖缺失仅 warning）；无 fetch/网络调用 |
| D13 | 每个 PR 关联 Issue、独立审查、CI 通过后合并 | **PASS** | #9–#16 均 MERGED，PR 正文 `Closes #1`–`#7`；每个 PR 有独立评审评论；CI run `47523483828` 为 `completed/success`，`ubuntu-latest` 与 `windows-latest` 双绿；main 最新 CI 通过 |
| D14 | 证据归档 | **PASS** | `docs/evidence/sprint1/` 含三张真实 Electron 截图、`desktop-e2e.txt`、`cli-doctor*.json`、`acceptance-cli.txt`、`acceptance-summary.json`、本报告 |

## 2. 关键实跑输出

### 2.1 质量门禁（离线）

```
pnpm build        EXIT=0
pnpm typecheck    EXIT=0
pnpm lint         EXIT=0
pnpm test         EXIT=0   24 files / 260 tests
pnpm test:coverage EXIT=0  lines 83.30% / branches 81.81%
```

### 2.2 doctor

```
mdesk doctor --root ./sandbox/acceptance --json
EXIT=0
{"ok":true,"command":"doctor",... "summary":{"pass":6,"warn":3,"fail":0}}

mdesk doctor --root ./sandbox/acceptance --strict --json
EXIT=3   # warning 升 fail，--strict 行为正确

mdesk doctor --root ./sandbox/acceptance/strict-root --strict --json
EXIT=0   # 无 warning，strict 全绿
```

### 2.3 CLI 业务链路（全部离线）

- account init：`acc_a`（mode 1）、`acc_b`（mode 3）成功；重复 `acc_a` 为 `EXIT=4 / MD_ACC_EXISTS`
- corpus add：文本与文件均入库；同文重复返回同 ID + `duplicate`
- sheet new：两账号各一张合法 `1_brief` 制片单，ID 唯一
- 负向：非法账号 / 非法与绝对及含 `..` framework / 跨账号 corpus / `--file`+`--text` 同用 / 未知命令 / 字面密钥 / 空 auth schema 均按 SPEC 返回稳定错误码与退出码

### 2.4 桌面 E2E

```
pnpm e2e:desktop
5 passed (11.3s)
  ok 空账号与加载骨架可用，离线徽标与夹具标识可见
  ok 两个账号切换、6 列看板、详情、非法卡与截图
  ok 空制片单状态与六列骨架
  ok 非 fixture 模式不向渲染泄漏绝对 root 与账号错误路径
  ok 安全边界、非法 IPC 入参与键盘可达
```

截图（真实 Electron 渲染，DPR 1.5）：

- `desktop-empty-1280x800.png`：CSS 1280×800 → PNG 1920×1200
- `desktop-populated-1440x900.png`：CSS 1440×900 → PNG 2160×1350
- `desktop-error-1440x900.png`：CSS 1440×900 → PNG 2160×1350

已人工查看三张截图：1440×900 下 6 列完整、中文、无裁切/横向滚动；错误态显示非法单据与可恢复建议。

### 2.5 安全静态检查

- 渲染进程无 `require` / `process` / `fs` / `node:*` 引用
- preload 仅通过 `contextBridge` 暴露 4 个白名单方法（app.info、accounts.list、sheets.list、sheet.read）
- IPC 各通道入参均为 strict Zod schema
- 生产 CSP 无 `unsafe-inline`（仅开发 HMR 例外）
- `git ls-files` 无 `node_modules/`、`dist/` 入库；`git status` 干净

## 3. 残余风险与未覆盖项

1. **`config/providers.example.json` 缺失**：DEV_SPEC §1.1/§4.2 要求示例配置提交仓库，但 `main` 当前没有该文件。本验收按 §4.2 自行构造合法 `providers.json` 夹具完成 D4（非阻塞，建议后续补文档夹具）。
2. **Electron 二进制需首次安装**：`pnpm install --frozen-lockfile` 后 `packages/desktop/node_modules/electron/dist` 不存在，本次通过 `ELECTRON_MIRROR` 运行 `install.js` 补齐；全新机器复跑桌面 E2E 需要固定该安装步骤。
3. **E2E 未纳入 CI**：CI 仅跑 build/typecheck/lint/test/coverage；桌面 5 项 E2E 为本机 Windows 实跑，macOS/Linux 桌面渲染未覆盖。
4. **`doctor --online` 可达性**：为满足离线验收未发起真实网络探测，仅由单元测试注入 `reachabilityFn` 覆盖。
5. **正式评审记录形态**：独立审查结论记录在 PR 评论中（每个 PR 均有），GitHub 的 `reviews` 字段无 approve 记录；流程证据见 PR 评论。
6. **覆盖率口径**：整体 lines/branches 达标；desktop `main/preload/ipc` 的运行时覆盖率未纳入阈值（由 E2E 功能断言覆盖）。

## 4. 结论

D1–D14 全部通过，无阻塞项。可归档本报告并关闭 Epic #8。以上未覆盖项均为验收范围外或环境准备事项，不影响 Sprint 1 验收结论。

## 5. 证据链接

- [acceptance-cli.txt](./acceptance-cli.txt)
- [acceptance-summary.json](./acceptance-summary.json)
- [desktop-e2e.txt](./desktop-e2e.txt)
- [README.md](./README.md)
- [desktop-populated-1440x900.png](./desktop-populated-1440x900.png)
- [desktop-empty-1280x800.png](./desktop-empty-1280x800.png)
- [desktop-error-1440x900.png](./desktop-error-1440x900.png)