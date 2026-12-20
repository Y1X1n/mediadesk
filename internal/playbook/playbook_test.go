package playbook

import "testing"

func intPtr(v int) *int { return &v }

func TestNormalizeFactAndClassifyChange(t *testing.T) {
	f, errMsg := NormalizeFact(Fact{Field: "size", Value: " 40cm ", Status: StatusConfirmed, Source: " 实测 "})
	if errMsg != "" || f.Value != "40cm" || f.Source != "实测" || f.Status != StatusConfirmed {
		t.Fatalf("unexpected fact: %+v err=%q", f, errMsg)
	}
	empty, errMsg := NormalizeFact(Fact{Field: "size", Value: "   ", Status: StatusConfirmed})
	if errMsg != "" || empty.Status != StatusUnknown || empty.Value != "" {
		t.Fatalf("empty value must downgrade to unknown: %+v err=%q", empty, errMsg)
	}
	unk, errMsg := NormalizeFact(Fact{Field: "claims", Value: "防水", Status: StatusUnknown})
	if errMsg != "" || unk.Value != "" {
		t.Fatalf("unknown fact must clear value: %+v err=%q", unk, errMsg)
	}
	if _, msg := NormalizeFact(Fact{Field: "bogus", Value: "x", Status: StatusProvided}); msg == "" {
		t.Fatal("invalid field should fail")
	}
	if _, msg := NormalizeFact(Fact{Field: "custom:包装颜色", Value: "暖红", Status: StatusProvided}); msg != "" {
		t.Fatalf("valid custom field failed: %q", msg)
	}

	// Size change is major; material change is important; selling point is local.
	if got := ClassifyChange(Fact{Field: "size", Value: "60cm", Status: StatusAssumed}, Fact{Field: "size", Value: "40cm", Status: StatusConfirmed}); got != ImpactMajor {
		t.Fatalf("size change impact = %d, want %d", got, ImpactMajor)
	}
	if got := ClassifyChange(Fact{Field: "material", Value: "塑料", Status: StatusProvided}, Fact{Field: "material", Value: "PVC", Status: StatusConfirmed}); got != ImpactImportant {
		t.Fatalf("material change impact = %d, want %d", got, ImpactImportant)
	}
	if got := ClassifyChange(Fact{Field: "selling", Value: "轻便", Status: StatusProvided}, Fact{Field: "selling", Value: "可悬挂可站立", Status: StatusConfirmed}); got != ImpactLocal {
		t.Fatalf("selling change impact = %d, want %d", got, ImpactLocal)
	}
	if got := ClassifyChange(Fact{Field: "size", Value: "40cm", Status: StatusProvided}, Fact{Field: "size", Value: "40cm", Status: StatusConfirmed}); got != ImpactLocal {
		t.Fatalf("same-value upgrade impact = %d, want %d", got, ImpactLocal)
	}
	if got := ClassifyChange(Fact{Field: "size", Value: "40cm", Status: StatusConfirmed}, Fact{Field: "size", Value: "40cm", Status: StatusUnknown}); got != ImpactMajor {
		t.Fatalf("downgrade major field to unknown impact = %d, want %d", got, ImpactMajor)
	}
}

