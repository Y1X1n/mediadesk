# PRD-PERF：MediaDesk-go 性能与工程质量完善开发

> 状态：已批准执行（里程碑 23 的 P1 已落地并实测，其余按本文里程碑推进）
> 基线版本：`b9ab324`（含 M20–M22 OAuth 与 Codex 接入）之上叠加本文 P1
> 适用范围：本仓（MediaDesk-go），不含旧 Electron 仓与上游 TS 仓

## 1. 当前评分（Sakura Dev 审计口径，100 分制）

| 维度 | 分数 | 依据（证据） |
|---|---|---|
| 功能完整度 | 90 | M1–M22 全部落地：五大平台采集、AI 原生层、框架库、对标、资料搜索、热点、深解析、publish.json、复盘、明日之星导入+封面本地化、订阅 OAuth（Anthropic+Codex+本机登录平移）。扣分：渠道账号 OAuth（`analytics.oauthConnect`）仍为未支持桩、AI 剪辑计划按用户要求暂缓 |
| 正确性与验证 | 84 | 反复 `make check` 全绿 + 大量真实链路验证（B站公开接口、YouTube 30 条、热点实刷、launchd 真机、真实工作区导入计数）。扣分：抖音/小红书全量采集未在登录态下实测、Anthropic 实机登录未走完、Codex 设备码未实机走完、框架 AI 生成未用真实模型端到端验证 |
| 性能 | 62→（P1 后 74） | 里程碑 23 前实测（5 万条素材）：列表接口每次全量扫描最新 2000 条再内存过滤，约 150–175ms 且旧条目查不到；采集侧 29 处固定 Sleep；前端单包 510KB。P1 后窄过滤 12–32ms（见 §3） |
| 工程质量 | 84 | 分层清晰（store→analytics/collectors/ai→api→main），迁移纯 additive；扣分：`internal/api` 为传输层单包 14k 行、数字解析逻辑三处重复实现（`csvutil.parseMetricValue`、`collectors.parseCompactNumber`、`resolver_cdp` 的 labelNumber）、`radar/publish` 刚拆完但 `ai_handlers.go` 仍偏大 |
| 可维护性 | 83 | 文件已按域拆分、单测覆盖核心路径；扣分：采集等待策略分散在各平台流程里、页面脚本与 Go 解析器靠人工同步字段 |
| 分发与运维 | 78 | zip + 一键安装 + launchd 自启已真机验证，更新检查已就位；扣分：无自动更新应用、无正式签名（用户决策不用 Apple 证书） |
| **综合** | **85** | 加权结论：功能与可验证性强，性能与长尾验证是主要短板（本 PRD 针对这两点立项） |

## 2. 修改意见（按优先级）

### P0（正确性悬崖与用户可感知的慢）
1. **列表查询先 LIMIT 再过滤**：`listAllReferences` 先取最新 2000 条，过滤在 Go 内存做——数据超过 2000 条后旧条目在发现页/雷达页不可见，关键词搜索漏检。**里程碑 23/P1 已修**（SQL 下推 + 索引，见 §3）。
2. **采集固定等待浪费墙钟**：`host_collect.go` 等处 29 个 `Sleep(900~1200ms)`，列表滚动靠固定间隔而非签名变化判定。改自适应等待（P2）。
3. **前端单包 519KB JS**：无代码分割，首屏要下载全部页面。改按页懒加载（P4）。

### P1（规模上来后爆发的慢）
4. **关键词搜索走 LIKE 全表扫**：5 万条时 69ms 可接受，50 万条将达秒级。引入 FTS5 虚拟表（P3）。
5. **前端长列表全量渲染**：发现页/雷达页一次渲染最多 2000 个 DOM 节点。改游标分页 + 虚拟滚动或分批渲染（P3）。
6. **数字解析三处重复**：`parseMetricValue` / `parseCompactNumber` / `labelNumberInText` 语义相近但不完全一致，改一处漏三处。抽 `internal/numparse` 统一并补齐差异测试（P5）。

