package director

const EvidencePolicy = "text-evidence-v2"

type textTreatment struct {
	pattern, condition, beat string
}

var textTreatments = map[string]textTreatment{
	"question":   {"用问题连接读者的情境", "能从文字中选出与项目目标相关的问题", "交代本项目要回答的问题"},
	"process":    {"分步组织文字说明", "项目材料能解释哪些步骤和条件", "安排过程说明，不承诺结果"},
	"comparison": {"用相同口径组织比较", "双方对象和条件足够可比", "列出要比较的项目和条件"},
	"limits":     {"交代适用条件和限制", "文字中可回查边界或不确定处", "说明哪些条件仍未核实"},
}

func treatmentGap(code string) string {
	switch code {
	case "visual":
		return "visual_basis_missing"
	case "result":
		return "result_basis_missing"
	case "causal":
		return "causal_basis_missing"
	case "unverified":
		return "interpretation_basis_missing"
	default:
		return ""
	}
}

func pendingTreatment(code string) string {
	if treatmentGap(code) != "" {
		return code
	}
	return "unverified"
}

// A quote locates words. Only closed, non-assertive segment functions cross
// into a confirmable outline; free-form interpretation does not.
func compileTextTreatment(p *Proposal) {
	p.Policy = EvidencePolicy
	p.Reason = "按当前文字证据安排段落，并保留无法核对的判断。"
	p.Observations = nil
	for i := range p.Patterns {
		c := &p.Patterns[i]
		if t, ok := textTreatments[c.Code]; ok && c.Function == "" && c.When == "" {
			c.Function, c.When = t.pattern, t.condition
		} else {
			c.Code = pendingTreatment(c.Code)
			c.Function, c.When = "手法待核", "定位原句不能代替核对判断"
		}
	}
	for i := range p.Beats {
		b := &p.Beats[i]
		if b.Purpose == "" {
			if t, ok := textTreatments[b.Code]; ok {
				b.Purpose = t.beat
			} else {
				switch b.Code {
				case "text_reference":
					b.Purpose = "引用能回查的文字，不推断画面或效果"
				case "own_record":
					b.Purpose = "引用本项目原有记录，不作额外推断"
					if b.Claim == "" {
						b.Claim = "fact"
					}
				case "return":
					b.Purpose = "回到开头的问题，说明目前能回答什么"
				}
			}
			if b.Purpose != "" {
				continue
			}
		}
		b.Code = pendingTreatment(b.Code)
		b.Purpose = "待核对这个段落的依据"
	}
}
