package editorial

import (
	"fmt"
	"slices"
)

type Study struct {
	Numbers  []int  `json:"numbers"`
	Kind     string `json:"kind"`
	Title    string `json:"title"`
	Analysis string `json:"analysis"`
	Action   string `json:"action,omitempty"`
	Check    string `json:"check"`
}

type Approach struct {
	Reading    map[string][]string `json:"reading"`
	ID         string              `json:"id"`
	Title      string              `json:"title"`
	Fit        string              `json:"fit"`
	Research   string              `json:"research"`
	Idea       string              `json:"idea"`
	Outline    string              `json:"outline"`
	Draft      string              `json:"draft"`
	Avoid      string              `json:"avoid"`
	Analysis   string              `json:"analysis"`
	Monologues []int               `json:"monologues"`
	Episodes   []int               `json:"episodes"`
	Book       []int               `json:"book"`
}

type Foundation struct {
	Version    int        `json:"version"`
	Approaches []Approach `json:"approaches"`
	Monologues []Study    `json:"monologues"`
	Episodes   []Study    `json:"episodes"`
}

func (f Foundation) approach(id string) *Approach {
	for i := range f.Approaches {
		if f.Approaches[i].ID == id {
			return &f.Approaches[i]
		}
	}
	return nil
}

type Technique struct {
	ID     string `json:"id"`
	Title  string `json:"title"`
	Fit    string `json:"fit"`
	Action string `json:"action"`
	Avoid  string `json:"avoid"`
}
type Practice struct {
	Applied   []Technique `json:"applied,omitempty"`
	Version   int         `json:"version"`
	Questions []string    `json:"questions"`
	Options   []Technique `json:"options,omitempty"`
}

var questions = map[string][]string{
	"research": {
		"从实际有的入口找选题。搜索词看怎么问，行业热点和日期看为什么是现在，本人经历看谁能讲，灵感记录看有什么没答完，同行作品看争论在哪里。没有提供的入口不要假称查过。",
		"热点改变了谁的安排？对标新作在回答什么？高表现作品的开头许了什么、后面怎样兑现？原稿里哪个动词或限制词不能省？缺项留空。",
		"分开写材料里看得见的事和编导提出的问题。把听众换成另一位当事人，或把时间挪到决定之后，谁还需要这个答案？",
		"同一个问题，同行怎么答，我们有什么经历能补充或反驳？检验一次相反的条件。没有本人意见时，保留最影响选题的一个疑问。",
	},
	"topics": {
		"今天谁正要作决定？他迟迟定不下来的是哪一件事？把抽象需求换成他能做的动作。对比自己原先的猜测与实际留言。",
		"同一份材料换一个听众，答案和选用细节会怎样变化？只有答案不同才另立一题。说清本人凭什么讲、认同同行哪一点或在哪个条件下不同。",
		"先给能兑现的回答，再决定切入点。把计费方式、交付时间或使用对象换掉试一遍，撤掉不成立的说法。到这里停下，交给用户选题。",
	},
	"analysis": {
		"逐篇找出谁正和谁说什么，开头让人期待哪一个结果。把兑现句接在开头后读，哪些中间段落提供了新条件？",
		"把采访回复、作者复述、环境人声分开。删掉最抢眼的一句，再删掉第二个人的回答，哪一处会迫使下句改写？",
		"有多篇时，按正文区分近似稿和真正的推进。标明前文明确承诺的后续与编导自行对读的关系。",
	},
	"method": {
		"保留能看清承接的连续原句。删一处、换一个行业、再找一个反例，分别检查少了什么、什么仍成立、何时应放弃。",
		"把方法写成一个编导能照做的动作，保留它需要的证据和失效条件。个人称呼、业绩和承诺留在原作。",
	},
	"reference": {
		"每篇只拿当前题用得到的关系。点明原段做了什么、用本业务哪项事实顶替、换条件后哪部分必须撤下。",
		"同行可供比较问题，跨行可供比较讲法。原文若靠两人真实分歧推进，本人没有第二段回应时改用事实对照。",
	},
	"idea": {
		"先用一句话说出听众能拿去用的答案，核对定题时的判断。这个说话人亲手做过、亲眼看过或有权说明什么？",
		"从答案倒推不同的开场。直接答复、一次变化、一次真实追问分别要什么材料？保留能展开的方向，写清为什么舍掉另一个。",
		"想一想这件事换成同行或顾客，哪一段就不必讲了。把本业务放在能解决问题的那一步，避免独立追加宣传。",
	},
	"outline": {
		"开头引出了什么期待？哪一步把答案交给听众？若挪走一段不影响答案，删去或合并。长讲解可以带着一件等结果的小事走到结尾。",
		"每段只写它新提供的条件、事实出处和读者接着会问什么。第二个人出声后，下一句应当随之改变。没有真实对话就用本人解释。",
		"价格、数量、时间、前提和例外成组保留。事实、推算、原话、转述分开。结尾回到听众能做的决定。",
	},
	"draft": {
		"沿已选主线写一篇能连贯读出的正文。用一个看得见的动作接住形容词。招呼、长句、修辞可留，去掉换行后也要像这个人会说的话。",
		"把开头和兑现句放在一起读，找出跳过的条件。把本人和旁观者换位，删去没有依据的经历、引语、情绪或承诺。",
		"改完再核算数字、单位和例外。把还需核实的一项留在稿外。正文到回答完成为止，去掉创作说明、镜头、拍摄和发布安排。",
	},
	"revise": {
		"先定哪些事实、说话人和上下文不能变。只改指定范围，保留原作者的判断、习惯和语气。",
		"接上前后句通读。换掉一个条件会不会改掉承诺？去掉断行还有同样的意思吗？把修改理由和未决条件留在稿外。",
	},
}

