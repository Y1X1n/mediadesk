# WORK.md（唯一动态工作单，控制在 100 行以内）

## 确认范围（15 行以内）
- **核心场景**：把 Electron+Node 版 MediaDesk 重构为 Go+Wails 单二进制，界面与数据不变、体积从 340MB 降至 50MB 内。
- **输入**：现有 React 前端源码（自旧仓拷入改造）、现有 mediadesk.db v5 与工作区文件、Chrome 专用资料目录登录态。
- **输出与存储**：同一 `MediaDeskWorkspace/mediadesk.db`（schema v5 兼容读写）、同一 `collection/` 快照与 `chrome-profiles/` 目录。
- **界面结构**：沿用现渲染页面与布局；窗口由 Wails WebView 托管，能力经 MediadeskApi 契约（Wails 绑定）调用。
- **技术边界**：Go 服务层按域移植 accounts/projects/settings/news/radar/topics/creators/analytics/publish/media/cards；AI 副驾过渡期经本机 HTTP 调旧 Node pi 边车。
- **采集**：专用 Chrome（CDP 主世界）为唯一采集驱动，资料目录/端口派生规则不变；扩展桥 39271 与令牌格式保持不变。
- **第一版明确不做**：不做全量功能对齐验收、不做 OAuth 订阅登录移植、不做自动更新与签名公证、不改页面视觉与文案。
- **第一版验收标准**：里程碑 1 端到端通过——窗口打开、设置/账号/数据三页真实读写现有数据库、二进制体积实测记录、`make check` 全绿。

## 当前恢复指针
- **分支 / 基线提交**：`main`（新仓，尚无提交；旧仓基线 `ea9ad2e` + 大量未提交采集改动，只读保护）
- **当前活动里程碑**：无（里程碑 6 完成；下一步为发布准备：签名/公证/自动更新）
- **阻塞 / 失败计数**：无（0/2）

## 里程碑进度（每次只做 1 项）
- [x] 里程碑 1：Go+Wails 骨架 + 前端桥接（设置/账号/数据三页）+ 现有 DB 兼容读写 + 体积/构建实测（2026-12-10 验收通过）
- [x] 里程碑 2：数据域移植（projects/news/radar/topics/creators CRUD 与测试对齐；最终规格见 docs/PRD.md）（2026-12-10 验收通过）
- [x] 里程碑 3：采集链移植（CDP 专用 Chrome、调度、桥协议兼容、粉丝/作品落盘语义对齐）（2026-12-10 验收通过）
- [x] 里程碑 4：发布与媒体移植（publish/cards/media/公众号/剪映草稿/MCP 服务）（2026-12-10 验收通过；AI 标题建议/复盘分析/封面生成与 planEdit 明确归 M5）
- [x] 里程碑 5：AI 原生化（Go 供应商客户端 + 工具循环替换 Node 边车）+ Full 模式独立审计签收（2026-12-10 通过；AI 剪辑计划按用户要求暂缓，订阅 OAuth 后置）
- [x] 里程碑 6：上游 v6.1 能力 Go 化（clean-room 自有实现）：human-gate 三段式判定、YouTube/X 作品采集并入统一 Capture、平台体检 `platformDoctor` 与一键同步 `syncAll`、14 源全网热点引擎（落现有 news 表，schema 不变）、作品明细弹窗（封面/发布时间/指标/快照趋势）与采集表发布时间列（2026-12-10 验收通过）

## 最近一次真实校验记录
- 命令：`make check`（里程碑 6）+ 临时工作区 serve 实测（127.0.0.1:17699，仅本机临时端口）
- 结果：exit 0；tsc+vite 构建通过；go vet/test 全过（含新增热点解析器单测：知乎大整数保精度/百度两层嵌套/微博去广告/36氪拼链/GitHub HTML、相对日期、热点源播种幂等与启停持久化、真实 Chrome 主世界注入冒烟）；二进制 24M；实网冒烟：hotspot.sources 返回 14 源、知乎实刷新增 30 条（问题 ID 2113327399152764553 无精度丢失）、B站+36氪+HN 实刷新增 77 条；残留：订阅 OAuth 与 AI 剪辑计划按用户要求暂缓，文件对话框待发布里程碑
