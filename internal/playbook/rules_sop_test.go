package playbook

import (
	"strings"
	"testing"
)

func TestSOPTextCarriesEditableRules(t *testing.T) {
	r := DefaultProductRules()
	r.Notes = "口吻：老板第一视角，禁念稿腔。"
	r.AntiPatterns = []string{"电报体一句一动作"}
	text := r.SOPText()
	for _, want := range []string{"禁词", "问候语", "不限制字数", "结构[", "钩子[", "老板第一视角", "电报体", "待核"} {
		if !strings.Contains(text, want) {
			t.Fatalf("SOPText missing %q:\n%s", want, text)
		}
	}
	off := r
	off.ComplianceEnabled = false
	if strings.Contains(off.SOPText(), "禁词（命中即改写") {
		t.Fatal("disabled compliance still lists hype blocker")
	}
}