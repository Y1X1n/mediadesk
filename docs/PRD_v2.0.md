# DSH-MediaDesk v2.0 研发级产品需求文档（编导全案开发版 PRD）

> **文档用途：** 本文档为可直接交付开发（或直接投喂给 Google Antigravity CLI / DSH 创造模式生成代码）的完整产品与研发规格书。以**“单条视频制片单贯穿编导 6 步完整 SOP”**为唯一主线，消除碎片化工具的割裂感。

| 项目属性 | 规格定义 |
| :--- | :--- |
| **产品代号** | `dsh-mediadesk`（命令行入口：`mdesk`） |
| **核心底座** | DeepSeek Harness (`dsh`) 插件面板 + 多进程 CLI 调度（Orca 并行模式） |
| **目标平台** | 抖音、微信视频号（口播、剧情、探店、日常 IP 短视频） |
| **兼容模式** | `Mode-1` 老板/门店 IP 引流、`Mode-2` 个人垂直博主、`Mode-3` 多账号矩阵起号 |
| **制作模式** | 真人实拍为主 + AI 配图/封面补全 + LLM 导演语义重排并驱动剪映粗剪 |
| **技术策略** | **云端大脑 + 剪映引擎 + 本地文件持久化**（零本地显卡依赖、零自研 ASR/渲染管线） |
| **推荐技术栈** | TypeScript (Node.js 20+) 编写 DSH 插件与 `mdesk` CLI；轻量 Python 脚本（可选封装 `pyJianYingDraft`）负责剪映草稿读写 |

---

## 1. 总体架构与核心设计哲学

### 1.1 化繁为简的“三件套”模型
工作台不按“工具箱”割裂菜单，只围绕自媒体编导日常的 **3 个核心数据实体** 运转：

1. **《账号编导手册》（`handbook.json`）：** 每个账号 1 份总规则，统一收敛人设、口癖、私域语料引用、违禁词与**剪辑节奏规范**。所有模式（1/2/3）按账号目录物理隔离，防止串味。
2. **《公海灵感库》（`public_pool/`）：** 全账号共享的热点雷达、对标爆款拆解卡与抽象叙事骨架（只存结构公式，不存具体成稿正文）。
3. **《单条视频制片单》（`sheet.json`）：** **全系统唯一状态机主线**。一条视频从立项、写稿、生图、实拍、AI 导演重排剪辑到发布复盘，全部读写同一张制片单，确保大模型在任意环节都掌握完整上下文。

### 1.2 三类运营模式兼容矩阵

| 模式代码 | 运营模式 | 核心商业指标（KPI） | 账号空间隔离重点 |
| :--- | :--- | :--- | :--- |
| **Mode-1** | 创始人 / 老板个人 IP 及实体门店引流 | 到店核销、私信留资、同城曝光 | 强绑定门店真实运营细节库、老板口语语料、团购/定位转化钩子；保留真实环境声 |
| **Mode-2** | 个人垂直自媒体博主 | 完播率、互动率、商单与橱窗转化 | 强绑定个人观点立场库、固定表达风格卡、软植入话术；高密度切气口与金句花字 |
| **Mode-3** | 多账号矩阵起号 | 单人日更产能、爆款骨架复用率、起号成功率 | 共享公海叙事骨架，但强制各子号注入独立人设、口癖与跨号查重拦截 |

### 1.3 系统职责边界（严控过度工程化）

| 系统层级 | 承担组件 | 负责事项 | 明确禁区 |
| :--- | :--- | :--- | :--- |
| **交互与并发调度** | DSH 插件工作台 | 制片单 6 步看板、账号切换、并发拉起多个 `mdesk` 子任务、定时触发热点采集 | 不在前端写复杂业务逻辑 |
| **编导与导演大脑** | GPT（本地 OAuth / API）与 Claude API | 爆款拆解、多方案脚本、去 AI 味质检、封面配图生成、**实拍字幕语义理解与结构重排** | 不直接生成剪映底层复杂特效 JSON |
| **执行与校验胶水** | `mdesk` CLI | 读写制片单、管理双通道鉴权、正则清洗、**校验大模型剪辑指令防幻觉**、调用剪映桥接 | 不自研本地 Whisper / 不接复杂云端 ASR / 不自研视频渲染 |
| **字幕源与渲染器** | 剪映专业版 | 原生「识别字幕」提供精准毫秒级文本；通过母版草稿继承完成最终切片、贴图与成片导出 | 不让剪映机械功能替人做叙事剪辑决策 |

