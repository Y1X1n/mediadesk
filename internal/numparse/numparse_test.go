package numparse

import "testing"

func expectInt(t *testing.T, got *int64, want int64) {
	t.Helper()
	if got == nil || *got != want {
		t.Fatalf("got %v want %d", got, want)
	}
}

func TestCompactGolden(t *testing.T) {
	expectInt(t, Compact("1.2万"), 12000)
	expectInt(t, Compact("3.4w"), 34000)
	expectInt(t, Compact("10万+"), 100000)
	expectInt(t, Compact("1,234"), 1234)
	expectInt(t, Compact("2.5亿"), 250000000)
	expectInt(t, Compact("1.5千"), 1500)
	expectInt(t, Compact("1,234 views"), 1234)
	expectInt(t, Compact(987.6), 988)
	expectInt(t, Compact(int64(42)), 42)
	if Compact("—") != nil || Compact("") != nil || Compact(nil) != nil || Compact("abc") != nil {
		t.Fatal("unparseable must be nil")
	}
}

func TestStrictGolden(t *testing.T) {
	expectInt(t, Strict("1.2万"), 12000)
	expectInt(t, Strict("2.5亿"), 250000000)
	expectInt(t, Strict("3.9"), 3) // truncating, unlike Compact rounding
	expectInt(t, Strict("1,234"), 1234)
	expectInt(t, Strict("2.5k"), 2500)
	expectInt(t, Strict("1.5m"), 1500000)
	if Strict("10万+") != nil {
		t.Fatal("trailing + must fail Strict (whole-string semantics)")
	}
	if Strict("abc") != nil || Strict("") != nil {
		t.Fatal("garbage must be nil")
	}
}

func TestLabelNumberGolden(t *testing.T) {
	expectInt(t, LabelNumber("粉丝 12.3万 获赞 456万", "粉丝"), 123000)
	expectInt(t, LabelNumber("播放 1.2万 点赞 3456", "播放"), 12000)
	expectInt(t, LabelNumber("1.2万播放量", "播放"), 12000)
	expectInt(t, LabelNumber("点赞：3,456", "点赞"), 3456)
	if LabelNumber("没有数字", "播放") != nil {
		t.Fatal("missing label number must be nil")
	}
}

func TestTruncateGolden(t *testing.T) {
	expectInt(t, Truncate("1.5亿"), 150000000) // 亿 fix (was 15000 in the old switch)
	expectInt(t, Truncate("1.2万"), 12000)
	expectInt(t, Truncate("10万+"), 10) // Sscan tolerance: trailing junk ignored, no suffix applied
	expectInt(t, Truncate(987.6), 987) // truncating, unlike Compact rounding
	expectInt(t, Truncate("2.5k"), 2500)
	if Truncate("abc") != nil || Truncate(nil) != nil || Truncate("") != nil {
		t.Fatal("garbage must be nil")
	}
}

func TestLeadingTokenGolden(t *testing.T) {
	expectInt(t, LeadingToken("1.2万播放"), 12000)
	expectInt(t, LeadingToken("1.5亿观看"), 150000000)
	expectInt(t, LeadingToken("3456"), 3456)
	expectInt(t, LeadingToken("2.5k粉丝"), 2500)
	expectInt(t, LeadingToken("3.9万"), 39000)
	if LeadingToken("abc123") != nil || LeadingToken("") != nil {
		t.Fatal("non-numeric leading token must be nil")
	}
}
