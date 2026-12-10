import type { CopyFramework, FrameworkCategory, FrameworkSlot, RequiredFact } from './schema.js';

export type BuiltinFramework = Omit<
  CopyFramework,
  'isBuiltin' | 'sourceRefId' | 'usageCount' | 'createdAt' | 'updatedAt'
>;

interface SlotInput {
  name: string;
  pct: number;
  roleTag: FrameworkSlot['roleTag'];
  formula: string;
  writingTips: string;
  exampleSnippet: string;
}

interface FactInput {
  key: string;
  label: string;
  placeholder: string;
  required?: boolean;
}

function slots(items: SlotInput[]): FrameworkSlot[] {
  return items.map((item, index) => ({
    stepNo: index + 1,
    name: item.name,
    pct: item.pct,
    roleTag: item.roleTag,
    formula: item.formula,
    writingTips: item.writingTips,
    exampleSnippet: item.exampleSnippet,
  }));
}

function facts(items: FactInput[]): RequiredFact[] {
  return items.map((item) => ({
    key: item.key,
    label: item.label,
    placeholder: item.placeholder,
    required: item.required !== false,
  }));
}

function builtin(input: {
  id: string;
  name: string;
  category: FrameworkCategory;
  summary: string;
  platforms: string[];
  duration: number;
  slots: SlotInput[];
  requiredFacts: FactInput[];
  constraints: string[];
}): BuiltinFramework {
  return {
    id: input.id,
    name: input.name,
    category: input.category,
    summary: input.summary,
    platformFit: input.platforms,
    targetDurationSec: input.duration,
    slots: slots(input.slots),
    requiredFacts: facts(input.requiredFacts),
    constraints: input.constraints,
  };
}

/**
 * 8 套行业实战结构模板（产品内置方法论，非假数据）：
 * 每套槽位占比合计 100，必填事实 ≥2；建库时幂等种入，可复制后修改。
 */