### 1.4 工程目录结构规范

```text
dsh-mediadesk/
├── config/
│   ├── providers.json              # 模型路由配置（本地 GPT OAuth + Claude/云端 API）
│   └── deai_blacklist.json         # 全局 AI 高频词与公文句式正则清洗库
├── prompts/
│   ├── deconstruct.md              # 爆款拆解提示词
│   ├── script_writer.md            # 多方案编导写稿提示词
│   ├── deai_qa.md                  # 去 AI 味质检重写提示词
│   └── edit_director.md            # LLM 剪辑导演重排提示词
├── templates/                      # 剪映母版草稿（人工调好字体/花字/滤镜，按账号存放）
│   └── {account_id}_master/        # CLI 克隆此母版写入轨道，免疫剪映版本升级报错
├── public_pool/                    # [全局公海层] 所有账号共享
│   ├── radar/                      # 每日热点快照（YYYY-MM-DD.md）
│   ├── benchmarks/                 # 对标账号与爆款拉片报告
│   └── frameworks/                 # 抽象叙事骨架库（JSON/MD）
├── workspaces/                     # [账号隔离层] Mode 1/2/3 物理隔离
│   └── {account_id}/
│       ├── handbook.json           # 《账号编导手册》（人设+口癖+剪辑规范合一）
│       ├── corpus/                 # 私有语料库（拖入手机语音转写文本/剪映TXT即可入库）
│       └── sheets/                 # 制片单仓库（每条视频一个独立文件夹）
│           └── {sheet_id}/
│               ├── sheet.json      # 制片单状态机与全流程上下文
│               ├── script_final.md # 人工定稿脚本
│               ├── prep/           # 提词器纯文本、拍摄清单、GPT/API 生成的封面与配图
│               ├── edit_plan.json  # 大模型导演输出的标准化剪辑指令单
│               └── review.json     # 发布后 24h/72h 复盘数据
└── src/
    ├── cli/                        # mdesk 命令行入口（统一对应 6 步 SOP）
    ├── core/                       # 模型双通道路由、去 AI 味引擎、EDL 校验器
    ├── bridges/                    # 剪映草稿字幕直读器 & 母版草稿写入器
    └── dsh-plugin/                 # DSH apply(ctx) 插件入口与看板 UI
```

---

## 2. 核心数据契约（Schema 规范）

### 2.1 双通道模型路由配置（`config/providers.json`）
支持**本地 GPT OAuth 认证**（复用订阅控费、适合高频生图与对话打磨）与**云端标准 API Key**（高并发批处理）自由切换与故障降级：

```json
{
  "auth_channels": {
    "gpt_oauth_local": {
      "type": "oauth_local",
      "token_cache_path": "~/.dsh-mediadesk/gpt_oauth.json",
      "auto_refresh": true
    },
    "claude_api": {
      "type": "api_key",
      "base_url": "https://api.anthropic.com/v1",
      "api_key_env": "ANTHROPIC_API_KEY"
    },
    "openai_compat_api": {
      "type": "api_key",
      "base_url": "${OPENAI_COMPAT_BASE_URL}",
      "api_key_env": "OPENAI_COMPAT_API_KEY"
    }
  },
  "task_routing": {
    "deconstruct_and_writer": { "primary": "claude_api:claude-sonnet", "fallback": "gpt_oauth_local:gpt-5" },
    "deai_qa_agent":          { "primary": "openai_compat_api:deepseek-chat", "fallback": "claude_api:claude-sonnet" },
    "image_generation":       { "primary": "gpt_oauth_local:gpt-image", "fallback": "openai_compat_api:cloud-image" },
    "edit_director":          { "primary": "claude_api:claude-sonnet", "fallback": "gpt_oauth_local:gpt-5" }
  },
  "budget_guard": {
    "daily_api_limit_cny": 50,
    "max_images_per_sheet": 4
  }
}
```

### 2.2 《账号编导手册》（`workspaces/{account_id}/handbook.json`）
将人设、口癖、模式限制和剪辑规范合并为单一真相源，执行任意步骤时自动注入上下文：

