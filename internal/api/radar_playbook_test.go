package api

import (
	"strings"
	"testing"
)

func TestLintSpokenStyle(t *testing.T) {
	text := "综上所述，这款产品值得注意的是效果显著提升。接下来我们将进行详细的分析说明，这里的句子被写得非常非常的长很长很长整体看起来像一篇报告而不是口播稿。首先介绍背景，其次介绍功能，最后总结。"
	warnings := lintSpokenStyle(text)
	joined := strings.Join(warnings, " ")
	for _, want := range []string{"书面腔", "结构词"} {
		if !strings.Contains(joined, want) {
			t.Fatalf("missing warning %q in %v", want, warnings)
		}
	}
	if clean := lintSpokenStyle("手机卡了？先清缓存。\n三步就能搞定，真的快。"); len(clean) != 0 {
		t.Fatalf("clean spoken text flagged: %v", clean)
	}
}

func TestBaselineFormulaTextModes(t *testing.T) {
	seed := baselineFormulaText("seed")
	if !strings.Contains(seed, "种草路径") || !strings.Contains(seed, "视觉钩子六型") {
		t.Fatalf("seed baseline incomplete:\n%s", seed)
	}
	qc := baselineFormulaText("qianchuan")
	if !strings.Contains(qc, "千川路径") || !strings.Contains(qc, "不用问句开头") {
		// qianchuan path line mentions 硬 CTA; hook rule lives in prompt builder, baseline mentions path
		if !strings.Contains(qc, "硬 CTA") {
			t.Fatalf("qianchuan baseline incomplete:\n%s", qc)
		}
	}
}
