# v3.0 端到端验收（雷达 → 定稿）：执行报告

- 日期：2026-12-07
- 目标：`main` @ `b3fc6b5`（分支 `docs/e2e-acceptance`，独立 worktree `.worktrees/e2e-acceptance`）
- 环境：Windows 10.0.26300 / x64；Node v24.11.1；pnpm 12.26.0；`MEDIADESK_OFFLINE=1`
- 凭据：无。所有步骤均**离线 + fixture**；未调用任何真实模型或网络接口
- 临时工作区：仓库外 `<临时目录>/run-json` 与 `<临时目录>/run-human`（同一链路各跑一遍：JSON 模式 / human 模式；不写入仓库）
- 执行方式：`mdesk` CLI（`packages/cli/dist/main.js`），同一链路分别以 `--json` 与 human 两种输出各跑一遍
- 构建：`pnpm install --frozen-lockfile && pnpm build`（本 worktree 实跑通过，基线 `b3fc6b5`）

> 结论（按题面“用 CLI 验收”口径）：
> **CLI 通过**：账号创建、参考导入去重/行级失败、两条角度提取（定位落盘）、跨账号隔离、离线写稿三态、人工改稿保留、迟到结果丢弃、历史单兼容、交付读取（定稿/提词稿/事实定位可用态）。
> **CLI 失败（阻塞）**：1c 低粉筛选无 CLI 入口；2c 无“缺成功镜头/缺时长”提示；3a/3b 讨论无 CLI 入口且默认引擎不触发角色对调；4a/4b 立项幂等仅有库级证据（无 CLI 提案生成入口）。
> **CLI 部分**：7 拍摄清单无写入入口，只能验证缺失提示分支。
> 详见 §2 逐题结果与 §3 真实阻塞。

## 1. 证据结构

```
docs/evidence/v3.0/acceptance/e2e-2026-12-07/
  README.md                 # 本报告
  tree.txt                  # 最终工作区结构（脱敏）
  inputs/                   # 自建夹具（参考 CSV、转写段落、三段短片、模型稿、人工改稿）
  json/                     # --json 模式每步：命令 + 单行 envelope + stderr + EXIT
  human/                    # human 模式每步：命令 + 文本输出 + EXIT
```

- 每个 `json/NN-*.json` 为命令真实 stdout（单行 envelope），`*.stderr.txt` 为 stderr + 退出码，`*.txt` 记录命令行与退出码。
- `human/NN-*.txt` 为同一命令的 human 输出（编号与 `json/` 一一对应）。
- 所有文件均为命令真实产出，未手写；探针（库级）文件在文件名与内容中显式标注“非 CLI 证据”。

## 2. 逐题结果（PRD §7 场景）

