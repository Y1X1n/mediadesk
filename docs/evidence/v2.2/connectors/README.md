# V22-DC1 平台账号与凭据连接框架证据（Issue #37）

- 日期：2026-12-06
- 环境：Windows 本机；**全部离线**，无真实平台请求；证据中不含任何真实凭据（示例值为 `DEMO-*` 占位）。
- 依据：`docs/DEV_SPEC_v2.2.md` §2/§8/§9.1；ADR-0010（safeStorage）；ADR-0011/0013。

## 7 平台能力矩阵（`capabilities.json`）

| 平台 | 可发布 | 可读指标 | 需资质 | 需 OAuth | 连接类型 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| YouTube | `official_api` | ✔ | ✘ | ✔ | oauth2 |
| X | `official_api` | ✔ | ✘ | ✔ | oauth2/api_key |
| 抖音 | `export_package` | ✔ | ✔ | ✔ | oauth2/manual_import |
| B 站 | `export_package` | ✔ | ✔ | ✔ | oauth2/manual_import |
| 小红书 | `export_package`（仅导出） | ✘ | ✔ | ✘ | manual_import |
| 视频号 | `export_package`（仅导出） | ✘ | ✘ | ✘ | manual_import |
| 公众号 | `official_api` | ✔ | ✔ | ✘ | appid_secret/manual_import |

- 能力由注册表派生（`capabilities` 字段不可自填）；**未登记平台**（如 tiktok）返回 `MD_CONNECTOR_PLATFORM_UNKNOWN`，默认不可用。

## 凭据安全（`credential-record.json`、`accounts.json`）

- 账号 JSON 只存 `credential_ref`（`cred_[a-f0-9]{8}`）与派生能力，**不含任何凭据值**。
- 凭据元数据只存字段名（`app_id`/`app_secret`…）与环境变量名（`WECHAT_MP_APP_SECRET`…），**不存值**。
- 值写入 `SecretStore`（桌面注入 safeStorage 异步加密实现；测试用内存实现）；`assertNoSecretLiteral` 在落盘前拦截疑似明文密钥字段。
- 环境变量优先：`env_keys` 命中即 `connected`，不落盘。
- 实测：`credential-record.json` 不含 `DEMO-APP-SECRET-NOT-REAL`（`leak=false`）。

## 连接状态与生命周期

- `unverified`（新建/断开）→ `connected`（凭据/环境变量存在）→ `expired`（凭据缺失）→ `disabled`（停用，保留凭据）；`manual`（手工导入，无凭据）。
- 断开：删除密文与凭据元数据，账号保留并标记 `unverified`。
- 删除：删除账号与凭据；**不删除历史指标快照**（快照目录独立，实测保留）。
- 跨账号隔离：`list(accountId)` 仅返回该本地账号；`get(id, otherAccount)` 返回 `MD_CONNECTOR_ACCOUNT_NOT_FOUND`。

## 测试

- `pnpm --filter @mediadesk/connectors test`：9 passed（能力矩阵/未登记拒绝、凭据只存引用、明文拦截、字段校验、verify/断开/环境变量优先、manual/停用、删除保留快照、跨账号隔离、损坏文件跳过、非法 ID）。
- 全量：`pnpm test` 623 tests；`pnpm test:coverage` 全仓 lines 83.08% / branches 75.06%；`connectors/src` lines 90.20% / branches 81.18%。
