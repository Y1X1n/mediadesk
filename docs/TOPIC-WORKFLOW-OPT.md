# 选题拆解链路调研与优化方案（2026-12-11）

> 起点：用户反馈「感觉全是叙述没有功能逻辑，前端和后端都是」。结论先行：**判断属实，但不是全无逻辑——真逻辑只存在于链路的个别节点（benchmark 矩阵、拆解动作），浏览与决策层大面积是文本展示。** 参照系只学方法（clean-room），不复制代码。

## 1. 参照项目（GitHub 同赛道）

| 项目 | Stars | 核心方法（值得学的部分） |
|---|---|---|
| Jamailar/Beav（原 RedBox） | 2.7k | 最直接的国内同类：**运营日报**（每日 9 点按账号方向生成今日计划，热点按账号匹配度打分，每条带「去创作」直达）、知识库（链接/本地文件夹/Obsidian/Eagle，视频自动下载转写、评论一起存）、爆款批量拆解（多选右键）、素材库 AI 理解后一句话检索、订阅博主每日自动同步 |
| disit-tech/viral-scout | 20（方法论强） | **离群值**：播放 ÷ 创作者中位数（≥3× 为 outlier）；**速度**：每轮快照存 SQLite，下轮算 rise/day；钩子=前 4 秒原文；20 项/100 分创意评分卡；漏斗对比 |
| jutsuhq/reverse-niche-skill | 5（方法论强） | 离群分层（≥1.5/3/5/20×，≤0.3× 为扑街）、干净基线（剔除 <7 天作品）、每千播放互动、互动提升、**疲劳度**（最近 10 条中位数 ÷ 总中位数）、标题模式胜率 |
| CleanCod3Systems/creator-research-mcp | 4（方法论强） | 中位数+MAD 离群、指标历史速度（views/day）、评论聚类出选题（单条评论不成模式，聚类+互动排序）、数字必须有公式出处不许编造 |
| JuneYaooo/social-account-doctor | 413 | 「体检」框架：扫同赛道找对标→拆爆款为什么爆→诊断为什么没人看→出仿写初稿（诊断报告+可执行产出，而非纯叙述） |
| ericciarla/trendFinder | 4.1k | AI 趋势话题发现（轻量） |
| harry0703/MoneyPrinterTurbo / sansan0/TrendRadar / NanmiCoder/MediaCrawler | 148k/64k/72k | 已在 GITHUB-BENCHMARK.md 覆盖（制作流水线/热点推送/采集），本文不重复 |

共同结论：这个赛道的高手项目赢在**相对指标 + 快照速度 + 从分析直达产出**，叙述性报告只是最末端的一步。

## 2. 我们现状体检（按页面）

| 页面 | 真功能逻辑 | 叙述/死胡同部分 |
|---|---|---|
| 超爆选题 Discover | 栏目、排序（最新/点赞/收藏/粉丝原始数）、同步、解析、导出 CSV、状态 | 排序全是原值，没有低粉爆款比/互动率；卡片是文本墙，没有「值得跟」的量化标记 |
| 选题与拆解 Radar | 建库五入口（URL/文本/CSV/JSON/搜索）、星标、简单拆解+角度 CRUD | 素材进库后没有状态机，拆不拆、拆完去哪全靠用户记；二创只有角度 |
| 视频深度拆解 Breakdown | 真链路：拆解/改写产品/送文案/沉淀框架/评论分析 | 8 章节是长篇叙述；**评论分析的选题角度和痛点只是文本块，无立项/去创作动作**；单条作业，无批量、无跨条模式统计 |
| 我的选题 MyTopics | 分组 CRUD、按拆解/评论双状态筛选（pending/both…） | 状态只是两个 JSON 是否存在（有/无），不是阶段流水线；无排序、无优先级，纯分组列表 |
| 跟踪对标博主 Creators | 同步作品、**benchmark 矩阵**（中位数、爆款判定≥2×中位、爆款率、评赞比、月发量——真量化逻辑）、AI 对比报告 | 矩阵只在「勾选对比」时出现，单博主页没有离群标记、疲劳度、速度；作品指标同步覆盖写，无历史快照 → 算不出 rise/day |
| 账号数据/作品明细 | 作品列表+趋势展开 | 趋势是拼出来的文本字符串（「播1.2w · 播3w」），不是图；无离群标记（哪条是超出博主自身基线的爆款一眼看不出） |

