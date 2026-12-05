# DSH-MediaDesk v2.0 PRD 分析（独立智能体 APP 版）

- 状态：需求分析基线（供 Team Leader 决策、任务拆解使用）
- 依据：`docs/PRD_v2.0.md`、用户已确认决策、pi 官方文档与 npm registry（核验日期 2026-12-05）
- 范围：只做需求、边界、风险与 Sprint 1 范围；实现设计与命令细节见 `docs/DEV_SPEC.md`

## 0. 结论摘要

1. 产品不是"短视频工具箱"，而是**一张制片单贯穿编导 6 步 SOP 的状态机工作台**。三件套（`handbook.json`、`public_pool/`、`sheet.json`）是唯一真相源，所有模式与步骤都围绕它读写。
2. 独立 APP 的正确分层是：**确定性领域层（core + `mdesk` CLI）** 负责契约、文件、状态、校验；**Agent 层（pi SDK）** 负责会话、模型路由、提示词与工具调用；**Electron 桌面层**只做交互与编排，不承载业务规则。
3. **LLM 永远不直接写业务文件**。模型只能调用 `mdesk_*` 自定义工具；工具内部走 core 的 Zod 校验、路径守卫、锁与原子写；剪辑指令必须通过确定性 `edit_plan` 校验器。
4. pi 的真实形态与用户原始假设不同：npm 上不存在 `@earendil-works/pi` 包；实际包为 `@earendil-works/pi-coding-agent` 等，最新 `1.8.0`（`0.74.2` 仅存在于 `legacy-node20` dist-tag），要求 Node `>=22.19.0`，MIT。Sprint 1 应锁 `1.8.0`。
5. pi 支持 ChatGPT 订阅 OAuth（provider `openai` / `openai-codex`），凭证落在 agent 目录的 `auth.json`；可通过 `PI_CODING_AGENT_DIR` 或 SDK `agentDir` 隔离到 `~/.mediadesk/pi-agent`，满足"token cache 不入库"。
6. Sprint 1 必须是**离线、不调用真实 LLM** 的骨架：`doctor` 默认只做结构检查（仅显式 `--online` 时做无凭证端点可达性），`corpus add`、`sheet new` 只做确定性写入，桌面只读展示 6 步看板；写稿、生图、剪辑、ASR、剪映写入全部不在 Sprint 1。
7. PRD 的 Sprint 1 验收"doctor 全通道绿灯"与"不调用真实 LLM"冲突。本分析建议拆成：**离线结构绿灯（Sprint 1）** + **认证/模型联通性绿灯（Sprint 2）**，并显式标记为需 Team Leader 确认的重定义。

## 1. 产品目标、用户与成功标准

### 1.1 产品目标

- 把编导从"多个割裂工具 + 手工传文件"收敛为**单条视频、单张制片单、6 步状态推进**。
- 用账号手册统一人设、口癖、违禁词与剪辑规范，保证同一账号跨视频风格稳定。
- 用公海骨架复用爆款结构，但不复用具体文案，降低跨号同质化。
- 用确定性校验和人工把关（HITL）控制 LLM 幻觉，尤其是剪辑时间戳、素材路径、时长与字幕。
- 多账号（Mode-1/2/3）物理隔离，支持并发推进而不串味。

### 1.2 目标用户

| 用户 | 典型场景 | 关键诉求 | 不能接受 |
| :--- | :--- | :--- | :--- |
| 老板/门店 IP（Mode-1） | 同城引流、门店真实故事 | 真实环境声、门店细节、团购/定位钩子 | 假大空、模板腔、丢失现场感 |
| 垂直博主（Mode-2） | 个人观点、商单、橱窗 | 稳定风格、金句、高密度切气口 | 风格漂移、AI 味、观点被改写 |
| 矩阵操盘手（Mode-3） | 多子号日更起号 | 骨架复用、产能、跨号查重 | 子号互相抄、账号间数据串写 |
| 编导/剪辑协作者 | 拍前筹备、实拍、粗剪、复盘 | 上下文完整、少手工搬运、可回退 | 模型编造时间戳、剪映打开报错 |