```json
{
  "account_id": "store_ip_01",
  "mode": 1,
  "mode_label": "创始人/门店IP引流",
  "persona": {
    "role": "实体连锁品牌创始人，说话直接接地气，不装高大上",
    "target_audience": "本地年轻聚会群体、同城夜生活消费人群",
    "catchphrases": ["说实话", "别听外面瞎吹", "咱直接看现场"],
    "conversion_cta": "引导点左下角定位团购，或评论区扣门店名领福利",
    "taboo_words": ["全网最低", "绝对第一", "顶级奢华"]
  },
  "editing_rules": {
    "master_template": "templates/store_ip_01_master",
    "hook_strategy": "pull_climax_to_front",
    "max_hook_sec": 3.5,
    "target_duration_sec": [40, 85],
    "max_static_shot_sec": 5.0,
    "jump_cut_scale": 1.12,
    "max_silence_ms": 350,
    "keep_ambient_real_sound": true,
    "subtitle_max_chars_per_line": 11,
    "sfx_policy": "minimal_realistic"
  },
  "learned_patterns": []
}
```

### 2.3 《单条视频制片单》状态机（`sheets/{sheet_id}/sheet.json`）
状态严格按编导 6 步流转：`1_brief` -> `2_scripted` -> `3_prepped` -> `4_shot_asr` -> `5_edited` -> `6_reviewed`。

```json
{
  "sheet_id": "20261205_001",
  "account_id": "store_ip_01",
  "status": "1_brief",
  "step1_brief": {
    "goal_type": "人设型",
    "core_story": "一线真实发生的突发小故事与解决结果",
    "framework_ref": "public_pool/frameworks/conflict_reversal.json",
    "hit_corpus_ids": ["c_012", "c_045"]
  },
  "step2_script": {
    "variants_generated": ["v1_conflict.md", "v2_rant.md", "v3_story.md"],
    "selected_final": "script_final.md",
    "deai_passed": true
  },
  "step3_prep": {
    "teleprompter_file": "prep/teleprompter.txt",
    "shot_list_file": "prep/shot_list.md",
    "generated_images": [
      { "id": "img_cover", "role": "cover", "path": "prep/cover_01.png" },
      { "id": "img_broll_1", "role": "broll", "cue": "数据对比图", "path": "prep/broll_01.png" }
    ]
  },
  "step4_asr": {
    "jianying_source_draft": "1205原始实拍",
    "raw_video_path": "/Videos/raw_1205.mp4",
    "asr_segments_count": 48
  },
  "step5_edit": {
    "edit_plan_path": "edit_plan.json",
    "output_jianying_draft": "1205_AI粗剪成片",
    "director_summary": "将原片 00:42 冲突句前置至开头 3 秒，删除 5 处 NG，插入 1 张配图"
  },
  "step6_review": {
    "published_url": "",
    "metrics_72h": { "completion_rate": 0, "sec3_retention": 0, "leads": 0 },
    "takeaway_synced": false
  }
}
```

### 2.4 标准化剪辑指令协议（`edit_plan.json` 契约）
LLM（导演大脑）与剪映驱动层（执行引擎）之间的唯一接口协议：

```json
{
  "sheet_id": "20261205_001",
  "account_id": "store_ip_01",
  "template_draft": "templates/store_ip_01_master",
  "source_media": {
    "main_cam": "/Videos/raw_1205.mp4",
    "img_broll_1": "workspaces/store_ip_01/sheets/20261205_001/prep/broll_01.png"
  },
  "director_summary": "将原片 00:42 冲突结论前置做前 3 秒钩子，删减 5 处重复 NG，插入 1 张对比配图",
  "timeline": [
    {
      "order": 1,
      "role": "hook_reordered",
      "reason": "高冲突反转句前置留人",
      "source": "main_cam",
      "start_ms": 42100,
      "end_ms": 45300,
      "scale": 1.12,
      "sfx": "whoosh_hit",
      "subtitle_override": "今天差点把店长直接开除了",
      "emphasis_words": ["差点", "开除"]
    },
    {
      "order": 2,
      "role": "body",
      "source": "main_cam",
      "start_ms": 3200,
      "end_ms": 11800,
      "scale": 1.0,
      "overlay": {
        "media": "img_broll_1",
        "offset_ms": 4000,
        "duration_ms": 2500,
        "motion": "slow_zoom_in"
      }
    }
  ]
}
```