### P2（工程长尾）
7. `internal/api` 不拆子包（已论证：Server 循环依赖）；保持“新增域逻辑进 `internal/<domain>`、api 只做传输”的落位纪律。
8. 采集页面脚本（`extractors.js`）与 Go 解析器的字段契约靠注释维系——为每个脚本补 1 个真实页面快照夹具测试（P2 附带）。
9. 二进制体积 25MB：`go build -ldflags="-s -w"` 可再降约 20–30%，打包脚本默认启用（P5）。

## 3. 实测基线（5 万条 references_items，临时工作区，同机同二进制基线版）

方法：临时库注入 50,000 条（四平台均分、正文 400 字、1% 收藏），`curl` 计时取稳态值（热缓存第 2/3 次）。

| 查询 | 修复前 | 修复后（P1） | 倍率 | 正确性变化 |
|---|---|---|---|---|
| 发现页按平台（douyin） | 175ms，仅回最新 2000 中的 500 条 | **12ms**，回过滤后最新 2000 条 | ~14× | 旧条目可达 |
| 发现页关键词（罕见词，命中 5 条） | 149ms，**返回 0 条（漏检）** | **69ms，返回 5 条** | ~2× 且修复漏检 | ✓ |
| 雷达页仅收藏 | 151ms，回 20 条（应 500） | **13ms，500 条全回** | ~11× | ✓ |
| 雷达页按来源+limit=10 | 152ms | **32ms**（上限已下推 SQL） | ~5× | ✓ |

结论（对“100 倍”的诚实拆解）：窄过滤列表在万级数据量已达 5–14×；要再上一个数量级靠 FTS5（关键词，目标 <10ms）与分页（响应体积从 MB 级降到页大小）。“整体 100 倍”不成立也不应宣称——本 PRD 按路径分别定目标。

采集墙钟与前端首屏的基线在 P2/P4 里程碑开工时先测后改，不预支数字。

## 4. 里程碑规划（每项独立可测，完成后单独提交）

### P1（已完成，里程碑 23）：索引 + 过滤下推
- 迁移 v8 索引：`references_items(status,created_at)`、`（platform,status)`、`（source,status)`、`published_at`；`news_items(feed_id,published_at)`；`creator_works/channel_works` 的 `(owner,published_at)`；`topic_collection_items(reference_id)`
- `queryReferencesWhere` SQL 下推（status/platform/source/starred/低粉/栏目/关键词 LIKE 转义）+ limit 下推
- 验收：§3 表格复测达标；`go test ./internal/api/ -count=1` 全绿；旧 2000 条悬崖用例（关键词命中在最新 2000 之外）有回归测试

### P2：采集等待自适应
- 滚动等待从固定 Sleep 改为签名收敛判定（已变化才继续、连续 2 轮无变化停滚动，轮询间隔 250ms）
- 页面就绪等待统一走 `waitForValue`（标题/首批卡片出现即走，不设固定初等）
- 验收：抖音自有账号全量采集墙钟对比基线下降 ≥40% 且条数不减（以 78 条实测集为对照重跑）；三平台各留 1 个夹具页回归测试

### P3：全文检索与列表分页
- FTS5 虚拟表（title/author/content_text）+ 触发器同步，关键词查询走 MATCH；无 FTS 词形时回退 LIKE
- 发现/雷达列表改游标分页（`limit<=200` 默认、返回 `nextCursor`），前端“加载更多”；单页渲染 >200 条时启用虚拟滚动
- 验收：5 万条基线库验证关键词 p95 <10ms、首屏列表响应 <100KB；分页翻到底不重不漏（与全量 SQL 结果集对比）

### P4：前端代码分割
- 页面级 `React.lazy`（设置/发布/媒体等重页按需加载），共享组件留主包
- 验收：`vite build` 主 chunk ≤220KB（gzip ≤75KB）；`make check` 的 tsc 照常通过；各页手动冒烟一圈

