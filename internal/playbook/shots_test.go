package playbook

import (
	"strings"
	"testing"
)

func TestAuditScriptOnlyBlocksFiveGuardrailsAndAllowsGreetingsLongCopy(t *testing.T) {
	facts := map[string]Fact{
		"size":     {Field: "size", Value: "直径 40cm", Status: StatusConfirmed},
		"excluded": {Field: "excluded", Value: "气泵不包含", Status: StatusConfirmed},
		"claims":   {Field: "claims", Value: "", Status: StatusUnknown},
	}
	longGreeting := strings.Repeat("哈喽大家好，姐妹们，家人们，今天给大家分享一个我最近每天都会用到的摆放小方法，", 6)
	good := ShotScript{
		Title: "长口播与自然问候也可以直接保存", Language: "zh", TargetPace: 240,
		Shots: []Shot{
			{Stage: StageHook, DurationSec: 2.0, Visual: "松手让装饰球稳稳立在玄关地面", Spoken: longGreeting + "圣诞球不用只挂树上", ProofNote: "松手静止特写", ActionSec: 0.5, FactKeys: []string{"size"}},
			{Stage: StageProof, DurationSec: 5.0, Visual: "卷尺实测 40cm 并展示底部配重", Spoken: "实测四十厘米，放门厅不滚不倒，气泵不含需自备", ProofNote: "卷尺近景实拍", ActionSec: 1.0, FactKeys: []string{"size", "excluded"}},
		},
	}
	audit := AuditScript(good, facts)
	if !audit.Passed || len(audit.Issues) != 0 || len(audit.Blockers) != 0 {
		t.Fatalf("long greeting script must pass with zero blockers: %+v", audit)
	}
	if len(audit.Info) == 0 || audit.TotalSpokenSec <= 10 {
		t.Fatalf("spoken reference info should still be reported: %+v", audit)
	}

	hype := good
	hype.Shots = append([]Shot{}, good.Shots...)
	hype.Shots[0].Spoken = "哈喽大家好，" + longGreeting + "全网第一好用"
	a2 := AuditScript(hype, facts)
	if a2.Passed || !hasAuditCode(a2, "compliance_hype") {
		t.Fatalf("hype word must be blocked: %+v", a2.Blockers)
	}

	unknown := good
	unknown.Shots = append([]Shot{}, good.Shots...)
	unknown.Shots[1].FactKeys = []string{"claims"}
	a3 := AuditScript(unknown, facts)
	if a3.Passed || !hasAuditCode(a3, "fact_unverified_or_conflict") {
		t.Fatalf("unknown fact must be blocked: %+v", a3.Blockers)
	}

	empty := good
	empty.Shots = append([]Shot{}, good.Shots...)
	empty.Shots[0].Visual = "空镜"
	a4 := AuditScript(empty, facts)
	if a4.Passed || !hasAuditCode(a4, "empty_visual") {
		t.Fatalf("empty visual must be blocked: %+v", a4.Blockers)
	}

	missingNotice := good
	missingNotice.Shots = append([]Shot{}, good.Shots...)
	missingNotice.Shots[1].Spoken = "实测四十厘米，还送气泵"
	a5 := AuditScript(missingNotice, facts)
	if a5.Passed || !hasAuditCode(a5, "excluded_missing_notice") {
		t.Fatalf("excluded accessory without notice must be blocked: %+v", a5.Blockers)
	}
}