### 1.3 成功标准（产品级）

- 任意步骤都能从同一张 `sheet.json` 恢复完整上下文，不需要用户重复描述。
- 每个步骤产物可独立检查、可人工修改、可被下一步读取。
- 同一账号的所有产物风格一致；不同账号的目录、上下文、锁互不干扰。
- 剪辑指令 100% 通过确定性校验后才允许进入剪映桥接层。
- Sprint 3 起，真实剪映草稿打开零报错、音画同步、人工微调 ≤10 分钟（依赖真实环境验收）。

## 2. Mode-1/2/3 差异与隔离要求

| 维度 | Mode-1 老板/门店 IP | Mode-2 个人垂直博主 | Mode-3 多账号矩阵 |
| :--- | :--- | :--- | :--- |
| 核心 KPI | 到店核销、私信留资、同城曝光 | 完播、互动、商单/橱窗转化 | 日更产能、骨架复用率、起号成功率 |
| 账号手册重点 | 门店真实细节库、老板口语、团购/定位 CTA | 观点立场库、风格卡、软植入话术 | 各子号独立人设/口癖 + 跨号查重 |
| 剪辑规范重点 | 保留真实环境声，少花哨 SFX | 高密度切气口、金句花字 | 骨架一致但表达必须差异化 |
| 隔离重点 | 门店事实不得跨店复用 | 个人观点不得跨号复用 | 公海骨架共享，子号数据只读查重 |

**隔离要求（验收必须可验证）：**

1. 每个账号一个物理目录 `workspaces/{account_id}/`；手册、语料、制片单全部在目录内。
2. Agent 会话只能注入当前账号的 `handbook.json`、当前 `sheet.json`、当前账号语料与只读公海；不得注入其他账号内容。
3. core 提供 `resolveAccountPath(root, accountId, rel)`，任何账号内读写都必须经过该守卫；通用路径 API 不得接受跨账号相对路径。
4. 公海 `public_pool/` 对所有账号**只读**；写入公海只能由 `radar fetch` / `deconstruct` 等全局命令完成（Sprint 2+）。
5. **Mode-3 查重的例外**：跨子号查重需要读其他子号的近 14 天脚本。建议在 `handbook.json` 增加可选 `matrix_group_id`，仅允许**同一 matrix group 内只读**，禁止写入；该能力 Sprint 2 实现，Sprint 1 只落字段与测试钩子。
6. 桌面默认一次只展示一个账号；"全部账号"视图如后续增加，必须只读且明确标识。

## 3. 领域模型

### 3.1 实体关系

```mermaid
flowchart LR
  A[Account<br/>handbook.json] --> C[Corpus<br/>corpus/*]
  A --> S[Sheet<br/>sheet.json]
  P[Public Pool<br/>radar / benchmarks / frameworks] -.只读注入.-> S
  S --> SP[Step 1..6 产物<br/>script_final / prep / asr / edit_plan / review]
  S --> E[edit_plan.json]
  E --> V[确定性校验器]
  V --> J[剪映母版草稿 + 桥接写入]
  S --> R[review.json]
  R -.learned_patterns 回写.-> A
```

### 3.2 制片单状态机（唯一主线）

**状态定义**：`status` 表示"最近完成的阶段闸门"，不是"当前正在编辑的步骤"。