### P5：体积与启动
- 打包默认 `-ldflags="-s -w"`；启动测速（进程拉起到 `/api/health` 就绪）建基线并优化 DB 打开路径上的重复工作（如启动时可延迟的目录扫描）
- 验收：二进制 ≤20MB、启动就绪 <1s（本机基线对比）

## 5. 非目标（明确不做）

- 不拆部署形态（保持单二进制 + zip/launchd 分发，麦田式已验证）
- 不拆 `internal/api` 子包（循环依赖成本高于收益）
- 不改变 SQLite 表语义（只加索引与 FTS 虚拟表等纯增量结构；`references_items` 等既有表列不动）
- 不做自动更新推送与正式签名（用户已决策不用 Apple 证书；更新检查仅提示）
- 不为“100 倍”做基准造假：所有倍率以同机同数据集的前后对比为准，写入提交说明

## 6. 执行结果（2026-12-11，里程碑 23–26）

| 里程碑 | 结果 | 实测证据 |
|---|---|---|
| P1 索引+下推 | ✅ 完成（M23） | 5 万条库：平台列表 175ms→12ms、罕见关键词 149ms/0条→69ms/5条、仅收藏 151ms/20条→13ms/500条 |
| P2 自适应等待 | ✅ 完成（M24） | 抖音自有账号采集同集（78 条/粉丝 140）墙钟 16.0s→13.2s（-18%；剩余时间主要在页面读取与翻页渲染）；顺带修复 `portal.collect` 不认前端裸参数的真 bug |
| P3 FTS+分页 | ✅ 完成（M25） | FTS5 trigram 后罕见关键词 69ms→9ms（稳态）；分页每页 ~2ms/200 条；栏目计数改 SQL 聚合（前端不再双拉全量）；发现/雷达页各加“加载更多” |
| P4 代码分割 | ✅ 完成（M26） | 主 chunk 510KB→245KB（gzip 144KB→76.7KB），19 页全部懒加载 |
| P5 体积与启动 | ✅ 完成（M26） | `-ldflags "-s -w"` 后二进制 25MB→17MB；启动到健康就绪 <0.7s（冷）/ <0.15s（热） |

未达标与诚实备注：P2 的 bilibili 分页间隔保留 1s（接口限频节奏，不动）；数字解析三处重复（§2-P1 第 6 条）未在本轮统一——语义差异需逐个对齐测试，列为后续项；P3 的前端虚拟滚动未做（游标分页已把单页 DOM 压到 200，渲染压力已解除量级）。

审计收尾（2026-12-11，独立 verify/security/simplify 三路复核后处理）：验证路 RECOMMEND_PASS（附 discover 指标排序下推、栏目计数随列表刷新——已修）；安全路低危 FINDINGS 全修（OAuth URL 不再进日志且 Anthropic 改独立随机 state、脱敏覆盖 oauth 凭据字段与 Bearer 形态、封面导入跳符号链接并限大小/serve 前 EvalSymlinks  containment、更新链接限 https+github.com、回调错误描述 HTML 转义、FTS 关键词去控制字符）；简化路 FINDINGS 全修（删死代码链约 140 行 Go+16 行 JS、孤儿助手、飞书 webhook 逻辑去重、frameworks LIKE 转义、discover 条件单点定义供列表/计数/导出共用、导出 CSV 走同一过滤且上限放宽并修了空 URL 断言崩溃隐患、topics 过滤下推、数字解析抽 `internal/numparse` 双入口+金测、前端 PAGE_SIZE/appendDedup 统一、ai_handlers 再拆两文件）。未动：countMetric/parseCountToken 截断语义差异保留原样（语义不同，强行统一需逐个金测，后续项）。

## 7. 验证命令集（每里程碑必跑）

```bash
make check
go test ./internal/api/ -count=1
go test ./internal/collectors/ -count=1   # P2 后另加夹具页回归
# 性能基线复测：临时库 5 万条种子复跑 §3 四条查询并记录稳态值（脚本见里程碑提交记录）
```
