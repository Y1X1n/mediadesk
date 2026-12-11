package api

import (
	"strings"
	"testing"
)

func TestSuggestRootCauseThresholds(t *testing.T) {
	neg := -50.0
	s := suggestRootCause(EpisodeReviewSummary{DeltaPct: &neg, TotalViews: 100})
	if !strings.Contains(s, "下滑") {
		t.Fatalf("decline cause=%q", s)
	}
	lowEngage := 1.2
	s = suggestRootCause(EpisodeReviewSummary{
		TotalViews: 100,
		Platforms:  []PlatformReviewSlice{{Platform: "douyin", EngagementRate: &lowEngage}},
	})
	if !strings.Contains(s, "互动率偏低") {
		t.Fatalf("low-engage cause=%q", s)
	}
	pos := 10.0
	s = suggestRootCause(EpisodeReviewSummary{DeltaPct: &pos, TotalViews: 100})
	if !strings.Contains(s, "增长健康") {
		t.Fatalf("healthy cause=%q", s)
	}
}