| 状态 | 含义 | 进入条件（全部满足） | 允许的下一步 |
| :--- | :--- | :--- | :--- |
| `1_brief` | 立项信息已落盘，等待人工确认 | `step1_brief.core_story` 非空；目录已创建 | `2_scripted`（需 `confirmed_at`） |
| `2_scripted` | 已生成 3 版并选定终稿 | 手册人设/受众已填（非占位）；`step2_script.selected_final` 文件存在；`deai_passed=true` | `3_prepped` |
| `3_prepped` | 提词器、拍摄清单、配图就绪 | `teleprompter_file`、`shot_list_file` 存在；配图路径存在 | `4_shot_asr` |
| `4_shot_asr` | 剪映字幕已直读入账 | 草稿名非空；`asr_segments_file` 存在且段数 > 0；原片时长已记录 | `5_edited` |
| `5_edited` | AI 导演指令已校验并生成草稿 | `edit_plan_path` 存在且校验通过；`output_jianying_draft` 已记录；原片时长已知 | `6_reviewed` |
| `6_reviewed` | 发布数据与复盘已归档 | `review.json` 存在；发布链接与 72h 指标已填 | 终态（可 reopen） |

**转移规则：**

- 只允许逐级向前，不允许跳步；每次转移写入 `status_history`（`from`、`to`、`at`、`reason`）。
- 回退只允许"重开上一步"（`reopen`），必须带原因，保留既有产物，不删除文件；Sprint 2+ 实现。
- 所有状态变更在账号/制片单锁内完成，写 `sheet.json` 使用原子写。
- 状态与产物必须一致：若产物被手工删除，下一次读取标记 `invalid` 并拒绝推进，而不是自动降级或伪造。

**ID 与命名：**

- `account_id`：`^[a-z][a-z0-9_]{2,31}$`，显示名可中文，目录名只用 ID。
- `sheet_id`：新写入使用 `YYYYMMDD_HHmmss_<4hex>`；读取兼容 PRD 示例 `YYYYMMDD_NNN`。
- `corpus_id`：`c_<sha256 前 8 位>`，同账号内按内容哈希去重。
- 所有 JSON 内资源路径使用 POSIX 相对路径，禁止绝对路径、盘符、反斜杠、`..` 逃逸。

### 3.3 6 步 SOP：输入 / 处理 / 产物 / 人工把关

| 步骤 | 命令（当前/规划） | 自动输入 | 处理 | 产物 | 人工把关（HITL） | 失败与回退 |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| 1 立项定调 | `mdesk sheet new`（S1） | `--idea`、账号手册、公海骨架、账号语料 | S1 只做确定性落盘与合法性校验；不生成骨架/语料推荐（由 `--framework`/`--corpus` 人工指定或留空），推荐能力放 S2 | `sheet.json`（`1_brief`） | 确认 `goal_type`、核心事实、骨架与语料 | 账号/骨架不存在、内容为空 → 退出码 1 |
| 2 写稿定稿 | `mdesk sheet script`（S2） | 手册、去 AI 词库、公海骨架、语料 | 3 版并行；正则硬清洗 + 独立质检 Agent 重写；Mode-3 跨号查重 >35% 重写 | `variants/*.md`、`script_final.md` | 3 选 1，出声朗读微调后锁定 | 模型失败保留旧稿；查重失败拒绝定稿 |
| 3 拍前筹备 | `mdesk sheet prep`（S2） | 终稿、手册、provider 路由 | 剥离景别生成提词器；抽补拍清单；按 `[配图]` 标记生图 | `prep/teleprompter.txt`、`prep/shot_list.md`、`prep/*.png` | 手机开拍；淘汰发虚配图 | 图片生成失败可重试；不得用占位图冒充 |
| 4 实拍字幕 | `mdesk sheet sync-asr`（S3） | 剪映草稿目录、草稿名 | 解析 `draft_content.json` 文本轨，得到毫秒级字幕 | `asr.json`、`step4_asr` 计数 | 在剪映点一次"识别字幕" | 草稿版本不兼容 → 明确报错并给版本号 |
| 5 导演重剪 | `mdesk sheet edit`（S3） | 终稿、字幕、配图、剪辑规范 | 导演模型输出 `edit_plan`；确定性四项校验；失败回传模型自修 ≤2 次；克隆母版写轨 | `edit_plan.json`、新剪映草稿 | 阅读重排摘要；5–10 分钟 BGM/微调 | 校验不过不得写草稿；保留上一版草稿 |
| 6 发布复盘 | `mdesk sheet finish` / `review`（S4） | 成片台词、72h 数据 | 生成标题/话题/封面大字/置顶评论；复盘归因；写回 `learned_patterns` | 发布文案包、`review.json`、手册更新建议 | 确认是否固化新规范 | 数据缺失允许暂存，不伪造指标 |

