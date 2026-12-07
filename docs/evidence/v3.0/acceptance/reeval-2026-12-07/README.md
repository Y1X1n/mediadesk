# v3.0 验收复测（B1/B2/B3/B4 修复后）

- 日期：2026-12-07
- 基线：`main` @ `1422e3a`（含 #155 白名单与角色对调修复、#156 CLI 入口）
- 环境：Windows 10.0.26300 / x64；Node v24.11.1；`MEDIADESK_OFFLINE=1`；`MEDIADESK_CHIEF_EDITOR=chief`
- 凭据：无。全部 fixture，未调用真实模型与网络
- 临时工作区：`C:/Users/yixin/mdesk-reacc`（仓库外）

## 复测目的

`docs/evidence/v3.0/acceptance/e2e-2026-12-07/README.md` 报告了 4 个阻断（B1–B4）与 2 个非阻断（B5/B6）。
本轮针对 B1–B4 逐条复测，全部改为可用。

## 逐项结果

| 编号 | 原结论 | 复测结论 | 证据 |
| :-- | :-- | :-- | :-- |
| **B1** 讨论无 CLI 入口 | FAIL（MD_USAGE） | **PASS** | `01-roleswap-discuss.json`、`03-discuss-ok.json`：`mdesk proposal discuss` 正常产出 round + 提案 + 证据并落盘 |
| **B2** 低粉筛选无入口 | FAIL（MD_USAGE） | **PASS** | `05-radar-list-lowfan.json`：`included=1`；粉丝未知条目 `excludedReason=fans_unknown`，大号 `followers_above_threshold` |
| **B3** 未登记源仍入库 | FAIL（added=1） | **PASS** | `06-radar-import-whitelist.json`：`added` 仅合法行，`failed=[{line,reason:"未登记源: …"}]` |
| **B4** 角色对调不触发 | FAIL（fact/ok） | **PASS** | `01-roleswap-discuss.json`：`status=needs_evidence`、`verify` 含 `speaker:mismatch`，文案「原片由“志愿者”完成…提案写成“维修员”」 |
| B5 拍摄清单无写入者 | 非阻断 | 未修 | — |
| B6 fixture 角度不产缺口 | 非阻断 | 未修 | — |

## B4 复测细节（关键）

同一句「志愿者把备用灯借给居民」：

- 参考作品段落 speaker = **维修员**（提案据此写成维修员）
- 自有素材 speaker = **志愿者**（原片实际是志愿者）

结果：

```
讨论完成：round rnd_d6a102e0，候选题 1 条
  1. [needs_evidence] 志愿者把备用灯借给居民 · 用「…」建立可信度（prp_569461cd）
     证据 1 条；核查：speaker:角色对调：原片由“志愿者”完成“该片段”，提案写成“维修员”
```

同时验证**不误报**：当参考与素材 speaker 一致时状态为 `reviewing`（`03-discuss-ok.json`），无 mismatch finding。

## F04/F05 联动复测

- **F04**：`needs_evidence` 提案直接 `proposal decide --outcome approve` 被拒绝（`MD_DIRECTOR_INVALID`「证据待补的提案不得直接立项」）——状态机守卫生效，见 `02-decide-blocked.json`。
- **F05 幂等**：对 `reviewing` 提案批准后连续 adopt 3 次，`sheetId` 恒定 `20261207_163000_7161`，`created` 依次 `true,false,false`。

## 仍未覆盖

- **B5**：拍摄清单（`step3_prep.shot_list_file`）仍只有桌面任务写入，CLI 无入口；交付视图该分支只能验证「缺失提示」。
- **B6**：fixture 角度引擎不产出「缺成功镜头/缺时长」缺口，PRD 场景 2c 的提示仍无法验证。
- **真实模型与真实平台发布**：本机无凭据，均未执行。

## 复现命令

```bash
export MEDIADESK_OFFLINE=1 MEDIADESK_CHIEF_EDITOR=chief
R=/tmp/mdesk-reacc   # 仓库外
mkdir -p "$R"

mdesk account init --id acc_r --mode 1 --name "社区修理站" --role "维修员" --audience "社区住户" --root "$R" --json
mdesk radar import --account acc_r --file refs.csv --root "$R" --json          # B3：未登记源整行失败
mdesk radar list --account acc_r --low-fan --root "$R" --json                  # B2：fans_unknown 排除
mdesk angle extract --account acc_r --reference <ref> --segments seg.json --save --root "$R" --json
mdesk proposal discuss --account acc_r --goal traffic --angles <ang> --references <ref> \
  --own-media own.json --reference-segments rs.json --root "$R" --json          # B1 + B4
mdesk proposal decide --account acc_r --proposal <prp> --outcome approve --by chief \
  --reason "原片核对" --facts facts.json --root "$R" --json
mdesk proposal adopt --account acc_r --proposal <prp> --root "$R" --json        # 连续 3 次验证幂等
```
