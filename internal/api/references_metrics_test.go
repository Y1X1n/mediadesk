package api

import "testing"

func i64p(v int64) *int64 { return &v }

func TestComputeReferenceMetrics(t *testing.T) {
	r := Reference{Views: i64p(10000), Fans: i64p(100), Likes: i64p(500), Collects: i64p(100), Comments: i64p(50), Shares: i64p(20)}
	computeReferenceMetrics(&r)
	if r.LowFanScore == nil || *r.LowFanScore != 100 {
		t.Fatalf("lowFanScore=%v want 100", r.LowFanScore)
	}
	if r.CollectRate == nil || *r.CollectRate != 0.2 {
		t.Fatalf("collectRate=%v want 0.2", r.CollectRate)
	}
	wantEngage := float64(670) / 10000
	if r.EngageRate == nil || *r.EngageRate != wantEngage {
		t.Fatalf("engageRate=%v want %v", r.EngageRate, wantEngage)
	}
	empty := Reference{}
	computeReferenceMetrics(&empty)
	if empty.LowFanScore != nil || empty.EngageRate != nil || empty.CollectRate != nil {
		t.Fatalf("empty reference must have nil metrics: %+v", empty)
	}
	zeroFans := Reference{Views: i64p(10), Fans: i64p(0)}
	computeReferenceMetrics(&zeroFans)
	if zeroFans.LowFanScore != nil {
		t.Fatalf("zero fans must yield nil lowFanScore, got %v", *zeroFans.LowFanScore)
	}
}

func TestReferenceSortOrderKeys(t *testing.T) {
	for _, key := range []string{"likes", "collects", "fans", "lowfan", "engage", "collectRate", "latest", "bogus"} {
		if got := referenceSortOrder(key); got == "" {
			t.Fatalf("sort key %q produced empty order", key)
		}
	}
	if referenceSortOrder("bogus") != "created_at DESC" {
		t.Fatal("unknown sort key must fall back to latest")
	}
}

func TestComputeCreatorOutliersBaseline(t *testing.T) {
	old := "2026-01-01T00:00:00.000Z"
	mk := func(views int64, pub string) CreatorWork {
		p := pub
		return CreatorWork{Views: &views, PublishedAt: &p}
	}
	works := []CreatorWork{
		mk(100, old), mk(100, old), mk(100, old), mk(100, old), mk(100, old),
		mk(350, old), // 3.5x outlier
		mk(20, old),  // 0.2x flop
	}
	computeCreatorOutliers(works)
	if works[5].OutlierScore == nil || *works[5].OutlierScore != 3.5 {
		t.Fatalf("outlier score=%v want 3.5", works[5].OutlierScore)
	}
	if works[6].OutlierScore == nil || *works[6].OutlierScore != 0.2 {
		t.Fatalf("flop score=%v want 0.2", works[6].OutlierScore)
	}
	// Too few settled samples -> no scores.
	few := []CreatorWork{mk(100, old), mk(900, old)}
	computeCreatorOutliers(few)
	if few[1].OutlierScore != nil {
		t.Fatal("baseline <5 must not score")
	}
}