## 4. 职责边界与禁区（必须写进 Review 清单）

| 层 | 负责 | 明确禁止 |
| :--- | :--- | :--- |
| 桌面 UI | 6 步看板、账号切换、任务状态、人工确认入口、日志展示 | 不写业务规则；不直接读写文件；不持有 API key |
| Agent 层（pi） | 会话、模型路由、提示词组装、工具调用、预算守卫 | 不直接写 `sheet.json`/`edit_plan.json`；不执行 `bash`/`write`/`edit`；不跨账号读 |
| 领域层（core/CLI） | Schema、状态机、文件、锁、路径守卫、确定性校验、剪映桥接 | 不调用 LLM；不做叙事决策；不自研 ASR/视频渲染 |
| 剪映 | 原生字幕识别、母版样式、最终渲染导出 | 不让剪映机械功能替代叙事决策 |
| LLM | 拆解、写稿、去 AI 味、导演重排、文案 | 不生成剪映底层复杂特效 JSON；不编造时间戳/素材路径 |

**红线：**

- 不自研 Whisper/云端 ASR；字幕以剪映原生识别为源。
- 不自研视频渲染/合成；输出剪映草稿，由剪映导出。
- `edit_plan.json` 必须是模型与剪映桥接层之间的唯一接口；任何写草稿动作必须先过校验器。
- 任何"模型直接返回 JSON 文本再落盘"的路径都视为违规；应通过带 `outputSchema` 的工具或 core 校验后写入。

## 5. 从 DSH 插件到独立 Agent APP 的差异

| 维度 | DSH 插件形态（PRD 原假设） | 独立 APP（本轮目标） | 处置 |
| :--- | :--- | :--- | :--- |
| 宿主 | DeepSeek Harness `apply(ctx)` | Electron 主进程 + 渲染进程 + Agent 子进程 | **替换** |
| 看板 | DSH 侧边栏面板 | React 桌面工作台 | **替换** |
| 并发 | DSH Orca 拉起 `mdesk` 子进程 | 应用任务队列 + 子进程（S2+） | **保留原则，替换实现** |
| CLI | `mdesk` | `packages/cli` 同名命令 | **保留并重构** |
| 数据 | 三件套 + 公海 | 同模型；路径改为工作区根相对路径 | **保留，适配路径** |
| LLM 接入 | DSH 宿主模型 | pi SDK 会话 + provider 路由 | **替换** |
| 鉴权 | DSH 本地 OAuth | pi OAuth（`openai`/`openai-codex`）+ 环境变量 API key | **替换，缓存隔离** |
| 提示词 | `prompts/*.md` | 保留，由 Agent 层组装 | **保留** |
| 剪映桥接 | `src/bridges` | `packages/core` 内 bridge 模块 | **保留，延后 S3** |
| 定时任务 | DSH 定时 | 应用内调度（S4） | **替换，延后** |
| 打包/更新 | DSH 插件分发 | electron-builder + 后续签名/更新 | **新增** |

**必须保留的产品资产：** 三件套模型、6 步 SOP、人工把关点、双通道模型路由、去 AI 味两阶段、剪辑规范字段、EDL 四项硬校验、母版草稿继承思路。

**必须替换的宿主假设：** `apply(ctx)`、DSH 面板、DSH 会话、DSH OAuth、DSH 任务调度、DSH 文件根目录。

