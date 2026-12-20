package editorial

import (
	_ "embed"
	"encoding/json"
)

//go:embed guides.json
var guidesJSON []byte

//go:embed patterns.json
var patternsJSON []byte

func publicCatalog() Catalog {
	f := Foundation{Version: 1, Approaches: []Approach{}, Monologues: []Study{}, Episodes: []Study{}}
	links := [][]int{{55, 27, 67, 75}, {1, 41, 63, 23}, {64, 49, 10, 2}, {3, 43, 20, 77}, {8, 37, 23, 62}, {65, 29, 26, 68}, {66, 9, 63, 77}, {46, 47, 61, 60}, {1, 24, 10, 23}}
	steps := [][3]string{
		{"核对亲历者、时点和他看得见的范围。", "从被质疑的细节切入，依观察顺序补上动作和结果。", "把亲见、转述和推断分开，用当事人能确认的动词。"},
		{"找出各方实际经手的环节和权限。", "从一次交接倒查上一步，再说明谁决定下一步。", "每段标清动作归属，删去不属于说话人的承诺。"},
		{"收集同一问题在不同条件下的具体结果。", "固定问题，逐次改变一个场景条件，比较答案。", "让听众先辨认自己所在的环境，再听对应做法。"},
		{"确认前后两次记录是否同口径，找出期间的变动。", "起点和结果各占一段，中间只放改变判断的行动。", "用相同的参照描述两次状态，标出仍然未知的部分。"},
		{"确认统计范围、时间、分母和排除项。", "先给听众要做的决定，随后换算成每次选择的代价。", "读一遍数字能否听懂，保留关键单位和限制。"},
		{"按日期整理当时掌握的信息与后来的反馈。", "先给结果，再回到决定前，交代当时为什么那样选。", "删去事后才知道却写成当时已知的理由。"},
		{"把原问题、原回答和未回答的部分分列。", "先给第一句回答，再追问其中一个条件，直到可以做决定。", "下一问要能听出上一答的影响，没问过的不要补对白。"},
		{"找一件受众熟悉且关系相近的事。", "从熟悉动作入手，每次只对应一个陌生关系，最后回到原问题。", "说明两件事从哪一步开始不再相似。"},
		{"查清问题所需的最小事实和一个例外。", "一句答复后紧跟成立条件，再补足可核实的依据。", "把最会改变选择的限制贴着答案说，删去重复铺垫。"},
	}
	for i, v := range [][5]string{
		{"witness", "现场观察", "有亲历者或记录", "按观察次序描述事实，标清观察者。", "没有亲历资料时不要编造现场。"},
		{"responsibility", "角色分工", "需要多人配合", "分清各方能做的事和交接条件。", "不要代替他人作出承诺。"},
		{"scene", "场景说明", "同一个问题在不同环境下有不同答案", "说明发生地点、条件和具体选择。", "场景不能代替证据。"},
		{"return", "前后对照", "有可以比较的两次记录", "先交代起点，再用相同口径呈现变化。", "无法比较时不下结论。"},
		{"unit", "量化比较", "有数字和明确的计算条件", "统一单位并说明适用范围。", "口径不明时只列已知数据。"},
		{"after", "过程复盘", "结果已有记录", "按时间线回看关键决定与后果。", "不要把先后关系当成因果。"},
		{"follow", "问答追踪", "有明确的问题和来自当事人的回答", "从回答中找出还需要澄清的条件。", "缺少回复时保留问题。"},
		{"analogy", "类比解释", "受众需要理解复杂概念", "说明相似之处以及类比到哪里失效。", "类比不能证明结论。"},
		{"direct", "直接回答", "问题具体且信息充分", "先给答案，随后说清适用条件。", "有争议时列出依据。"},
	} {
		a := Approach{ID: v[0], Title: v[1], Fit: v[2], Research: steps[i][0], Idea: v[3], Outline: steps[i][1], Draft: steps[i][2], Analysis: v[2] + "时，" + v[3], Avoid: v[4], Reading: map[string][]string{}, Monologues: []int{}, Episodes: []int{}, Book: links[i]}
		a.Reading = a.reading()
		f.Approaches = append(f.Approaches, a)
	}
	c := Catalog{Title: "通用文案方法", Edition: "选题、表达与复核", Foundation: f, Defaults: readingDefaults(), MethodLimit: maxMethods, PageLimit: 2}
	if json.Unmarshal(guidesJSON, &c.Pages) != nil || json.Unmarshal(patternsJSON, &c.Patterns) != nil {
		panic("invalid editorial toolkit")
	}
	for i := range c.Pages {
		c.Pages[i].Book = c.Title
		c.Pages[i].Version = bookVersion
	}
	for i := range c.Patterns {
		m := &c.Patterns[i]
		m.Enabled = true
		m.Version = 1
		m.Quotes = []Quote{}
	}
	return c
}