export const BUILTIN_FRAMEWORKS: ReadonlyArray<BuiltinFramework> = [
  builtin({
    id: 'builtin-pain-reversal-v1',
    name: '反差痛点 + 单案例实操法',
    category: 'pain_reversal',
    summary: '先亮出反差结果制造好奇，再用一个真实案例全程演示，适合门店、工具、效率类干货。',
    platforms: ['douyin', 'xiaohongshu', 'bilibili', 'channels'],
    duration: 75,
    slots: [
      {
        name: '3秒反差钩子',
        pct: 15,
        roleTag: 'hook',
        formula: '「{反差事实}」——不是{常规认知}，而是{真实结果}。',
        writingTips: '开头直接甩结果或数字，禁止自我介绍与铺垫；前 3 秒画面要能看见反差。',
        exampleSnippet: '同样 30 平的小店，隔壁天天排队，我家上个月还在亏。',
      },
      {
        name: '痛点与解法承诺',
        pct: 15,
        roleTag: 'pain',
        formula: '如果你也{具体痛点}，先别{错误动作}；这条视频用{案例}给你演示一遍。',
        writingTips: '痛点必须具体到场景与损失，不要泛泛说“很多人”；承诺只给一个方法，不撒网。',
        exampleSnippet: '如果你也守着店等客来，先别急着投团购；我用一个 7 天实测案例给你演示。',
      },
      {
        name: '单案例全程演示',
        pct: 40,
        roleTag: 'proof',
        formula: '第一步{动作1}，我用{真实数字}……第二步{动作2}，注意{关键细节}……',
        writingTips:
          '只讲一条主线任务，按时间顺序一步一拍；每 8 秒给一次画面变化，数字必须是真实记录。',
        exampleSnippet: '第一步把门口灯箱换成价目表，第 3 天进店询问多了 11 个人；第二步……',
      },
      {
        name: '边界与避坑',
        pct: 15,
        roleTag: 'turn',
        formula: '这个方法不适合{不适用人群}；如果你{特殊情况}，千万别照抄，容易{后果}。',
        writingTips: '主动说清不适用条件，反而提升可信度；避坑点要来自真实踩坑，不要编风险。',
        exampleSnippet: '这套不适合客单价 300 以上的店，转介绍链路完全不同，别硬套。',
      },
      {
        name: '行动收口',
        pct: 15,
        roleTag: 'cta',
        formula: '今天就做{最小动作}；做完在评论区告诉我{反馈点}，我帮你看看下一步。',
        writingTips: '给一个今天就能完成的最小动作，不要喊“点赞关注”了事。',
        exampleSnippet: '今天先把门头最亮的那块位置换成你的爆款价，拍张照发评论区，我帮你看。',
      },
    ],
    requiredFacts: [
      {
        key: 'contrast',
        label: '反差前后的真实对比',
        placeholder: '例：同样 30 平，隔壁日流水 4000，我上月亏 6000',
      },
      {
        key: 'case',
        label: '一个完整真实案例',
        placeholder: '例：自家门店 7 天改灯箱 + 价目表，进店询问 11 人',
      },
      {
        key: 'numbers',
        label: '具体数字（价格/时间/次数）',
        placeholder: '例：改造花了 380 元，3 天见效，来了 11 个询问',
      },
    ],
    constraints: [
      '开场 3 秒内必须出现反差结果或数字',
      '全程只演示一个案例，禁止并列堆多个方法',
      '至少 3 处真实细节（价格、耗时、失败次数）',
      '结尾必须给一个今天能完成的最小动作',
    ],
  }),
  builtin({
    id: 'builtin-anti-common-sense-checklist-v1',
    name: '3 秒反常识结论 + 3 步干货清单法',
    category: 'checklist',
    summary: '用反常识结论打断划走，再用三步清单给出可执行路径，适合知识、工具、教程类。',
    platforms: ['douyin', 'xiaohongshu', 'bilibili'],
    duration: 55,
    slots: [
      {
        name: '反常识钩子',
        pct: 15,
        roleTag: 'hook',
        formula: '别再{大家都在做的动作}了——{反常识结论}，{真实依据}。',
        writingTips: '结论要一句话说完，越具体越可信；不要用“震惊”“必看”这类空词。',
        exampleSnippet: '别再天天发产品图了，朋友圈成交靠的是第 3 条生活记录。',
      },
      {
        name: '常见误区',
        pct: 15,
        roleTag: 'pain',
        formula: '大多数人以为{误区}，结果{真实后果}；问题出在{根因}。',
        writingTips: '只拆一个误区，用结果反证；根因要落到可操作层面。',
        exampleSnippet: '大多数人以为发得越多越容易被看见，结果被屏蔽；问题出在全是广告。',
      },
      {
        name: '三步实操清单',
        pct: 50,
        roleTag: 'method',
        formula: '第一步{动作1}，标准是{判断标准}；第二步{动作2}；第三步{动作3}。',
        writingTips: '三步必须能照着做，每步给判断标准或数量；顺序不能乱，别夹带第四步。',
        exampleSnippet: '第一步每天 1 条生活记录；第二步固定晚 8 点发；第三步第 3 天再挂产品。',
      },
      {
        name: '收藏互动',
        pct: 20,
        roleTag: 'cta',
        formula: '这套清单我{使用场景}用了{时长}，建议你收藏；卡在第几步评论区说。',
        writingTips: '收藏理由要具体（下次直接用），互动问题要能一句话回答。',
        exampleSnippet: '这套清单我用了 21 天，建议先收藏；卡在第二步的评论区说“发愁”。',
      },
    ],
    requiredFacts: [
      {
        key: 'counter_intuition',
        label: '你的真实反常识结论',
        placeholder: '例：朋友圈成交靠生活记录，不靠产品图',
      },
      {
        key: 'evidence',
        label: '支撑结论的真实依据',
        placeholder: '例：自己 21 天测试，生活记录条成交 7 单',
      },
      {
        key: 'steps',
        label: '三步可执行动作与标准',
        placeholder: '例：每天 1 条生活记录；晚 8 点发；第 3 天挂产品',
      },
    ],
    constraints: [
      '结论必须一句话说完，且与你自己的真实数据一致',
      '只讲三步，禁止夹带第四步或额外技巧',
      '每一步都要有判断标准或数量',
      '禁止使用“震惊”“必看”“百分之百”等绝对化词',
    ],
  }),
  builtin({
    id: 'builtin-pitfall-story-v1',
    name: '真实踩坑故事 + 底层逻辑反转法',
    category: 'story_empathy',
    summary: '先给失败结果制造代入，再复盘踩坑与转折，最后沉淀可复用原则，适合个人 IP 与成长类。',
    platforms: ['douyin', 'xiaohongshu', 'channels', 'bilibili'],
    duration: 80,
    slots: [
      {
        name: '结果倒叙钩子',
        pct: 15,
        roleTag: 'hook',
        formula: '我因为{错误决定}，{真实损失}；但也是这件事让我{反转结果}。',
        writingTips: '先给损失数字或具体后果，再埋反转；不要从“大家好”开始。',
        exampleSnippet: '我因为贪便宜找了个 99 元的代运营，3 个月掉了 400 个粉。',
      },
      {
        name: '踩坑经过',
        pct: 30,
        roleTag: 'pain',
        formula: '当时我看到{表面好处}，就{动作}；第{时间}天开始{异常信号}，我却{错误反应}。',
        writingTips: '按时间线讲 2-3 个关键节点，保留当时的错误判断，别把自己写成一开始就懂。',
        exampleSnippet:
          '当时看到承诺月涨 5000 粉就签了；第 10 天发现全是泛粉，我还以为是内容问题。',
      },
      {
        name: '关键转折发现',
        pct: 25,
        roleTag: 'turn',
        formula: '直到{触发事件}，我才发现真正的问题不是{表象}，而是{底层逻辑}。',
        writingTips: '转折必须由一个具体事件触发；底层逻辑要和表象形成清晰对比。',
        exampleSnippet: '直到一个老客说“我根本不知道你还在营业”，我才发现问题是信任断了。',
      },
      {
        name: '可复用原则',
        pct: 20,
        roleTag: 'method',
        formula: '后来我给自己定了{数量}条原则：{原则1}；{原则2}；{原则3}。',
        writingTips: '原则要能迁移到观众自己的场景，2-3 条即可，别写成口号。',
        exampleSnippet: '后来我定了 3 条：先看老客复购；每周一次营业提醒；不买涨粉承诺。',
      },
      {
        name: '提问共鸣',
        pct: 10,
        roleTag: 'cta',
        formula: '你现在卡在{具体困境}吗？评论区说说{可回答的问题}。',
        writingTips: '问题要具体到观众能一句话回答；不要强行引流。',
        exampleSnippet: '你现在也遇到老客流失吗？评论区说说你最近一次被客人问“还在营业吗”。',
      },
    ],
    requiredFacts: [
      {
        key: 'loss',
        label: '真实踩坑与损失',
        placeholder: '例：99 元代运营，3 个月掉 400 粉，损失 2 万',
      },
      {
        key: 'turning_point',
        label: '关键转折事件',
        placeholder: '例：老客问“你还在营业吗”，发现信任断裂',
      },
      {
        key: 'principles',
        label: '可复用的真实原则',
        placeholder: '例：先看复购；每周营业提醒；不买涨粉承诺',
      },
    ],
    constraints: [
      '必须讲自己的真实经历，禁止虚构他人案例充当亲历',
      '保留当时的错误判断，不要写成事后诸葛',
      '转折必须由一个具体事件触发',
      '原则不超过 3 条，且每条可迁移',
    ],
  }),
  builtin({
    id: 'builtin-store-owner-scene-v1',
    name: '老板第一视角 + 门店真实场景转化法',
    category: 'store_local',
    summary: '老板出镜讲现场冲突与实拍证据，拒绝套路，用同城定位与真实福利收口。',
    platforms: ['douyin', 'channels', 'xiaohongshu'],
    duration: 60,
    slots: [
      {
        name: '现场冲突/提问钩子',
        pct: 15,
        roleTag: 'hook',
        formula: '今天{现场冲突}，有个客人问我：{真实提问}；我直接{现场反应}。',
        writingTips: '用当天发生的现场冲突开场，画面带店招/工位/产品；不要念稿式自我介绍。',
        exampleSnippet: '今天后厨又排到门口，有个客人问我：你家是不是请了托？我直接把他带进后厨。',
      },
      {
        name: '实拍证据/操作细节',
        pct: 45,
        roleTag: 'proof',
        formula: '你看这里{实拍细节1}，这个{物料/工序}我们每天{数量}；再看{细节2}。',
        writingTips: '镜头要拍到可验证的细节（称重、出锅、账单），至少 2 个证据点；不要只拍成品。',
        exampleSnippet:
          '你看这盆面是今早 5 点和的，这一锅只出 18 碗；再看这块肉，厚度统一 3 毫米。',
      },
      {
        name: '拒绝套路说明',
        pct: 20,
        roleTag: 'turn',
        formula: '我们不做{常见套路}，因为{真实原因}；如果你{条件}，我建议你{诚实建议}。',
        writingTips: '主动说清不做什么、为什么；诚实劝退比强行成交更可信。',
        exampleSnippet: '我们不做 9.9 引流套餐，因为分量会缩；如果你只想拍照打卡，我建议去隔壁。',
      },
      {
        name: '同城定位/福利钩子',
        pct: 20,
        roleTag: 'cta',
        formula: '店在{同城位置}，今天到店说{暗号}，{真实福利}；数量{限制}。',
        writingTips: '位置与福利必须真实可核销，限量要写清；不要用“点击下方”但实际没挂载。',
        exampleSnippet: '店在XX路 88 号，今天到店说“后厨”，送一份小菜；只备 30 份。',
      },
    ],
    requiredFacts: [
      {
        key: 'scene',
        label: '门店真实场景/冲突',
        placeholder: '例：今天后厨排队到门口，客人质疑请托',
      },
      {
        key: 'evidence',
        label: '可实拍的证据细节',
        placeholder: '例：5 点和面、每锅 18 碗、肉厚 3 毫米',
      },
      {
        key: 'offer',
        label: '真实同城位置与福利',
        placeholder: '例：XX路 88 号，暗号“后厨”送小菜，限 30 份',
      },
    ],
    constraints: [
      '必须老板本人出镜或第一视角实拍',
      '至少 2 个可验证的现场证据',
      '福利必须真实可核销并写清数量限制',
      '禁止虚构排队、假称“最后一天”',
    ],
  }),
  builtin({
    id: 'builtin-hot-debate-evidence-v1',
    name: '高热争议观点 + 证据拆解站队法',
    category: 'opinion_debate',
    summary: '亮鲜明立场，正面回应反方质疑，用两条硬核论据站住，再抛二选一讨论。',
    platforms: ['douyin', 'bilibili', 'xiaohongshu', 'channels'],
    duration: 70,
    slots: [
      {
        name: '鲜明立场',
        pct: 15,
        roleTag: 'hook',
        formula: '我明确站{立场}：{一句话结论}；不同意可以先别划走。',
        writingTips: '立场必须一句话说清，不绕弯；语气坚定但不攻击具体个人。',
        exampleSnippet: '我明确站“小店不该做 9.9 引流”：低价来的客，留不住。',
      },
      {
        name: '反方质疑',
        pct: 20,
        roleTag: 'pain',
        formula: '反对的人会说{最强反方观点}；这个说法不是没道理，因为{合理之处}。',
        writingTips: '替反方说出最强论点，不要立稻草人；先承认合理处，再进入拆解。',
        exampleSnippet: '反对的人会说“先有人流才有转化”；这说法不是没道理，因为冷启动确实难。',
      },
      {
        name: '两条硬核论据',
        pct: 45,
        roleTag: 'proof',
        formula: '第一，{论据1+真实数据}；第二，{论据2+可验证案例}。',
        writingTips: '论据只给两条，每条带数据或可验证案例；宁可少说，不要堆十个观点。',
        exampleSnippet: '第一，我店里 9.9 客复购 3%；第二，隔壁做正价套餐复购 28%。',
      },
      {
        name: '二选一讨论',
        pct: 20,
        roleTag: 'cta',
        formula: '你是{选项A}派还是{选项B}派？如果只能选一个，你选{问题}。',
        writingTips: '给真正的二选一，不要“你怎么看”这种空问题；评论区置顶自己的选择。',
        exampleSnippet: '你是“先引流”派还是“先复购”派？只能选一个，你选哪个？',
      },
    ],
    requiredFacts: [
      {
        key: 'stance',
        label: '你的真实立场',
        placeholder: '例：小店不该做 9.9 低价引流',
      },
      {
        key: 'evidence',
        label: '两条真实论据/数据',
        placeholder: '例：9.9 客复购 3%；正价套餐复购 28%',
      },
      {
        key: 'counter',
        label: '最强反方观点',
        placeholder: '例：先有人流才有转化',
      },
    ],
    constraints: [
      '立场必须一句话说清，不能两头讨好',
      '先复述反方最强观点，禁止稻草人',
      '论据不超过两条，每条必须有真实数据或可验证案例',
      '禁止人身攻击、地图炮与绝对化断言',
    ],
  }),
  builtin({
    id: 'builtin-side-by-side-review-v1',
    name: '横向对比测评 + 可验证结果演示法',
    category: 'compare_review',
    summary: '交代花钱/踩坑前提，统一测试标准，逐项实测对比，最后给适用人群结论。',
    platforms: ['bilibili', 'douyin', 'xiaohongshu', 'channels'],
    duration: 85,
    slots: [
      {
        name: '花钱/踩坑前提',
        pct: 15,
        roleTag: 'hook',
        formula: '我花了{金额}，把{数量}个{品类}都试了一遍；先说结论：{一句话结论}。',
        writingTips: '前提要真实（自购/借测/踩坑），金额与数量可核；先给结论再展开。',
        exampleSnippet:
          '我花了 1280 元，把 4 款同城探店套餐都买了一遍；结论：最贵的反而不适合两个人。',
      },
      {
        name: '统一测试标准',
        pct: 15,
        roleTag: 'method',
        formula: '统一按{标准1}、{标准2}、{标准3}三项打分，同一时间/同一场景测试。',
        writingTips: '标准要可量化、可复现；说明测试时间、地点、条件，避免“我觉得”。',
        exampleSnippet: '统一按分量、上菜速度、复购意愿三项打分，都在周三晚 7 点同一桌测。',
      },
      {
        name: '逐项实测对比',
        pct: 45,
        roleTag: 'proof',
        formula: 'A 在{项1}是{结果A1}，B 是{结果B1}；到了{项2}，A{结果A2}，B{结果B2}。',
        writingTips: '一项一项对比，画面并排；数据用同一单位，不要偷换标准。',
        exampleSnippet: 'A 分量 480 克，B 只有 360 克；上菜 A 14 分钟，B 26 分钟。',
      },
      {
        name: '适用人群结论',
        pct: 25,
        roleTag: 'cta',
        formula: '如果你{人群A}，选{选项A}；如果你{人群B}，选{选项B}；都不适合就{诚实建议}。',
        writingTips: '按人群给结论，不要选一个“唯一冠军”；保留不适合购买的情况。',
        exampleSnippet: '两个人吃选 A；四个人聚餐选 B；只想拍照，两家都别去。',
      },
    ],
    requiredFacts: [
      {
        key: 'cost',
        label: '真实花费/测试前提',
        placeholder: '例：自费 1280 元买 4 款套餐',
      },
      {
        key: 'criteria',
        label: '统一测试标准',
        placeholder: '例：分量、上菜速度、复购意愿，同店同时间',
      },
      {
        key: 'results',
        label: '逐项实测结果',
        placeholder: '例：A 480g/14 分钟；B 360g/26 分钟',
      },
    ],
    constraints: [
      '必须交代真实花费或测试来源，禁止云测评',
      '所有对比项使用统一测试标准',
      '保留至少一个“不推荐”的真实结论',
      '禁止贬损竞品人格与编造检测数据',
    ],
  }),
  builtin({
    id: 'builtin-hotspot-action-list-v1',
    name: '热点借势 + 普通人行动清单法',
    category: 'checklist',
    summary: '热点一句话定性，讲清与普通人的关系，给今天能做的 3 件事，适合快速追热点。',
    platforms: ['douyin', 'xiaohongshu', 'channels', 'bilibili'],
    duration: 60,
    slots: [
      {
        name: '热点一句话定性',
        pct: 15,
        roleTag: 'hook',
        formula: '{热点事件}刷屏了；一句话说，它真正改变的是{受影响的具体环节}。',
        writingTips: '只引用已核实的事实与来源，不传播未证实细节；定性要落到具体环节。',
        exampleSnippet: 'AI 剪辑免费开放刷屏了；一句话说，它真正改变的是小店做口播的成本。',
      },
      {
        name: '与普通人的关系',
        pct: 25,
        roleTag: 'pain',
        formula: '这事和你有关，因为{你的真实场景}；如果你{条件}，接下来会{影响}。',
        writingTips: '把热点翻译成观众的收入、时间或风险；不要泛泛说“时代变了”。',
        exampleSnippet: '这事和开店有关：以前请人剪一条要 200，现在你自己 20 分钟能出。',
      },
      {
        name: '立刻能做的 3 件事',
        pct: 45,
        roleTag: 'method',
        formula: '第一，今天{动作1}；第二，{动作2+判断标准}；第三，{动作3+验证方式}。',
        writingTips: '三件事必须今天可做，给出工具/路径与验证方式；不要让人先学一个月。',
        exampleSnippet:
          '第一，把今天拍的 3 条素材导进剪映；第二，用模板套口播；第三，发一条测 24 小时完播。',
      },
      {
        name: '关注追更',
        pct: 15,
        roleTag: 'cta',
        formula: '我会持续跟{热点后续}，有进展第一时间拆；想看{下一步}的先关注。',
        writingTips: '追更承诺要具体，别空喊关注；说明下一条会讲什么。',
        exampleSnippet: '我会持续跟这个工具的收费变化；想看“0 成本口播流程”的，先关注。',
      },
    ],
    requiredFacts: [
      {
        key: 'hotspot',
        label: '已核实的热点事实与来源',
        placeholder: '例：某工具 12 月 10 日开放免费剪辑，官方公告链接',
      },
      {
        key: 'relevance',
        label: '与你/观众的真实关联',
        placeholder: '例：小店口播剪辑成本从 200 降到 0',
      },
      {
        key: 'actions',
        label: '今天能做的 3 件事',
        placeholder: '例：导入素材、套模板、发一条测完播',
      },
    ],
    constraints: [
      '热点事实必须有可核实来源，禁止编造细节',
      '必须讲清与普通人的具体关系，禁止空泛宏大叙事',
      '行动清单只保留 3 件今天能完成的事',
      '下一条追更内容要明确承诺',
    ],
  }),
  builtin({
    id: 'builtin-wechat-longform-v1',
    name: '公众号深度长文四段式',
    category: 'long_article',
    summary: '现象切入 → 底层根因 → 可落地方法论 → 真实案例与检查清单，1500-2500 字深度长文。',
    platforms: ['wechat'],
    duration: 300,
    slots: [
      {
        name: '现象切入',
        pct: 15,
        roleTag: 'hook',
        formula: '最近{现象}越来越明显：{具体场景1}、{具体场景2}；这不是错觉，{数据/观察}。',
        writingTips: '用两个具体场景开场，再给数据或长期观察；不要从概念定义开始。',
        exampleSnippet:
          '最近“开店先做短视频”越来越像一句口号：新店开业先架手机，老店却连营业时间都不更新。',
      },
      {
        name: '底层根因拆解',
        pct: 30,
        roleTag: 'pain',
        formula: '表面看是{表象}，本质是{根因1}与{根因2}共同作用：{机制解释}。',
        writingTips: '根因控制在 2 个，讲清因果机制；区分相关性与因果，引用来源。',
        exampleSnippet: '表面看是流量贵，本质是信任成本上升与到店决策链变长。',
      },
      {
        name: '可落地方法论',
        pct: 35,
        roleTag: 'method',
        formula: '可以按{阶段1}→{阶段2}→{阶段3}推进；每个阶段的标准是{判断标准}。',
        writingTips: '方法论要分阶段、给判断标准与失败信号；避免只给原则不给动作。',
        exampleSnippet: '先做老客唤醒，再做同城内容，最后才投流；每阶段看复购与到店成本。',
      },
      {
        name: '真实案例与检查清单',
        pct: 20,
        roleTag: 'proof',
        formula: '以{真实案例}为例：{过程与数据}；文末给你{数量}条自查清单。',
        writingTips: '案例必须真实可核，数据与时间写清；检查清单 5-7 条，可逐项打勾。',
        exampleSnippet:
          '以我服务的 30 平小店为例：21 天老客唤醒，复购从 3% 到 11%；文末 6 条自查。',
      },
    ],
    requiredFacts: [
      {
        key: 'phenomenon',
        label: '你观察到的真实现象',
        placeholder: '例：新店先架手机，老店不更新营业信息',
      },
      {
        key: 'case',
        label: '一个真实案例与数据',
        placeholder: '例：30 平小店 21 天唤醒，复购 3%→11%',
      },
      {
        key: 'method',
        label: '你的可落地方法论',
        placeholder: '例：老客唤醒 → 同城内容 → 投流，各阶段标准',
      },
    ],
    constraints: [
      '全文 1500-2500 字，四段结构完整',
      '根因不超过 2 个，必须讲清因果机制',
      '案例数据真实可核，注明时间与范围',
      '文末必须有 5-7 条可逐项打勾的检查清单',
    ],
  }),
];