**必须新增的能力：** 独立会话/工具层、桌面 IPC 与权限边界、任务队列与崩溃恢复、应用级日志/预算账本、安装包与版本升级、离线降级。

## 6. pi 内核定位与分层

### 6.1 分层

```text
┌─────────────────────────────────────────────┐
│ Electron Renderer（React）                   │
│  只读看板 / 表单 / 人工确认 / 状态展示        │
└───────────────▲─────────────────────────────┘
                │ 类型化 IPC（Zod 校验，白名单）
┌───────────────┴─────────────────────────────┐
│ Electron Main                                │
│  窗口、IPC、任务编排、子进程生命周期          │
└───────────────▲─────────────────────────────┘
                │ 进程边界（自有 stdio JSON-RPC，S2+）
┌───────────────┴─────────────────────────────┐
│ Agent Host（pi SDK）                         │
│  会话 / 模型路由 / 提示词 / 自定义工具        │
└───────────────▲─────────────────────────────┘
                │ 只调用领域服务，不直接写文件
┌───────────────┴─────────────────────────────┐
│ Domain（packages/core + mdesk CLI）          │
│  Schema / 状态机 / 路径守卫 / 锁 / 校验 / 桥接│
└─────────────────────────────────────────────┘
```

### 6.2 Agent 层职责

- 每个"步骤执行"创建一次短生命周期会话（或按 sheet 恢复），上下文 = 当前账号手册 + 当前 sheet + 本步所需产物 + 公海只读片段。
- 模型路由由 `providers.json` 的 `task_routing` 决定；预算守卫在请求前检查当日额度与单 sheet 图片上限。
- 工具清单（Sprint 1 只注册、不调模型）：`mdesk_doctor`、`mdesk_account_init`、`mdesk_corpus_add`、`mdesk_sheet_new`、`mdesk_sheet_get`、`mdesk_sheet_list`。后续步骤工具按同一命名空间扩展。
- **禁用内置工具**：会话以 `noTools: true` 启动，仅保留 `mdesk_*` 自定义工具；不向模型暴露 `bash`/`read`/`write`/`edit`。
- 工具的 `execute` 直接调用 core service（与 CLI 共用同一实现），参数用 TypeBox 定义（pi 原生），返回值含 `content` 与结构化 `details`；校验失败返回 `isError` 并把错误码/修复建议交给模型。
- 会话默认 `SessionManager.inMemory()`（Sprint 1 冒烟），生产会话持久化位置在 Sprint 2 决策，不能写进工作区、不能入库。

### 6.3 领域层职责

- 所有 Schema、默认值、状态转移、产物一致性、路径守卫、锁、原子写、日志脱敏。
- `doctor` / `account init` / `corpus add` / `sheet new` 的完整行为与退出码。
- `edit_plan` 校验器与剪映桥接（S3）。
- 领域层不依赖 pi、不依赖 Electron、不发起 LLM 请求。

### 6.4 为什么不让 LLM 直接操作文件

- 幻觉时间戳、路径、图片引用是 PRD 明确要防的风险；工具化 + 校验器是唯一可验证的拦截点。
- 工具化让每次写操作可审计、可加锁、可回滚、可做路径逃逸检查。
- 桌面/CLI/未来 API 共用同一领域实现，避免行为分叉。

## 7. PRD 中的缺口与需要重定义的点

