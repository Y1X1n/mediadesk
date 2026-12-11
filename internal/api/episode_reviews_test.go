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

func TestDiagnoseReviewStages(t *testing.T) {
	mkRow := func(days int, views int64) loadedReviewRow {
		return loadedReviewRow{
			ReviewSnapshotRow: ReviewSnapshotRow{Platform: "douyin", PlatformItemID: "w1", Views: &views},
			Days:              days,
		}
	}
	all := []loadedReviewRow{
		mkRow(0, 100), mkRow(1, 600), mkRow(3, 1000), mkRow(5, 1100), mkRow(7, 1150),
	}
	summary := EpisodeReviewSummary{TotalViews: 1150}
	diag := diagnoseReview(nil, all, 7, summary)
	if diag.Stage != "decay" {
		t.Fatalf("stage=%s want decay (ratio=%v)", diag.Stage, diag.DecayRatio)
	}
	if diag.DecayRatio == nil || *diag.DecayRatio >= 0.4 {
		t.Fatalf("decayRatio=%v want <0.4", diag.DecayRatio)
	}
	diag1 := diagnoseReview(nil, all[:2], 1, summary)
	if diag1.Stage != "learning" {
		t.Fatalf("milestone1 stage=%s want learning", diag1.Stage)
	}
}
