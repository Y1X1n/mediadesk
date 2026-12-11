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
- **当前活动里程碑**：无（里程碑 32 完成：script.save 形状修复 + AI 路径实机验证 + 分发包刷新；抖音/Anthropic 登录按用户要求不再跟进）
- **阻塞 / 失败计数**：无（0/2）

## 里程碑进度（每次只做 1 项）
- [x] 里程碑 1：Go+Wails 骨架 + 前端桥接（设置/账号/数据三页）+ 现有 DB 兼容读写 + 体积/构建实测（2026-12-10 验收通过）
- [x] 里程碑 2：数据域移植（projects/news/radar/topics/creators CRUD 与测试对齐；最终规格见 docs/PRD.md）（2026-12-10 验收通过）
- [x] 里程碑 3：采集链移植（CDP 专用 Chrome、调度、桥协议兼容、粉丝/作品落盘语义对齐）（2026-12-10 验收通过）
- [x] 里程碑 4：发布与媒体移植（publish/cards/media/公众号/剪映草稿/MCP 服务）（2026-12-10 验收通过；AI 标题建议/复盘分析/封面生成与 planEdit 明确归 M5）
- [x] 里程碑 5：AI 原生化（Go 供应商客户端 + 工具循环替换 Node 边车）+ Full 模式独立审计签收（2026-12-10 通过；AI 剪辑计划按用户要求暂缓，订阅 OAuth 后置）
- [x] 里程碑 6：上游 v6.1 能力 Go 化（clean-room 自有实现）：human-gate 三段式判定、YouTube/X 作品采集并入统一 Capture、平台体检 `platformDoctor` 与一键同步 `syncAll`、14 源全网热点引擎（落现有 news 表，schema 不变）、作品明细弹窗（封面/发布时间/指标/快照趋势）与采集表发布时间列（2026-12-10 验收通过）
- [x] 里程碑 7：文案框架库 Go 化（用户自有上游 `frameworks/` 模块移植）：迁移 v6 新增 `copy_frameworks` 表 + `projects.framework_id/fact_inputs_json`、8 个内置框架数据播种（幂等）、CRUD/复制/禁删内置、槽位占比=100 校验、由拆解报告沉淀框架（适配 Go 拆解形状）、必填事实拦截式框架生成（3 版落盘 + 主稿 + 挂接项目）、前端「文案框架库」页（2026-12-10 验收通过）
- [x] 里程碑 8：benchmark 对比 Go 化：迁移 v7 新增 `benchmark_comparisons`/`episode_reviews` 表；确定性对比矩阵（中位点赞/爆款率/评赞比/近30天/最优账号）+ AI 对比报告（校验框架 ID、落库可查历史）、对标页勾选对比 UI（2026-12-10 验收通过）
- [x] 里程碑 9：research Go 化：自研 readability 正文提取移植、HTTP 直连优先+专用 Chromium 渲染兜底全文抓取、搜索后端链（SearXNG→Chromium 多引擎顺延→DeepSeek，attempts 如实记录）、抓取存入选题素材库、资料搜索页（2026-12-10 验收通过）
- [x] 里程碑 10：resolver 深解析 + 麦田导出/复盘 Go 化：页面脚本深解析（抖音 RENDER_DATA/图标指标、小红书 `__INITIAL_STATE__`、YouTube ytInitial*+字幕轨）经 CDP 门面接入 `resolver.resolve`（B站/YouTube 官方优先、失败回退、验证拦截直报）；麦田 `publish.json` v1+发布素材.md 导出、MP4 faststart 检查/一键修复；同龄复盘（1/3/7 天与周报，确定性汇总+可选 AI 洞察+飞书通知，数据源映射 Go v5 快照表）；发布页导出与复盘 UI（2026-12-10 验收通过）
- [x] 里程碑 11：benchmark 页面接口采集层 Go 化（上游 `benchmark/collectors.ts`+`parse.ts` 移植）：短链还原；B站公开接口（card+arc/search，信封错误码判失败）优先、空作品走空间页 CDP 兜底且失败上抛；抖音/小红书主页脚本采集（RENDER_DATA/`__INITIAL_STATE__` 精确粉丝优先、图标裸数字点赞）；YouTube 频道页 ytInitialData 深解析（零 API Key，订阅数/简介/频道 ID/近 30 条）；统一纯解析器（紧凑数字/相对日期/时长）；`creators.syncWorks` 全平台接线（YouTube 有 Key 走官方 API、无 Key 走 CDP）、`addFromUrl` 尽力采集落库；creator_works 补落 cover_url/duration_sec（COALESCE 不覆盖存量）（2026-12-10 验收通过）
- [x] 里程碑 12：Chrome 模式发布壳（用户决策：走 Chrome --app 路线，不借用 Google 证书）：默认启动改为回环服务 + 专用 profile 的 Chrome `--app` 独立窗口（健康探活复用已运行实例、端口 17654 起顺延、`MEDIADESK_CHROME_EXEC` 可覆盖浏览器路径），找不到浏览器回退 Wails 原生窗（`--wails`），`--serve` 无头模式不变；`scripts/package-macos.sh`/`make package` 组装 .app（ad-hoc 签名+运行时加固）并生成 DMG（2026-12-10 验收通过）
- [x] 里程碑 13：不用 Apple 证书分发（用户决策）：打包去除隔离属性、DMG 附 `fix-quarantine.command`（一键解除 quarantine 并重封 ad-hoc 签名，实测清除隔离且验签仍通过）与 `README-INSTALL.txt`；正式 Developer ID 公证明确不做，自动更新后置（2026-12-10 验收通过）
- [x] 里程碑 14：改走麦田式分发（用户决策，取代 12/13 的 .app/DMG 路线）：`make package` 产 zip 包（单二进制+`install.sh`+双击启动器+说明，无签名无 .app）；`install.sh` 一键装到 ~/mediadesk、注册 launchd 守护（com.mediadesk.daemon，开机自启/异常重启/daemon.log）、探活后打开仪表盘，`--uninstall` 可逆卸载；启动器自清隔离属性直开专用 Chrome 窗（2026-12-10 验收通过）
- [x] 里程碑 15：明日之星交接包合入（`~/laowangba-learner/handoff/mediadesk/`）：原样拷入 `materials_import.go`/测试，`materials.importLaowangba`/`materials.status` 分发（hotspot.sources 之前）、来源白名单加 `laowangba`、前端桥接类型与发现页导入按钮；临时库与真实工作区双验：抖音主集新增 1558、小红书 1843、子集收藏夹 549/208/180/132/89、AIHot 新增 1447、热榜 280、博主 11+作品 206，二次导入全部 inserted=0 幂等（2026-12-10 验收通过）
- [x] 里程碑 16：明日之星封面本地化（交接包第二步）：`materials.localizeCovers` 拷 `covers/<dataset>/` 2395 张（108MB）到工作区 `collection/covers/`、按抓取端 sanitizeID 规则匹配改写 1852 条 `cover_url` 为同源 `/media-covers/...`（无存档的 2014 条保留远程链接）；新增同源静态服务（防穿越、图片类型、长缓存）与发现页缩略图；导入默认含 covers 段；真实工作区双跑验幂等并抽样 HTTP 200（2026-12-10 验收通过）
- [x] 里程碑 17：采集链实测修复 + 更新检查：真实页面验证 B站（公开接口 7 条，M11 已验）、YouTube（修复新版 lockupViewModel 解析，实测新增 30 条带封面、订阅数/频道 ID 正确）、小红书（链路通、登录墙下仅取回 1 条）、抖音（未登录资料目录停在登录墙壳，窗口留置人工登录后可重试）；执行器页面跳转重注入兜底、等待超时真报错、读取前验证门复检、昵称兜底去「的抖音」；Chrome 交接秒退识别（已有窗口时服务保持运行）；启动版本检查（GitHub releases 比对，设置页横幅提示，仓库无发布时如实显示无更新）（2026-12-11 验收通过）
- [x] 里程碑 18：api 包按域拆文件（纯搬迁、行为零变更）：1606 行 `api.go` 拆为核心 234 行 + `types.go`（78）/`dispatch.go`（398）/`settings.go`（390）/`accounts.go`（154）/`channels.go`（406），包头注释补文件分工说明；go vet + api 全量测试 + `make check` 全绿（2026-12-11 验收通过）
- [x] 里程碑 19：剩余大文件拆分（纯搬迁、行为零变更）：后端 `radar.go` 1006→五文件（references/radar/discover/topics/angles）、`publish.go` 918→`wechat.go`+`publish.go`；前端设置页 1628→1131（抽 UpdateBanner/DeepseekTools/Asr/Mcp/Feishu 五组件至 `components/settings/`）、发布页 1326→1161（抽 MaitianExportPanel/EpisodeReviewsPanel 至 `components/publish/`）；tsc + `make check` 全绿（2026-12-11 验收通过）
- [x] 里程碑 23（PRD-PERF P1）：性能基线实测（5 万条）+ 索引迁移 v8 + 列表过滤下推 SQL（含 limit 下推）；窄过滤 5–14×、修复“最新 2000 条之外查不到”的正确性悬崖；评分与后续 P2–P5 规划见 `docs/PRD-PERF.md`（2026-12-11 验收通过）
- [x] 里程碑 24（PRD-PERF P2）：采集等待自适应（滚动退避轮询、条件轮询替代固定长睡）+ 修复 `portal.collect` 裸参数形态真 bug；抖音采集同集 16.0s→13.2s（78 条不变）（2026-12-11 验收通过）
- [x] 里程碑 25（PRD-PERF P3）：FTS5 trigram 全文检索（迁移 v9+同步触发器，短词回退 LIKE）+ 服务端 limit/offset 分页 + 发现页 SQL 栏目计数；5 万条库关键词 69ms→9ms、分页页 ~2ms；发现/雷达页“加载更多”（2026-12-11 验收通过）
- [x] 里程碑 26（PRD-PERF P4+P5）：前端按页代码分割（主 chunk 510KB→245KB，gzip 144KB→77KB）+ 打包 `-s -w`（二进制 25MB→17MB，启动就绪 <0.7s）；独立审计（verify/security/simplify）复核中（2026-12-11 验收通过）
- [x] 里程碑 27：独立审计收尾（三路子代理复核）：验证 PASS 的两个尾巴（discover 指标排序下推 SQL、栏目计数随列表刷新）已修；安全低危六项全修（OAuth URL 不再写日志、Anthropic 独立随机 state、脱敏覆盖 oauth 凭据、封面导入拒符号链接+大小上限+serve 评估符号链接、更新链接 https/github 校验、回调 HTML 转义、FTS 关键词去控制字符）；简化项全修（删死代码链/孤儿助手、飞书逻辑去重、frameworks LIKE 转义、discover 条件三方共用、导出 CSV 同过滤+空值防崩、topics 下推、numparse 双入口统一+金测、前端 PAGE_SIZE/appendDedup、ai_handlers 再拆）；`make check` 全绿（2026-12-11 验收通过）
- [x] 里程碑 28：PRD-PERF 缺口收尾：P2 深挖后重定基线（廉价探针实测无收益已回退，抖音采集稳定 ~13.2s/-18% 且条数不变，≥40% 目标作废的测定依据与下限构成写入 PRD）、列表渲染改浏览器原生 `content-visibility:auto` 虚拟化、`countMetric`/`parseCountToken` 迁入 numparse（Truncate/LeadingToken 双语义金测，含亿单位缩放 bug 修复）；`make check` 全绿（2026-12-11 验收通过）
- [x] 里程碑 20：订阅 OAuth 原生实现：凭据以 oauth 条目存本地 secrets（0600）、PKCE S256、回环回调服务（Anthropic 53692 / Codex 1455，端口占用顺延）+手动粘码双通道、Codex 设备码轮询、结构化进度事件（oauth kind WS）、catalog 正确报 supportsOAuth/authType、Resolve 自动刷新临期令牌；Anthropic 用 Bearer+oauth beta 头接入既有调用路径，新增 openai-codex 内置厂商与 Responses 完成路径（accountId 取自 JWT）；单测覆盖 PKCE 向量/回调/交换与刷新 mock/JWT 提取/目录守卫（2026-12-11 代码验收通过，Anthropic 实机登录待用户浏览器授权后确认落库）
- [x] 里程碑 21：OAuth 对齐主流实现（对照 pi-mono/Codex CLI/Gemini CLI 公开做法后用自有代码改写细节）：到期前 60 秒主动刷新（Codex 官方为 5 分钟窗口，Anthropic 沿用存储时 -5 分钟 skew）、刷新被永久拒绝（400/401）自动清除死凭据回落未配置、退出登录先吊销令牌再删凭据；Gemini 订阅 OAuth 不接入（其令牌面向 Code Assist 专用后端而非现有 Google 调用路径）维持 API Key（2026-12-11 验收通过）
- [x] 里程碑 22：本机 Codex 登录态平移（参考喜鹊 magpie 发现本机 sign-in 的做法）：`settings.importCodexLogin` 只读本地文件 `~/.codex/auth.json`（不碰钥匙串）平移为 oauth 凭据（过期时间取 JWT exp）；Codex 后端强制流式 → SSE 消费实现（delta 文本 + completed 兜底工具调用/用量）、max_output_tokens 下限钳制 16、内置模型更新为当前目录（gpt-6.2-astra 等）；真实验证：导入成功且 catalog 报 oauth/configured，`settings.testProvider` 对 openai-codex 真实调用返回 ok（样本 OK，延迟 3.8s）（2026-12-11 验收通过）
- [x] 里程碑 29：前后端对账收尾：拆解页 `breakdown.*` 与短视频文案页 `copy.*` 从移植起未注册后端，本次补适配层接线（`breakdown.go` 拆解存储形状→前端 8 章节 DTO、运行/改写/送文案/评论分析；`copy_workflow.go` 步骤状态机+本地合规扫描（AI 复核可选）+修复落盘+爆款评分/优化）+ `analytics.importFileContent`（CSV 文本导入，前端文件选择器)、`discover.sync`、`radar.importUrl/search`、`settings.copyMcpConfig/saveAsrKey/saveYtdlpPath/testParser/testYoutube/pickWorkspace`（macOS 原生目录选择+落盘 `workspace-root.txt`，下次启动生效，环境变量优先）；后端无前端入口补 UI：`analytics.platformDoctor/syncAll`（自媒体数据页）、`cards.delete/exportMarkdown`、`frameworks.get/update`（编辑复用新建弹窗、内置禁编走复制）、`frameworks.fromBreakdown`（拆解页「沉淀为框架」）、`projects.delete`、`topics.deleteCollection`、`materials.status`（发现页状态行）；裁定保留内部接口不加 UI：`radar.get`（列表已返回完整条目）、`media.readSrt`（字幕时间轴已由素材 ASR 驱动、导出走 exportSrt）、`resolver.parse/resolveCreator`（解析工作流内部件）、`materials.localizeCovers`（导入管线自动调用）；页面重复裁定：发现页=栏目流拉新、雷达页=参考库管理+外部搜索导入、首页=概览跳转、自媒体页=明细操作，职责不重叠不合并；对账脚本复验 FE-no-BE 非事件项清零；`make check` 全绿 + 临时工作区冒烟导入/扫描修复/删除全路径通过（2026-12-11 验收通过）
- [x] 里程碑 30：AI 副驾整体退役（用户决策，评估见对话：23 个工具与页面级按钮重复、模型路由不确定、维护面 647+882 行+两表+WS 事件）：删前端抽屉/Layout 入口（Ctrl+L）/AppContext 状态/桥接事件/types 契约、后端 copilot 会话循环与 tools 工具层、dispatch 五个方法与 BroadcastCopilot；`ScanComplianceHits` 自 tools.go 拆至独立 `compliance.go` 保留（文案页复用）；创作室「交给副驾」按钮删除（与「AI 生成 3 版」重复）；`copilot_sessions/messages` 两表保留休眠（additive 兼容，不删表）；净删 ~2070 行；`make check` 全绿 + 重启冒烟（health ok、copilot.send 返回 ERR_UNSUPPORTED、copy.scan 经 compliance.go 正常命中）（2026-12-11 验收通过）
- [x] 里程碑 31：供应商结构改造全部完成（方案 `docs/PRD-PROVIDER.md`，借鉴 HanaAgent 四层结构、clean-room 自有 Go）：P0 薄定义+注册表搬迁（协议改名、OAuth flow 查表、金测守恒）+ P1 compat 分发器（通用清理 + DeepSeek reasoner 模块，chat/utility 双模式金测）+ P2 生图能力查表与 `models.provider_overrides` 覆盖层（端点替换/隐藏供应商，catalog 统一合并，设置页入口）+ P3 文件式供应商定义（`<UserData>/provider-defs/*.json`，优先级 内置>文件>自定义，协议白名单/禁 OAuth 声明/mtime 缓存）；secrets/models.default/custom_providers 形状零改动；临时工作区冒烟：file 定义注册、隐藏/端点覆盖/清除、ghost 与坏 URL 拒绝全对；真实库重启冒烟 catalog 与 testProvider openai-codex 正常（2026-12-11 验收通过）
- [x] 里程碑 32：形状对账补漏 + AI 路径实机验证（用户指示登录事项暂放一边，先做别的）：复现并修复 `script.save` 前后端入参形状脱节——前端发单对象 `{projectId, content, ...}`（StudioPage/ShortVideoCopyPage 的保存路径），后端按双参取参导致「项目不存在」，创作室手动保存实际不可用；handler 改为双形状兼容并加单对象表单回归测试（同类 `argString(args,0)` 站点审计：accounts.update/testProvider/logout/diagnose 等均已有兜底，无同类问题）；临时工作区 + 真实 Codex 凭据实测全链路：breakdown.runFromText 23s 出 4 阶段报告、frameworks.fromBreakdown 沉淀成功、copy.scan 四命中、copy.score 真实评分（27/待打磨）、copy.optimize 优化并复评 71 分且主稿落盘；`make package` 刷新分发 zip（build/MediaDesk-5.2.0-mac.zip，6.8M，含 install.sh/启动器）（2026-12-11 验收通过）

## 最近一次真实校验记录
- 命令：`make check`（exit 0）+ 临时工作区 serve 冒烟（127.0.0.1:17699）：analytics CSV 导入 2 行/xlsx 拒绝提示、copy.scan 命中根治/百分百/第一名并 applyFixes 替换落盘、topics/cards/frameworks/projects 删除路径、frameworks create→update→get→delete、radar.importUrl 真实抓取、discover.sync 抖音源拉取 50 条；真实工作区只读冒烟：breakdown.list/frameworks.list(8)/materials.status 正常；未配置 AI 时 breakdown.runFromText/copy.score 优雅报错（非 ERR_UNSUPPORTED）
- 结果：exit 0；tsc+vite 构建通过；go vet/test 全过；真实 launchd 冒烟（临时 label/端口/工作区安装→健康检查与仪表盘正常→`--uninstall` 停服并清 plist 已验证，临时配置已还原）；`make package` 产出 build/MediaDesk-5.2.0-mac.zip（13M，内容：二进制/install.sh/启动器/README）；残留：自动更新后置（麦田式安装本身即更新手段：重跑 install.sh 覆盖二进制）；订阅 OAuth 与 AI 剪辑计划按用户要求暂缓