| # | PRD 现状 | 问题 | 本分析建议 |
| :--- | :--- | :--- | :--- |
| G1 | Node.js 20+；pi 实际要求 `>=22.19.0` | 版本冲突 | 统一 Node `>=22.19.0`，Sprint 1 CI 用 Node 24 |
| G2 | 用户口述 pi `v0.73.x`；npm 实际 `1.8.0`，`0.74.2` 仅 legacy tag | 版本假设错误 | 锁 `1.8.0`；升级需 ADR + 契约测试 |
| G3 | OAuth 缓存 `~/.dsh-mediadesk/gpt_oauth.json` | 与 pi 的 `auth.json` 机制不一致 | 用 `PI_CODING_AGENT_DIR=~/.mediadesk/pi-agent`，缓存 `auth.json`；不入库 |
| G4 | `sheet.json` 示例含绝对路径 `/Videos/...` | 与"禁止绝对路径入库"冲突 | 资源路径一律相对；外部原片复制/链接到 `sheets/{id}/media/`（S3 决定硬链接或复制） |
| G5 | `status` 语义未定义（当前步还是已完成步） | 状态机无法验收 | 定义为"最近完成闸门"；每步增加确认时间戳作为人工闸门 |
| G6 | Sprint 1 要求"doctor 全通道绿灯"，但本轮不调用真实 LLM | 验收自相矛盾 | Sprint 1 离线结构绿灯 + 可选无凭证可达性；认证/模型绿灯移到 S2 |
| G7 | Mode-3 跨子号查重 vs "禁止跨账号读写" | 隔离规则冲突 | `matrix_group_id` 显式只读例外，S2 实现 |
| G8 | `task_routing` 的 `claude-sonnet`/`gpt-5` 不是稳定模型 ID | 运行时可能解析失败 | 格式校验只保证 `channel:model_id`；启动时由 pi 模型目录解析，失败给出可操作错误 |
| G9 | 剪映草稿 JSON 结构随版本变化 | 桥接层脆弱 | 版本检测 + 母版策略 + 明确支持矩阵；真实验收放 S3 |
| G10 | DSH 插件 API（`apply(ctx)`）与 Orca 并发 | 独立 APP 无此宿主 | 全部替换；并发改为应用任务队列 + 子进程/工作线程 |

## 8. 关键风险与未决问题

| 风险 | 影响 | 概率 | 建议处理 | 决策时点 |
| :--- | :--- | :--- | :--- | :--- |
| pi 版本/API 快速演进（1.x 频繁发版） | 工具/会话 API 破坏，升级成本高 | 高 | 锁 `1.8.0`；pi 适配集中在 `pi-extension` 包；升级必须过冒烟与契约测试；记录 ADR | S1 定版，S2 评估升级 |
| GPT/Codex OAuth 在桌面内落地 | 无法用订阅额度；只能退回 API key | 中高 | 优先复用 pi OAuth 助手；降级路径为在 `PI_CODING_AGENT_DIR=~/.mediadesk/pi-agent` 下完成一次登录（不污染 `~/.pi/agent`）；S2 做应用内引导，不阻塞 S1 | S2 |
| `openai-codex` 与 `openai` 模型能力差异 | 创意写作可能不适合 Codex 通道 | 中 | 文本任务默认 `openai`（ChatGPT 订阅 API 模型），Codex 仅备选；S2 实测后写路由 | S2 |
| ChatGPT 订阅生图能力未核实 | S3 封面/配图可能不可用 | 中 | 保留 OpenAI-compatible 图像 API 作为主/备通道；S3 前做可行性验证 | S3 前 |
| 剪映草稿格式/版本变化 | 字幕直读、轨道写入失败 | 高 | 启动时读版本并记录；仅支持已验证版本；失败快速报错；母版继承降低影响；真实剪映验收为硬门槛 | S3 |
| Windows 路径/锁/编码 | 文件冲突、写入损坏、中文乱码 | 中高 | 统一 UTF-8；POSIX 相对路径入库；`realpath` 包含性检查；原子写；锁文件 + 陈旧锁回收；Windows CI | S1 |
| API 成本失控 | 用户账单超预期 | 中 | 预算守卫在 Agent 层强制执行；每日账本；单任务重试上限；日志记录 usage | S2 |
| 桌面 IPC/提示词注入 | 越权读写、跨账号泄露 | 高 | 渲染进程 sandbox + 无 Node；IPC 白名单 + Zod；Agent 无内置工具；路径守卫；不执行模型生成的命令 | S1/S2 |
| Mode-3 查重破坏隔离 | 子号串味或误写 | 中 | 显式 matrix group；只读接口；审计日志；单测覆盖跨组拒绝 | S2 |
| 真实剪映验收依赖用户机器 | 排期不可控 | 高 | S1/S2 不依赖；S3 提前锁定用户机器、剪映版本与一条真实草稿；证据入 `docs/evidence/` | S3 前 |
| 数据损坏/误删 | 制片单丢失 | 中 | 原子写；不自动删除；重开保留历史；工作区可由用户自行 git 管理 | S1 起 |

