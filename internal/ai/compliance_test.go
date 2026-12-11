package ai

import (
	"strings"
	"testing"
)

func complianceHitLabels(hits []ComplianceHit) []string {
	out := []string{}
	for _, h := range hits {
		out = append(out, h.MatchedText+"|"+h.Category+"|"+h.Severity)
	}
	return out
}

func TestScanComplianceGroups(t *testing.T) {
	text := "这款产品包治百病，保证收益稳赚不赔！加微信咨询，手机号13812345678，一键三连支持一下，百分百有效。"
	hits := ScanComplianceHits(text)
	got := complianceHitLabels(hits)
	wantSubs := []string{"包治百病|资质/专业声称|high", "保证收益|资质/专业声称|high", "稳赚不赔|资质/专业声称|high", "加微信|站外导流|high", "13812345678|站外导流|high", "一键三连|诱导互动|medium", "百分百|绝对化/风险用语|high"}
	for _, want := range wantSubs {
		found := false
		for _, g := range got {
			if g == want {
				found = true
				break
			}
		}
		if !found {
			t.Fatalf("missing hit %q in %v", want, got)
		}
	}
	// Rune indices must slice back to the matched text.
	runes := []rune(text)
	for _, h := range hits {
		if string(runes[h.Start:h.End]) != h.MatchedText {
			t.Fatalf("hit %s indices [%d:%d] slice %q != matched %q", h.ID, h.Start, h.End, string(runes[h.Start:h.End]), h.MatchedText)
		}
	}
	// Ascending, non-overlapping, sequential ids.
	for i := 1; i < len(hits); i++ {
		if hits[i].Start < hits[i-1].End {
			t.Fatalf("overlapping hits at %d: %+v", i, hits)
		}
	}
}

func TestScanComplianceCleanText(t *testing.T) {
	if hits := ScanComplianceHits("这款手机续航不错，屏幕也很流畅，适合日常使用。"); len(hits) != 0 {
		t.Fatalf("clean text produced hits: %v", hits)
	}
}

func TestScanComplianceTimeEfficacy(t *testing.T) {
	hits := ScanComplianceHits("这瓶精华28天淡斑率83%，7天见效，10分钟缓解敏感")
	found := map[string]bool{}
	for _, h := range hits {
		found[h.Category] = true
		if h.Category == "资质/专业声称" && !strings.Contains(h.Reason, "时间+功效") {
			t.Fatalf("time-efficacy hit reason missing 广审标记: %+v", h)
		}
	}
	if !found["资质/专业声称"] {
		t.Fatalf("expected 时间+功效 hits, got %+v", hits)
	}
}

func TestScanComplianceTimeEfficacyAcrossComma(t *testing.T) {
	hits := ScanComplianceHits("坚持用28天，淡斑真的有变化了。")
	found := false
	for _, h := range hits {
		if h.Category == "资质/专业声称" {
			found = true
		}
	}
	if !found {
		t.Fatalf("comma-separated time+efficacy must hit, got %+v", hits)
	}
}