func TestEvaluateIdeaGateAndAffectedBy(t *testing.T) {
	facts := map[string]Fact{
		"size":      {Field: "size", Value: "直径 40cm", Status: StatusConfirmed},
		"structure": {Field: "structure", Value: "顶部挂环且底部可独立站立", Status: StatusConfirmed},
		"claims":    {Field: "claims", Value: "", Status: StatusUnknown},
	}
	idea := Idea{
		Audience:     "想布置门厅和客厅的家庭主妇",
		Scene:        "周末布置圣诞角，树上位置不够",
		Need:         "低成本让多个空间有节日氛围",
		Motive:       "不用只局限于挂在圣诞树上",
		SellingPoint: "40cm 可悬挂也可独立站立",
		Angle:        "使用方式拓展",
		HookType:     "认知冲突",
		FirstFrame:   "镜头直接松手，装饰球稳稳立在玄关地面",
		StayReason:   "大家以为圣诞球只能挂树枝",
		Curiosity:    "它为什么不会滚走",
		Payoff:       "展示底部平衡结构与顶部挂环两种用法",
		Proof:        "连续一镜实拍松手站立与挂门框",
		Format:       "产品实测",
		CTA:          "点左下角看 40cm 现货款式",
		Difficulty:   "低",
		TestGoal:     "验证多场景摆放的点击率",
		Risk:         "画面出现打气筒时标注气泵不包含",
		FactKeys:     []string{"size", "structure"},
	}
	p1Scores := Scores{Audience: intPtr(2), Hook: intPtr(2), Proof: intPtr(2), Purchase: intPtr(1), Feasibility: intPtr(2)}
	v := Evaluate(idea, p1Scores, false, facts)
	if v.Priority != PriorityP1 || v.Total == nil || *v.Total != 9 || len(v.Issues) != 0 {
		t.Fatalf("expected clean P1 (9), got %+v", v)
	}

	// Conflict vetoes regardless of high score.
	veto := Evaluate(idea, p1Scores, true, facts)
	if veto.Priority != PriorityVetoed || veto.Total != nil {
		t.Fatalf("conflict must veto: %+v", veto)
	}

	// Relying on an unknown fact caps P1 to P2.
	withUnknown := idea
	withUnknown.FactKeys = []string{"size", "claims"}
	capped := Evaluate(withUnknown, p1Scores, false, facts)
	if capped.Priority != PriorityP2 {
		t.Fatalf("unknown fact must cap at P2: %+v", capped)
	}

	// Change ripple check: major/important affect all; local affects only dependent ideas.
	changes := []Change{
		{Revision: 2, Field: "selling", Impact: ImpactLocal},
		{Revision: 3, Field: "size", Impact: ImpactMajor},
		{Revision: 4, Field: "notes", Impact: ImpactLocal},
	}
	affected := AffectedBy(idea, 1, changes)
	if len(affected) != 1 || affected[0].Revision != 3 {
		t.Fatalf("expected only revision 3 to affect idea, got %+v", affected)
	}
}

func TestReadMatrixAndHypeWords(t *testing.T) {
	facts := map[string]Fact{
		"size": {Field: "size", Value: "40cm", Status: StatusConfirmed},
	}
	raw := `{"ideas":[
		{"audience":"门厅装饰用户","scene":"玄关缺亮点","need":"快速出氛围","motive":"省心摆放","sellingPoint":"40cm 多摆放","angle":"场景拓展","hookType":"结果前置","firstFrame":"松手独立站立","stayReason":"打破只能挂树的认知","curiosity":"怎么放都稳吗","payoff":"演示门厅和挂环","proof":"一镜实拍","format":"产品实测","cta":"点击查看","difficulty":"低","testGoal":"测点击","risk":"不含气泵","factKeys":["size","bogus"],"scores":{"audience":2,"hook":2,"proof":2,"purchase":1,"feasibility":2}},
		{"audience":"不完整项","angle":"缺镜头"}
	]}`
	got, dropped, err := ReadMatrix(raw, facts, 10)
	if err != nil {
		t.Fatalf("ReadMatrix failed: %v", err)
	}
	if len(got) != 1 || dropped != 1 {
		t.Fatalf("got=%d dropped=%d", len(got), dropped)
	}
	if len(got[0].Idea.FactKeys) != 1 || got[0].Idea.FactKeys[0] != "size" {
		t.Fatalf("invalid factKeys should be filtered: %+v", got[0].Idea.FactKeys)
	}
	if words := HypeWords(Idea{FirstFrame: "必火爆款神器"}); len(words) != 2 {
		t.Fatalf("expected 2 hype words, got %v", words)
	}
}