### 仍需用户/Team Leader 拍板（附推荐默认）

| 问题 | 推荐默认 | 影响/代价 |
| :--- | :--- | :--- |
| Sprint 1 `doctor` 是否必须真实联通模型？ | **否**：离线结构绿灯；`--online` 仅做无凭证端点可达性；认证/模型绿灯 S2 | 与 PRD 原文"Sprint 1 全通道绿灯"不同；换来可在无密钥环境验收 |
| 桌面 Sprint 1 是否允许新建制片单？ | **否**：只读看板；创建走 CLI，S2 接表单 | 骨架更聚焦；演示性稍弱 |
| 看板形态：6 列看板 vs 单张 6 步 stepper？ | **混合**：中间 6 列看板，右侧 inspector 内 6 步 stepper | 兼顾矩阵总览与单条上下文；实现量略增 |
| pi 版本按 0.73.x 还是 1.8.0？ | **1.8.0**（实际最新、Node 22.19+） | 与用户口述不符；需确认是否接受 |
| Mode-3 跨子号查重是否允许只读跨账号？ | **允许，仅同 `matrix_group_id`，只读** | 需要显式分组字段与审计；换来查重可行 |

## 9. Sprint 1 范围与非目标

### 9.1 范围内（可离线验收）

- TypeScript monorepo 骨架、统一错误模型、结构化日志、命令自动发现。
- 四类核心契约（`providers` / `handbook` / `sheet` / `edit_plan`，另含 `review`、`corpus`）的 Zod Schema 与类型导出。
- `mdesk doctor`：Node/根目录/配置/权限/目录/认证"存在性"检查，JSON 输出，稳定退出码。
- `mdesk account init`（为满足 PRD "两个隔离账号"验收而补充）：生成合法 `handbook.json` 与隔离目录。
- `mdesk corpus add`：TXT/文本入库、哈希去重、原文保留、元数据落盘。
- `mdesk sheet new`：在指定账号下生成首张合法 `sheet.json`（`1_brief`），不调用 LLM。
- 桌面 6 步看板骨架：账号切换、6 列状态、制片单 inspector、只读数据、空/错/加载态、中文界面、截图证据。
- pi 冒烟：不调用模型的 `createAgentSession` + 自定义工具注册 + 工具直调验证。

### 9.2 明确非目标

- 不实现写稿、去 AI 味、生图、ASR 直读、AI 导演、剪映草稿写入、发布复盘。
- 不实现语料自动打标/摘要（Sprint 1 只支持手工 `--tags`）。
- 不调用任何真实 LLM/生图 API；不实现 OAuth 登录界面。
- 不实现任务队列、定时热点、并发 Orca 调度、安装包签名/自动更新。
- 不实现 Mode-3 跨号查重（只保留字段与守卫）。
- 不做真实的剪映端到端验收（S3）。
- 不在桌面提供新建/编辑（S2 再评估）。

## 10. 交接说明

- 可执行规范、数据契约字段、命令参数/退出码、Issue 拆分、DoD 与审查清单见 `docs/DEV_SPEC.md`。
- 关键选型的论证见 `docs/adr/ADR-0001` 至 `ADR-0005`。
- 本分析中标为"建议/待拍板"的项，若 Team Leader 未另行否决，按推荐默认进入开发规范。