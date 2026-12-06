# V22-PUB1 发布适配器框架/队列/幂等/重试证据（Issue #49）

- 日期：2026-12-06
- 环境：Windows 本机；**全部离线 fixture 适配器，不发真实请求**。
- 依据：`docs/DEV_SPEC_v2.2.md` §7；ADR-0011。

## 平台能力矩阵（`capabilities.json`）

| 平台 | 默认适配器 | 官方 API | 导出包 | 标题上限 |
| :--- | :--- | :--- | :--- | :--- |
| YouTube | `official_api` | ✔ | ✔ | 100 |
| X | `official_api` | ✔ | ✔ | 280 |
| 抖音 | `export_package` | 需资质 | ✔ | 30 |
| B 站 | `export_package` | 需资质 | ✔ | 80 |
| 小红书 | `export_package` | ✘ | ✔ | 20 |
| 视频号 | `export_package` | ✘ | ✔ | 16 |

- 非 official 平台即使被强制 `official_api` 也降级为 `export_package`；`none` 显示不可用原因，UI 不显示假按钮。
- 标题上限可被 `titleLimits`/`overrides` 覆盖（上线前按官方规则复核）。

## 队列与状态机（`queue-tasks.json`）

- 持久化 `~/.mediadesk/publish/tasks/pt_*.json`；重启可加载；损坏任务跳过不阻断。
- 入队校验：标题上限、视频 + 双封面（16:9/3:4）存在性（经 path-guard）、原创/合集/分区能力、`schedule_at` 合法。
- 并行调度 ≤3（`runDue` 按 `schedule_at` 排序取前 3）；未来任务不执行（`onlyDue=false` 可强制执行）。
- 取消：仅 `queued`；`running`/已完成拒绝。
- 重试：仅网络/5xx/429 可重试；退避 `1m/5m/15m`；`max_attempts ≤3`；认证/400 不重试。
- `uncertain`（平台已接收但回读不确定）：不自动/手动重试，需人工核对。

## 幂等

- `idempotency_key = sha256(platform + account_id + content_hash + schedule_at + title)`。
- 相同键重复入队返回同一 `task_id`（`duplicate=true`），不重复发布；改标题/内容/时间产生新任务。

## 导出包（`export-pt_cd41a4f0/`）

```text
export-pt_cd41a4f0/
  manifest.json          # 平台/标题/标签/原创/合集/分区/定时/校验和
  video.mp4
  cover-16x9.png
  cover-3x4.png
  title.txt / description.txt / tags.json
  platforms/xiaohongshu.json
  README.md              # 人工发布步骤、限制
  checksums.sha256
```

- 校验和：`manifest.checksum` 与 `checksums.sha256` 一致；不含密钥/绝对家目录。
- 只复制本地授权文件；缺媒体 → `MD_PUBLISH_MEDIA_MISSING`；不调用任何平台 API、无网页自动化。

## 测试

- `pnpm --filter @mediadesk/publisher test`：20 passed（队列/并行/定时/取消/幂等/重试/uncertain/导出包/能力矩阵/边界）。
- 全量 `pnpm test`：634 tests；`pnpm test:coverage`：全仓 lines 83.18% / branches 75.17%；`publisher/src` lines 90.12% / branches 81.92%。