---

## 3. 全链路 6 步编导 SOP 与 CLI 命令规格

### 3.1 公海与语料前置命令（日常/定时运行）
* `mdesk doctor`：校验本地环境、剪映草稿目录路径、GPT OAuth 登录态与云端 API 联通性。
* `mdesk radar fetch`：调用轻量商业数据 API 拉取当日热点榜与行业热词，落盘至 `public_pool/radar/`（DSH 支持每日定时触发）。
* `mdesk deconstruct --url {链接}` 或 `--srt {剪映导出的字幕文件}`：拆解爆款的前 3 秒钩子、情绪拐点与转化动作，剥离具体品牌后将抽象骨架存入 `public_pool/frameworks/`。
* `mdesk corpus add --account {id} --file {txt或文本}`：将日常语音转写、聊天记录、剪映导出 TXT 自动打标存入账号 `corpus/`，完整保留原始口语、时间与真实数据细节。

### 3.2 编导 6 步主流水线规格

| SOP 阶段 | CLI 命令（DSH 对应一键按钮） | 自动输入上下文 | 核心处理逻辑 | 产物与人工把关（HITL） |
| :--- | :--- | :--- | :--- | :--- |
| **Step 1**<br>网感扫描与立项定调 | `mdesk sheet new --account {id} --idea "{真实素材}"` | `handbook.json` + 公海骨架 + 语义匹配私有语料 | 自动推荐最匹配的 1 个叙事骨架与 3 条相关私有语料，初始化制片单目录 | **人工拍板：** 确认 `goal_type`（流量/人设/转化）与真实核心事实 |
| **Step 2**<br>写稿与两阶段去 AI 味 | `mdesk sheet script {sheet_id}` | `sheet.json` + `handbook.json` + `deai_blacklist.json` | 1. 并行生成 3 版切入角分镜脚本；<br>2. **两阶段去 AI 味：** 先本地正则硬杀黑名单高频词与排比句，再由独立质检 Agent 按账号 `catchphrases` 重写为短气口口语；<br>3. 若为 `Mode-3` 矩阵号，自动与近 14 天其他子号查重（相似度超过 35% 自动重写） | **人工拍板：** 3 选 1，**出声朗读微调**后锁定为 `script_final.md` |
| **Step 3**<br>拍前筹备与配图生成 | `mdesk sheet prep {sheet_id}` | `script_final.md` + `providers.json` | 1. 自动剥离景别标注导出纯口播 `teleprompter.txt`；<br>2. 抽取现场补拍清单 `shot_list.md`；<br>3. 提取 `[配图]` 标记与标题，走 **GPT OAuth 或云端 API** 生成封面与插图 | **人工把关：** 手机载入提词器开拍；淘汰质感发虚的配图 |
| **Step 4**<br>现场实拍与字幕直读 | `mdesk sheet sync-asr {sheet_id} --draft "{剪映草稿名}"` | 剪映本地草稿目录 | 实拍原片拖进剪映点一次原生「识别字幕」；CLI 直接解析该草稿 JSON 中的文本轨道与毫秒级起止时间写入 `sheet.json` | **人工动作：** 仅需在剪映内点一下「识别字幕」 |
| **Step 5**<br>AI 导演重排与剪映驱动 | `mdesk sheet edit {sheet_id}` | `script_final.md` + Step 4 字幕 + Step 3 配图 + `editing_rules` | 1. **导演决策：** Claude/GPT 对照原剧本与实拍字幕，挑出最佳 NG、**打破顺序重排高潮前置做前 3 秒钩子**、按 `max_static_shot_sec` 规划缩放跳切与配图插点，输出 `edit_plan.json`；<br>2. **确定性硬校验：** 校验时间戳边界、重叠与文件存在性，不通过自动打回大模型自修（最多 2 次）；<br>3. **驱动剪映：** 克隆母版草稿，写入重排主轨、缩放关键帧、副轨配图与校准字幕 | **人工精修：** 阅读终端《重排摘要》，打开生成的剪映草稿，花 5–10 分钟加 BGM 与微调后导出 |
| **Step 6**<br>发布包装与数据复盘 | `mdesk sheet finish {sheet_id}`<br>`mdesk sheet review {sheet_id}` | 最终剪辑台词 + 发布后 72h 数据 | 1. 基于成片最终台词生成抖音/视频号标题、话题标签、封面大字与置顶引导评论；<br>2. 录入完播率、3 秒留存与留资数后，复盘 Agent 自动归因钩子与剪辑节奏表现，将有效规律写回 `handbook.json` 的 `learned_patterns` | **人工动作：** 确认是否将复盘结论固化为账号新规范 |