| # | 验收题 | 结果 | 关键证据 |
| :-- | :--- | :--- | :--- |
| 0 | 新建工作区 + 账号（社区修理站，Mode-1） | **PASS** | `json/02-02-account-repair.json`、`json/03-03-account-other.json`（两账号，Mode-1/Mode-2） |
| 1a | 自建两条参考作品 + 三段短片（带时间戳与授权） | **PASS** | `inputs/references.csv`、`inputs/shorts.json`；`json/04-04-materials-shorts.json`（A/B/C 三段，`user_authorized`，`metadata_only`） |
| 1b | 导入参考两次；重复处理稳定 | **PASS** | `json/05-05-radar-import-1.json`（added=2, duplicate=0）；`json/06-06-radar-import-2.json`（added=0, duplicate=2, total=2）；参考文件数保持 2 |
| 1c | 留空粉丝数 → 显示“未知”，不进低粉筛选 | **FAIL（CLI 无入口）** | `json/26-lowfan-library-probe.txt`：库级 `listReferences` 行为正确（`fansUnknown=true` 排除于 `lowFanOnly`）；但 CLI `radar list`/`reference list` 不存在（`json/10-10-radar-list-lowfan.txt`、`json/11-11-reference-list.txt`，`EXIT=2 MD_USAGE`） |
| 1d | 行级失败带行号与原因 | **PASS** | `json/32-radar-badrows-probe.txt`：`line 2 / line 3` 分别给出原因，整批不中断 |
| 2a | 提取角度「为什么修灯前先借出一盏灯」 | **PASS** | `json/07-07-angle-borrow.json`（2 个候选，时间定位 0–3000 / 3000–6000ms，已保存 `ang_397c3596`、`ang_c77eee41`） |
| 2b | 提取角度「十分钟修好旧台灯」 | **PASS** | `json/08-08-angle-fix.json`（2 个候选，已保存 `ang_a300b0a1`、`ang_9b501a60`） |
| 2c | 后者提示“完成时间与成功镜头缺证” | **FAIL** | fixture 角度引擎只输出“用「原文」建立可信度”+ 固定 limitations，不产生“缺成功镜头/缺时长”缺口（见 `json/08-08-angle-fix.json`；无 gaps 字段） |
| 3a | 跑讨论（fixture，离线） | **FAIL（CLI 无入口）** | `json/09-09-proposal-discuss.txt`：`mdesk proposal discuss` → `MD_USAGE`（`EXIT=2`）；CLI 仅 `proposal adopt/decide` |
| 3b | 候选稿对调借灯者/收灯者 → 指出冲突并定位原片 | **FAIL（未触发）** | 讨论无 CLI 入口，且 fixture 引擎按“提案证据自带 speaker”核查：`json/27-roleswap-fixture-probe.txt` 显示提案 speaker=维修员、素材 speaker=志愿者时 `verify=ok`，未报 mismatch |
| 3c | 主编修正后放行（裁决） | **PASS（库级）** | `json/30-proposal-chain-library-probe.txt`：`decideProposal(approve)` → `status=approved`，`confirmed_facts=2`；CLI `proposal decide` 对不存在提案返回 `MD_DIRECTOR_NOT_FOUND`（`json/34-proposal-entry-probe.txt`） |
| 4a | 连续点击立项 3 次 → 只有一张制片单 | **PASS（库级）** | `json/30-proposal-chain-library-probe.txt`：3 次 `fileProposal` → 同一 `sheetId`，`created=true,false,false`，sheet 数 `+1`；`step1_brief` 带入 proposal/decision/angle/reference/own_media/time_range |
| 4b | 来源与异议完整 | **PASS（库级）** | `json/30-proposal-chain-library-probe.json` 的 `step1_brief`；`json/35-delivery-filed-sheet.json.txt`：交付视图 `basis` 含 proposal/decision/参考说明与主编确认事实 |
| 4c | 另一账号打开 → 私有片段隔离 | **PASS** | `json/25-25-materials-isolation.json`：`acc_other` 看到 0 条私有素材；`json/12-12-cross-account-angle.json` 跨账号角度 `MD_DIRECTOR_NOT_FOUND`；`json/14-14-cross-account-delivery.json` 跨账号读制片单 `MD_DIRECTOR_NOT_FOUND` |
| 5 | 离线生成脚本 → 人工改一句 → 模拟超时重试 → 重开核对人工改动保留 | **PASS** | `json/15-15-sheet-script.json`（3/3，`engine=fixture`）；`json/16-16-script-record-model.json`（model rev1）；`json/17-17-script-record-human.json`（human rev2）；`json/18-18-script-late-model.json`（`dropped=true`，迟到不覆盖）；`json/26-verify-human-preserved.txt`：重开读取定稿正文与人工稿逐字一致（`equals_human_edit=true`） |
| 6 | 历史格式制片单（无 F05/F06 字段）兼容 | **PASS** | `json/23-23-legacy-sheet.json` 新建旧单；`json/24-24-legacy-delivery.json`：`1_brief`、无 proposal 字段、`notes` 明示“旧单兼容”，不报错 |
| 7 | 交付视图：定稿/提词稿/拍摄清单/待补镜头 + 事实定位三态 | **PARTIAL** | `json/22-22-delivery-read.json`：定稿/提词稿（由定稿派生）可读；**拍摄清单 `exists=false`（CLI 无筹备产物写入入口）**；`json/35-delivery-filed-sheet.json.txt`：立项单事实定位 `available=true`（参考 0–3000ms）；待补镜头 0（fixture 提案无 gaps）；事实定位失效/估算两态见 `json/31-fact-location-three-state.txt`（库级） |

## 3. 发现的真实阻塞（未改代码，按约束停下报告）

### B1（阻断）讨论（F03）没有 CLI 入口，PRD 场景 3 无法按题面验收
- 命令：`mdesk proposal discuss --account acc_repair --root . --json`
- 预期：按 PRD §7-3 跑提案/核查/复审
- 实际：`{"ok":false,"error":{"code":"MD_USAGE","message":"命令用法错误: unknown option '--account'"}}`，`EXIT=2`
- 证据：`json/09-09-proposal-discuss.txt`、`json/29-runtime-gap-evidence.txt`（`run-discussion` 仅存在于桌面 IPC `packages/desktop/src/main/ipc.ts:666`）
- 影响：CLI 无法产出提案 → 场景 3/4 的 CLI 全链路（讨论→裁决→立项）断开；本次仅能库级验证裁决与幂等立项。