**后端共性缺口**：浏览层端点只返回原始行（queryReferencesWhere 直出），相对指标全缺；creator_works 同步是覆盖写、指标历史无表（只有自有渠道有 channel_daily_snapshots，对标博主作品没有）；分析产出（angles、recommendedTopics、breakdown 结论）之间没有自动流转，全靠人工搬运。

## 3. 优化方案（功能逻辑优先，复用现有表与基建）

### P0 相对指标层（纯计算，无 schema 变更，半天级）
- 参考条目计算字段（SQL 或 Go 层统一计算，Discover/Radar/Topics 三页共用）：
  - `lowFanScore = views / fans`（低粉爆款指数，fans>0 才有）
  - `engageRate = (likes+comments+collects+shares) / views`
  - `collectRate = collects / likes`
  - 新增排序：低粉爆款 / 互动率 / 收藏率；前端卡片显示指标徽章（≥阈值高亮）
- 博主作品离群分层（creators.detail / works 明细页）：`outlier = views ÷ 博主作品中位数`（基线剔除发布 <7 天作品；样本 <5 不打标），徽章：≥3× 爆款、≥1.5× 潜力、≤0.3× 扑街（参考 reverse-niche：阈值可在 UI 标注口径）
- 作品趋势文本改迷你柱状图（复用已有 TrendChart 组件，数据仍是 workSnapshots）

### P1 闭环连接件（把死胡同接成流水线，一个里程碑）
- **评论分析→立项**：recommendedTopics 每条加「立项」→ 建选题条目（reference，source=comment_topic，标题=选题，内容=hook+whyItWorks）并可直接「去创作室」建项目；painPoints/unansweredQuestions 同样可一键转创作室（origin=comment，预填门店/产品上下文入口）
- **拆解→角度自动沉淀**：breakdown 完成时服务端自动跑 extractAngles 落 angles 表（现在要用户去 Radar 手动点），角度带来源条目回链
- **批量拆解队列**：Radar/Topics 多选 → `breakdown.runBatch` 顺序执行（复用单条逻辑，逐条回执进度），拆完自动沉淀角度
- **今日选题台**（Home 页或 Discover 顶部卡片，学 Beav 日报）：昨日新增热点中 appear_count≥2 或低粉分高的 Top5 + 订阅博主新作中的离群作品（≥1.5×），每条带「加入选题库」「去拆解」直达动作——这是把已建的趋势数据（v11）变成每日决策入口的一步

### P2 纵深（指标历史与评论采集）
- `creator_work_snapshots` 表（迁移 v12，additive）：每次同步落一行指标快照 → rise/day 速度、疲劳度（近 10 条中位数 ÷ 总中位数）、爆款率趋势进 creators.detail；同步时顺带检出新离群作品打标
- 评论正文采集进库（抖音/小红书，专用 Chrome 登录态）：新表 `work_comments` → analyzeComments 自动带入（不再手动粘贴），评论聚类选题（多条同类评论合并为选题，单条丢弃，学 creator-research-mcp）
- 跨拆解模式挖掘：聚合已存 breakdown 的钩子类型/阶段占比分布 → 框架页面板「我的爆款结构画像」（跟着自己赛道的数据说话）

### 明确不做
- 不引入播放量预测模型（样本不足，离群/中位等稳健统计足够）
- 不做全自动无人拆解（批量仍由用户勾选触发，守人工门禁）
- 不搬 Beav 的素材库 Finder（我们的 references+媒体库已覆盖，去重优先）

## 4. 验收方式（每期）
- P0：三页排序可达、徽章阈值与公式一致（单测覆盖 lowFanScore/engageRate/outlier 基线剔除规则）
- P1：评论选题一键立项后能在选题库/创作室找到对应条目；批量拆解 3 条全成；今日选题台出现 ≥1 条真实条目可直达
- P2：同步两轮后某作品 rise/day 非空；评论自动带入分析不再需要粘贴