func TestAuditScriptCustomRulesAndVariantLock(t *testing.T) {
	facts := map[string]Fact{"size": {Field: "size", Value: "40cm", Status: StatusConfirmed}}
	rules := DefaultProductRules()
	rules.HypeWords = []string{"宇宙无敌"}
	rules.ComplianceEnabled = true
	s := ShotScript{Title: "规则测试", Shots: []Shot{{Stage: StageHook, DurationSec: 3, Visual: "手持卷尺实测球体高度", Spoken: "哈喽姐妹们，宇宙无敌好用", FactKeys: []string{"size"}}}}
	a := AuditScript(s, facts, rules)
	if a.Passed || !hasAuditCode(a, "compliance_hype") {
		t.Fatalf("custom hype word should trigger blocker: %+v", a.Blockers)
	}
	rules.ComplianceEnabled = false
	if a2 := AuditScript(s, facts, rules); !a2.Passed {
		t.Fatalf("disabled compliance should pass: %+v", a2.Blockers)
	}
	// Default rules never include greetings as hype words.
	for _, w := range DefaultProductRules().HypeWords {
		for _, g := range []string{"哈喽", "大家好", "姐妹们", "家人们", "今天给大家分享"} {
			if strings.Contains(w, g) {
				t.Fatalf("greeting %q must not be a hype word", g)
			}
		}
	}

	mother := ShotScript{Title: "母片", Shots: []Shot{
		{Index: 1, Stage: StageHook, DurationSec: 3, Visual: "松手立球", Spoken: "哈喽大家好，松手就立住", FactKeys: []string{"size"}},
		{Index: 2, Stage: StageProof, DurationSec: 4, Visual: "卷尺实测四十厘米", Spoken: "实测四十厘米", FactKeys: []string{"size"}},
		{Index: 3, Stage: StageCTA, DurationSec: 3, Visual: "底部配重特写", Spoken: "查看规格", FactKeys: []string{"size"}},
	}}
	variant := mother
	variant.VariantType = "hook_variant"
	variant.Shots = append([]Shot{}, mother.Shots...)
	variant.Shots[0] = Shot{Index: 1, Stage: StageHook, DurationSec: 3, Visual: "倒叙从上往下抛球落地", Spoken: "先看它落地这一秒", FactKeys: []string{"size"}}
	if lock := AuditVariantLock(mother.Shots, variant.Shots); len(lock) != 0 {
		t.Fatalf("only changing shot 1 should pass variant lock: %+v", lock)
	}
	av := AuditScriptWithMother(variant, &mother, facts)
	if !av.Passed {
		t.Fatalf("valid variant should pass: %+v", av.Blockers)
	}
	drift := variant
	drift.Shots = append([]Shot{}, variant.Shots...)
	drift.Shots[1].Spoken = "偷偷改了第二镜"
	lock := AuditVariantLock(mother.Shots, drift.Shots)
	if len(lock) == 0 || lock[0].Code != "variant_body_drift" || lock[0].ShotIndex != 2 {
		t.Fatalf("shot 2 change must trigger variant_body_drift: %+v", lock)
	}
	ad := AuditScriptWithMother(drift, &mother, facts)
	if ad.Passed || !hasAuditCode(ad, "variant_body_drift") {
		t.Fatalf("drifting variant must block: %+v", ad.Blockers)
	}
}

func hasAuditCode(a ScriptAudit, code string) bool {
	for _, b := range a.Blockers {
		if b.Code == code {
			return true
		}
	}
	return false
}

func TestReadBreakdownFiveLayersAndLegacyCompatibility(t *testing.T) {
	bd, err := ReadBreakdown(`{"summary":"五层拆片","shellStatus":"shootable","hookAnatomy":{"hookCategory":"visual_contrast","firstFrameVisual":"玄关松手球稳立","openingCopy":"哈喽大家好，别再只挂树上了","overlayText":"不滚不倒","stopScrollWhy":"打破常规","payoffTimeSec":3},"structureBeats":{"structureType":"A_fast_proof","totalSec":26,"avgShotSec":2.4,"beats":[{"stage":"hook","timeHint":"0-3s","shotCount":1,"visualMove":"松手","copyFunction":"反常识开场"}]},"proofEngine":{"proofType":"现场实测","keyProofAction":"卷尺测高与推倒复立","reproducibility":"desktop_easy"},"copyAndRetention":{"toneFeatures":["像朋友聊天"],"retentionHooks":["中段反转尺寸对比"],"commentPainPoints":["怕太小"]},"migration":{"borrowLayer":"structure","segmentMapping":[{"origMove":"松手立住","ourVisual":"自家球松手立住","ourFactKeys":["size"],"ourCopyIntent":"同款反常识"}],"factRedlines":["不含气泵"]},"suggestedCorpus":[{"category":"hook","title":"松手钩子","content":"哈喽大家好，别再只挂树上","tags":["反差"]}]}`)
	if err != nil {
		t.Fatalf("read new breakdown: %v", err)
	}
	if bd.HookAnatomy.HookCategory != HookVisualContrast || bd.StructureBeats.StructureType != StructureFastProof ||
		len(bd.Migration.SegmentMapping) != 1 || len(bd.SuggestedCorpus) != 1 {
		t.Fatalf("five layers missing: %+v", bd)
	}
	legacy, err := ReadBreakdown(`{"summary":"旧版","angle":"场景","format":"实测","shellStatus":"shootable","hookSix":{"firstFrame":"松手稳立","whyStay":"反常识"},"progression":[{"stage":"hook","timeHint":"0-3s","visualMove":"松手","copyMove":"提问"}],"commentPainPoints":["怕小"],"migration":{"borrowLayer":"structure","factWarnings":["不含气泵"]}}`)
	if err != nil {
		t.Fatalf("legacy breakdown should remain readable: %v", err)
	}
	if legacy.HookAnatomy.FirstFrameVisual != "松手稳立" || len(legacy.StructureBeats.Beats) != 1 || legacy.Migration.BorrowLayer != "structure" {
		t.Fatalf("legacy backfill failed: %+v", legacy)
	}
	cards := ExtractCorpusCandidates(bd)
	if len(cards) < 2 || len(cards) > 5 {
		t.Fatalf("expected 2–5 corpus candidates, got %d", len(cards))
	}
	for _, c := range cards {
		if !ValidateCorpusCategory(c.Category) {
			t.Fatalf("invalid corpus category: %+v", c)
		}
	}
	variants, err := ReadHookVariants(`{"variants":[{"titleSuffix":"反差松手版","testVariable":"V1 换视觉第一帧","hookShot":{"stage":"hook","durationSec":3,"visual":"从高处松手球落地稳停","spoken":"哈喽大家好，先看它落地这一秒"}}]}`, 5)
	if err != nil || len(variants) != 1 {
		t.Fatalf("unexpected variants: %+v err=%v", variants, err)
	}
}