---

## 4. 核心引擎关键技术实现规格

### 4.1 LLM 剪辑导演 System Prompt（`prompts/edit_director.md`）

```markdown
你是一位资深抖音/视频号爆款短视频剪辑导演。
你的任务不是机械去静音，而是根据【原定剧本意图】、【实拍带时间戳逐字稿】、【可用配图清单】与【账号剪辑规范】，做出最优的叙事重排与视觉节奏决策，输出严格符合 Schema 的 JSON 剪辑指令单（edit_plan.json）。

### 严格执行规则：
1. 叙事重排优先：若规范允许 `pull_climax_to_front`，必须从实拍逐字稿中寻找最具冲突、反差或悬念的 1 句话（不超过 `max_hook_sec`），将其复制到 timeline 第一位作为开场钩子（`role: "hook_reordered"`），并在 `reason` 中说明理由。
2. 语义择优去 NG：若同一句台词拍摄了多遍，结合完整度、情绪连贯性选择最自然的一遍，直接丢弃其余 NG 与无效寒暄。
3. 视觉防疲劳规则：严格遵守 `max_static_shot_sec`。若连续单一景别口播超过该时长，必须在句间切分片段，交替设置 `scale`（如 1.0 与 `jump_cut_scale` 切换），或从【可用配图清单】中匹配语义相关的图片配置 `overlay`。
4. 字幕校准规则：以【原定剧本】为基准修正实拍识别中的同音错别字；单行严格不超过 `subtitle_max_chars_per_line`；提取每段 1-2 个核心反差词写入 `emphasis_words`。
5. 时间戳绝对真实：所有 `start_ms` 和 `end_ms` 必须严格取自【实拍带时间戳逐字稿】的合法区间内，严禁编造超出原片时长的时间戳。

### 输出要求：
只输出合法的纯 JSON 对象，禁止输出任何 Markdown 解释文字。
```

### 4.2 本地确定性防幻觉校验器（`src/core/edl-validator.ts`）
在写入剪映草稿前必须经过 4 项硬性检查，任何一项失败则把报错信息拼装回传给大模型自动修复（最多重试 2 次）：
1. **边界校验：** 每条切片满足 `0 <= start_ms < end_ms <= raw_video_duration_ms`。
2. **时长校验：** 累加所有 `timeline` 片段时长，检查是否落入 `target_duration_sec` 区间（超出允许误差 15% 时给出警告或触发精简重写）。
3. **资产存在性校验：** 所有 `overlay.media` 引用的图片路径必须在本地磁盘真实存在。
4. **最小切片防碎校验：** 过滤或报错小于 300ms 的异常极碎片段，避免剪映播放出现黑帧或爆音。

### 4.3 剪映草稿桥接层实现要点（`src/bridges/jianying/`）
* **字幕直读器：** 定位本机剪映草稿根目录（Windows/macOS 路径写入配置），按草稿名读取 `draft_content.json` 中 `materials.texts` 与 `tracks`（type 为 `text`）的 `target_timerange`，还原出精确到毫秒的 `[{ start_ms, end_ms, text }]` 数组。
* **母版继承写入器：** 复制 `templates/{account_id}_master/` 为新草稿目录，保留母版原有的画布比例（9:16）、字体样式、滤镜和片尾，仅通过脚本替换/注入主视频轨切片、缩放变换属性、副轨贴图（带缓慢缩放关键帧）和校准后的字幕轨。

### 4.4 DSH 并发调度与多账号隔离（Orca 模式）
* DSH 插件通过 `apply(ctx)` 注册侧边栏看板与指令，所有耗时任务（拉片、3 方案写稿、生图、导演剪辑）均通过 Node.js 子进程异步调用 `mdesk` CLI，单任务独立日志流、独立锁文件（`.lock`），互不阻塞。
* 支持在同一时间并发推进“账号 A 的 Step 2 写稿 + 账号 B 的 Step 5 导演重排 + 公海定时热点采集”，所有上下文严格以 `--account` 和 `sheet_id` 边界隔离。

