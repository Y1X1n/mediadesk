package api

import (
	"math"
	"testing"
	"time"

	"mediadesk-go/internal/store"
)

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

func TestTopicScoreDims(t *testing.T) {
	published := time.Now().Add(-24 * time.Hour).UTC().Format(time.RFC3339)
	r := Reference{
		Views: i64p(20000), Fans: i64p(1000), Likes: i64p(1000), Comments: i64p(99), Collects: i64p(200),
		PublishedAt: &published, ObservedAt: published,
		ContentText: "短内容",
	}
	computeReferenceMetrics(&r)
	if r.TopicDemand == nil || *r.TopicDemand != 60 {
		t.Fatalf("demand=%v want 60", r.TopicDemand)
	}
	if r.TopicTimeliness == nil || *r.TopicTimeliness != 100 {
		t.Fatalf("timeliness=%v want 100", r.TopicTimeliness)
	}
	if r.TopicSpread == nil || *r.TopicSpread != 85 {
		t.Fatalf("spread=%v want 85", r.TopicSpread)
	}
	if r.TopicCost == nil || *r.TopicCost != 95 {
		t.Fatalf("cost=%v want 95", r.TopicCost)
	}
	wantTotal := (60*0.25 + 100*0.20 + 85*0.25 + 95*0.10) / 0.80
	if r.TopicScore == nil || math.Abs(*r.TopicScore-wantTotal) > 0.001 {
		t.Fatalf("topicScore=%v want %v", r.TopicScore, wantTotal)
	}
}

func TestTopicMatchFromAccountPersona(t *testing.T) {
	dir := t.TempDir()
	st, err := store.Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	now := store.NowISO()
	if _, err := st.DB.Exec(
		`INSERT INTO accounts (id, slug, name, mode, role_desc, audience, tone_style, catchphrases_json, taboo_words_json, learned_notes, created_at, updated_at)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		"acc-1", "acc-1", "美食号", "general", "家常菜教程", "上班族", "亲切口语", "[]", "[]", "", now, now); err != nil {
		t.Fatal(err)
	}
	if _, err := st.DB.Exec(
		`INSERT INTO references_items (id, account_id, source, title, author, observed_at, content_text, created_at, updated_at)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		"ref-1", "acc-1", "manual", "上班族的家常菜教程", "美食号", now, "上班族家常菜，十分钟搞定晚餐，亲切口语讲解步骤", now, now); err != nil {
		t.Fatal(err)
	}
	srv := &Server{Store: st}
	ref, err := srv.getReference("ref-1")
	if err != nil {
		t.Fatal(err)
	}
	if ref.TopicMatch == nil || *ref.TopicMatch <= 0 {
		t.Fatalf("expected positive topic match, got %v", ref.TopicMatch)
	}
	if ref.TopicScore == nil {
		t.Fatal("topic score must be finalized after match")
	}
}