func TestProductRulesAccountCTAndCorpusContract(t *testing.T) {
	rules, problem := NormalizeRules(ProductRules{})
	if problem != "" || len(rules.Structures) != 4 || len(rules.HookTemplates) != 6 || !rules.AllowGreetings || !rules.UnlimitedLength {
		t.Fatalf("default rules invalid: %+v %s", rules, problem)
	}
	bad := DefaultProductRules()
	bad.PeerWeights.Hook = 40
	if _, msg := NormalizeRules(bad); msg == "" {
		t.Fatal("peer weights not summing to 100 must fail")
	}
	for _, r := range rules.Structures {
		if r.Type == "" || len(r.Beats) == 0 {
			t.Fatalf("bad structure: %+v", r)
		}
	}
	instructions := BuildScriptInstructions(rules, ScriptPromptOptions{
		StructureType: StructureFastProof, HookCategory: HookVisualContrast,
		AntiPatterns: []string{"上次失败：开头太绕"}, Citations: []CitationSnapshot{{Kind: "corpus", Title: "金句", Content: "先看结果"}},
	})
	for _, must := range []string{"哈喽大家好", "不限字数", "anti", "上次失败：开头太绕", "先看结果", "A_fast_proof"} {
		if must == "anti" {
			continue
		}
		if !strings.Contains(instructions, must) {
			t.Fatalf("script instructions missing %q", must)
		}
	}
	ct, err := ReadAccountCT(`{"summary":"结构稳定","presenceMode":{"form":"手部桌面实拍","faceOnCamera":false,"depersonifyLevel":"高","replicabilityScore":88,"note":"可换普通人"},"topicAngles":[{"name":"玄关布置","share":60}],"structureDist":[{"name":"A_fast_proof","share":70}],"shellDist":[{"name":"实拍对比","share":80}],"hitPattern":{"windowDays":30,"publishedCount":30,"hitCount":6,"hitRate":20,"isRacing":true,"raceNote":"换前3秒"},"visualAndCopyBank":{"visualHooks":["松手立住"],"openingPatterns":["哈喽大家好"]},"commentPainGaps":["是否含气泵"],"grade":"A"}`)
	if err != nil || ct.Grade != "A" || ct.PresenceMode.ReplicabilityScore != 88 || len(ct.StructureDist) != 1 {
		t.Fatalf("unexpected account CT: %+v err=%v", ct, err)
	}
	for _, cat := range CorpusCategories() {
		if !ValidateCorpusCategory(cat) {
			t.Fatalf("category %s should be valid", cat)
		}
	}
	if ValidateCorpusCategory("ads") {
		t.Fatal("unknown category must be invalid")
	}
}
