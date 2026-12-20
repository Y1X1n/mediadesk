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
	telegraphic := lintSpokenStyle("进门。先闻。没味。过了。看沙发。摸缝。干净。记一分。")
	if !strings.Contains(strings.Join(telegraphic, " "), "电报体") {
		t.Fatalf("telegraphic script not flagged: %v", telegraphic)
	}
	mismatch := lintSpokenStyle("(0-3s) 你好。\n(3-6s) 再见。")
	if !strings.Contains(strings.Join(mismatch, " "), "时长与字数不匹配") {
		t.Fatalf("duration/char mismatch not flagged: %v", mismatch)
	}
	natural := "我一进门先不聊别的，先低下头闻一下，嗯，这个味儿对了。你看这包厢，我第一眼看的是沙发缝，手伸进去摸一把，行，没东西；再把麦克风海绵捏一下，干爽，没有那种闷久了的潮味。说白了不是我挑毛病，是客人手一摸、嘴一碰就知道你到底用没用心。"
	if ws := lintSpokenStyle(natural); len(ws) != 0 {
		t.Fatalf("natural spoken script flagged: %v", ws)
	}
}

func TestBaselineFormulaTextModes(t *testing.T) {
	seed := baselineFormulaText("seed")
	if !strings.Contains(seed, "种草路径") || !strings.Contains(seed, "视觉钩子六型") {
		t.Fatalf("seed baseline incomplete:\n%s", seed)
	}
	direct := baselineFormulaText("direct")
	if !strings.Contains(direct, "强钩子路径") || !strings.Contains(direct, "不用问句开头") ||
		!strings.Contains(direct, "明确行动点") {
		t.Fatalf("direct baseline incomplete:\n%s", direct)
	}
}