---

## 5. 可直接执行的 4 阶段研发流程（Dev Workflow）

按以下 4 个 Sprint 推进开发。每完成 1 个 Sprint 立即产出真实可用价值，避免闷头写代码却跑不通业务：

| 研发阶段 | 建议耗时 | 核心开发任务清单 | 交付验收标准（DoD） |
| :--- | :--- | :--- | :--- |
| **Sprint 1**<br>骨架与双通道底座 | 2–3 天 | 1. 初始化仓库目录与 `handbook.json` / `sheet.json` / `edit_plan.json` TypeScript 与 Zod Schema 定义<br>2. 实现 `providers.json` 路由层（打通 **本地 GPT OAuth** 与 **Claude/云端 API** 联通性测试命令 `mdesk doctor`）<br>3. 实现 `mdesk corpus add` 与 `mdesk sheet new` | 运行 `mdesk doctor` 全通道返回绿灯；能一键初始化 2 个隔离账号目录并生成首张合法 `sheet.json` |
| **Sprint 2**<br>编导前半程（SOP 1–3） | 3–4 天 | 1. 开发 `mdesk deconstruct`（支持链接或剪映 SRT 字幕直喂拆解）<br>2. 开发 `mdesk sheet script`（3 方案并行生成 + 正则/质检两阶段去 AI 味 + Mode-3 查重）<br>3. 开发 `mdesk sheet prep`（提词器文本 + 拍摄清单 + GPT OAuth/API 封面配图生成） | 1 分钟内跑完 SOP 1–3，输出无 AI 高频词残留的 3 版脚本、提词器稿与 2 张可用配图；**实测用此产物拍出第 1 条真实素材** |
| **Sprint 3**<br>AI 导演与剪映驱动（SOP 4–5） | 4–5 天 | 1. 开发剪映草稿字幕直读器（`mdesk sheet sync-asr`）<br>2. 接入 `edit_director` Prompt 与本地 4 项确定性校验器（`edl-validator`）<br>3. 制作 1 个剪映母版草稿，跑通母版克隆与轨道写入（`mdesk sheet edit`） | 丢进 5 分钟实拍带字幕草稿，CLI 自动重排高潮前置、删 NG、插配图并生成新草稿；**剪映打开零报错、音画同步，人工微调小于 10 分钟出片** |
| **Sprint 4**<br>DSH 面板集成与闭环（SOP 6） | 3–4 天 | 1. 开发 `mdesk sheet finish`（发布文案包）与 `review`（复盘反哺 `handbook.json`）<br>2. 封装 DSH 插件面板（制片单 6 步状态看板 + Orca 式并发任务队列 + 每日热点定时任务）<br>3. 完整压测 Mode-1 / Mode-2 / Mode-3 三个账号并发流转 | DSH 桌面端可一键点选推进全部 6 步 SOP；3 个账号并发运行零串味、零文件冲突 |

---

## 6. 给 Google Antigravity CLI / AI 编程助手的启动研发指令

将本文档保存至项目根目录 `docs/PRD_v2.0.md` 后，建议按**“先定契约、逐个 Sprint 验收”**的节奏启动开发：

### 首轮开发指令范例（Sprint 1）

```text
请先完整阅读 docs/PRD_v2.0.md。
现在仅执行 Sprint 1：
1. 初始化 TypeScript + Node.js 20+ 项目骨架，严格按文档 1.4 节创建目录结构；
2. 按第 2 节创建 Zod/TS 数据校验 Schema（providers.json、handbook.json、sheet.json、edit_plan.json）；
3. 实现 mdesk doctor（检测本地配置、GPT OAuth 与云端 API 联通性）与 mdesk sheet new 两个命令。
完成后请给出本地验证命令，验收通过后再进入 Sprint 2。
```

### 联调护栏约定
每完成一个阶段命令，先用 Mock 数据跑通单元测试，再用你真实的一条抖音实拍草稿和真实脚本跑一遍端到端联调，确认符合编导手感再固化进 DSH 按钮。