func (a Approach) technique(step string) Technique {
	action := a.Research
	switch step {
	case "reference", "idea":
		action = a.Idea
	case "outline":
		action = a.Outline
	case "draft", "revise":
		action = a.Draft
	}
	return Technique{a.ID, a.Title, a.Fit, action, a.Avoid}
}

func (r *Run) planPractice() {
	catalog := r.knowledge()
	r.Practice = map[string]Practice{}
	chosen := ""
	if r.Commission != nil {
		chosen = r.Commission.Brief.Approach
	}
	for _, step := range r.Flow.Steps {
		v := Practice{Version: catalog.Foundation.Version, Questions: questions[step.ID]}
		if step.ID != "analysis" && step.ID != "method" {
			for _, a := range catalog.Foundation.Approaches {
				if chosen == "" || chosen == a.ID {
					v.Options = append(v.Options, a.technique(step.ID))
				}
			}
		}
		r.Practice[step.ID] = v
	}
}

func (r *Run) selectIdea() {
	idea := r.Outputs["idea"]
	if idea.Choice < 0 || idea.Choice >= len(idea.Ideas) {
		return
	}
	key := idea.Ideas[idea.Choice].Approach
	if key == "" {
		return
	}
	for _, step := range []string{"outline", "draft"} {
		p, ok := r.Practice[step]
		if !ok {
			continue
		}
		i := slices.IndexFunc(p.Options, func(t Technique) bool { return t.ID == key })
		if i >= 0 {
			p.Options = []Technique{p.Options[i]}
			r.Practice[step] = p
		}
	}
}

func (a Approach) reading() map[string][]string {
	pair := func(i, j int) []string {
		return []string{fmt.Sprintf("copy-%02d", a.Book[i]), fmt.Sprintf("copy-%02d", a.Book[j])}
	}
	return map[string][]string{"idea": pair(0, 1), "outline": pair(1, 2), "draft": pair(2, 3), "reference": pair(0, 2), "revise": pair(2, 3)}
}