### B2（阻断）参考作品“粉丝未知不进低粉筛选”无 CLI/IPC 入口
- 命令：`mdesk radar list --account acc_repair --low-fan --json` / `mdesk reference list ...`
- 实际：`MD_USAGE`（`radar` 只有 `import` 子命令；无 `reference` 命令组），`EXIT=2`
- 数据层：`listReferences` 已实现且正确（`json/26-lowfan-library-probe.txt`），但**无运行时调用方**（`json/29-runtime-gap-evidence.txt`：仅 `packages/radar/src/index.ts` 导出）
- 影响：场景 1c 只能库级证明；F01 验收“缺粉丝显示未知且不进筛选”在 CLI/桌面均不可观察。

### B3（阻断）参考导入未强制源白名单（与 F01/#81 验收不符）
- 命令：`mdesk radar import --file inputs/unregistered.csv --json`（`source=unregistered_src`，未登记）
- 预期（Issue #81 / PRD F01）：未登记源整行失败、不入库
- 实际：`{"added":1,"duplicate":0,"failed":[]}`，`EXIT=0`，条目落盘为 `ref_fa7fce22.json`（随后又写入 `ref_460dec72.json` 为早期同源探针）
- 证据：`json/28-unregistered-source-probe.txt`；`allowedSources` 仅在 `packages/radar/src/references.ts` 定义，**无 CLI/桌面调用方**（`json/29-runtime-gap-evidence.txt`）
- 影响：F01“仅授权导入”在真实入口未生效，属合规阻断。

### B4（阻断）角色对调检测在默认 fixture 路径不触发
- 探针：`json/27-roleswap-fixture-probe.txt`
- 现象：提案证据 `speaker=维修员`、已附素材 `speaker=志愿者`（同一动作“借灯”），`verify` 返回 `fact/ok`（“人物/动作与素材无冲突”），未产生 `speaker/mismatch` 与定位。
- 原因（只读观察）：fixture 引擎仅比对 `evidence.action_object` 非空时的 speaker；默认讨论引擎从参考段落构造证据时 `action_object=null`，故跳过角色核对。桌面 `DiscussionPanel` 亦只传 `speaker:'本人'`、无 `actionObject`（`packages/desktop/src/renderer/src/components/DiscussionPanel.tsx:212`）。
- 影响：PRD §7 上线门槛“角色颠倒必须有可见提示”在默认真实路径不满足。

### B5（非阻断）拍摄清单无写入者，交付视图恒为缺失
- `json/22-22-delivery-read.json`：`files.shot_list.exists=false`、`path=null`；`step3_prep` 仅桌面任务写入（`packages/desktop/src/main/workflows.ts:353`），CLI 无对应命令。
- 影响：场景 9“拍摄清单”在 CLI 验收只能验证“缺失提示”分支。

### B6（非阻断）fixture 角度引擎不产出“缺成功镜头/缺时长”缺口
- `json/08-08-angle-fix.json` 仅返回候选角度与固定 limitations，无 `gaps`；场景 2c 的“提示完成时间与成功镜头缺证”未实现。

## 4. 明确声明

- 本次全部步骤为 **fixture / 离线**：`MEDIADESK_OFFLINE=1`、无 API key、无网络；`sheet script` 输出显式标注 `engine:"fixture","offline":true`。
- 未调用真实模型；未运行 `pnpm e2e:desktop`；未合并任何 PR；未修改业务代码/测试/断言。
- 库级探针（`26/27/29/30/31`）仅用于定位数据层行为与缺口，不作为 CLI 通过证据，已在文件内标注。
- 场景 1c、2c、3、4a/4b 的 CLI 结论为 **FAIL/未通过 CLI**；对应数据层实现另有库级 PASS，但按题面“用 CLI 验收”不计为通过。

## 5. 复现命令

```bash
# 环境
export MEDIADESK_OFFLINE=1
cd <repo>/.worktrees/e2e-acceptance
pnpm install --frozen-lockfile && pnpm build

# 工作区与夹具
WS=/tmp/mdesk-acceptance/run-json   # 仓库外临时目录，勿放入仓库
mkdir -p "$WS/inputs"   # 夹具见 inputs/（references.csv / shorts.json / segments-*.json）

# 场景 1
mdesk radar import --account acc_repair --file inputs/references.csv --root "$WS" --json   # 跑两次
# 场景 2
mdesk angle extract --account acc_repair --reference ref_2836615f --segments inputs/segments-borrow.json --save --root "$WS" --json
# 场景 3（预期失败）
mdesk proposal discuss --account acc_repair --root "$WS" --json                            # MD_USAGE
# 场景 5/7
mdesk sheet script --account acc_repair --sheet <sheet_id> --root "$WS" --json
mdesk script version --account acc_repair --sheet <sheet_id> --record --origin human --file inputs/human-edit.md --root "$WS" --json
mdesk delivery read --account acc_repair --sheet <sheet_id> --root "$WS" --json
```

（`mdesk` 即 `node packages/cli/dist/main.js`。）
