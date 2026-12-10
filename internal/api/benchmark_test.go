package api

import (
	"encoding/json"
	"testing"
	"time"

	"mediadesk-go/internal/store"
)

func TestBenchmarkMatrixAndCompareGuards(t *testing.T) {
	workspace := t.TempDir()
	userData := t.TempDir()
	st, err := store.Open(workspace)
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	srv := &Server{Store: st, Secrets: store.NewSecrets(userData), UserDataDir: userData, Version: "test"}
	handler := srv.Handler()

	now := time.Now().UTC()
	recent := now.Add(-24 * time.Hour).Format("2006-01-02T15:04:05.000Z")
	old := now.Add(-90 * 24 * time.Hour).Format("2006-01-02T15:04:05.000Z")
	seed := func(id, name string, followers int64) {
		if _, err := st.DB.Exec(
			`INSERT INTO tracked_creators (id, platform, uid, name, profile_url, avatar_url, ip_location, bio, tags_json, followers, total_likes, total_works, deep_report_json, last_synced_at, created_at, updated_at)
			 VALUES (?, 'douyin', ?, ?, NULL, NULL, NULL, '', '[]', ?, NULL, NULL, NULL, NULL, ?, ?)`,
			id, id+"-uid", name, followers, store.NowISO(), store.NowISO()); err != nil {
			t.Fatal(err)
		}
	}
	seed("bench-a", "甲号", 1000)
	seed("bench-b", "乙号", 5000)
	work := func(creatorID, wid, title string, likes int64, published string) {
		if _, err := st.DB.Exec(
			`INSERT INTO creator_works (id, creator_id, platform_item_id, title, url, cover_url, published_at, duration_sec, views, likes, collects, shares, comments, transcript, created_at, updated_at)
			 VALUES (?, ?, ?, ?, NULL, NULL, ?, NULL, NULL, ?, NULL, NULL, NULL, NULL, ?, ?)`,
			wid, creatorID, wid, title, published, likes, store.NowISO(), store.NowISO()); err != nil {
			t.Fatal(err)
		}
	}
	// 甲：点赞 [10,20,100] 中位 20，爆款阈值 40 → 1 爆款，爆款率 33.3；近30天 2 条
	work("bench-a", "wa1", "甲作一", 10, recent)
	work("bench-a", "wa2", "甲作二", 20, recent)
	work("bench-a", "wa3", "甲爆款", 100, old)
	// 乙：点赞 [5] 中位 5，无爆款；近30天 0 条（唯一作品在 90 天前）
	work("bench-b", "wb1", "乙作一", 5, old)

	env := call(t, handler, "benchmark.matrix", map[string]any{"creatorIds": []any{"bench-a", "bench-b"}})
	if !env.OK {
		t.Fatalf("benchmark.matrix: %+v", env.Error)
	}
	var matrix struct {
		Rows []struct {
			CreatorID    string   `json:"creatorId"`
			Followers    int64    `json:"followers"`
			SampleSize   int      `json:"sampleSize"`
			MonthlyCount *int     `json:"monthlyCount"`
			MedianLikes  *int64   `json:"medianLikes"`
			HitCount     int      `json:"hitCount"`
			HitRate      *float64 `json:"hitRate"`
			TopHitTitle  *string  `json:"topHitTitle"`
		} `json:"rows"`
		Best struct {
			Followers   *string `json:"followers"`
			MedianLikes *string `json:"medianLikes"`
		} `json:"best"`
	}
	if err := json.Unmarshal(env.Data, &matrix); err != nil {
		t.Fatal(err)
	}
	if len(matrix.Rows) != 2 {
		t.Fatalf("rows=%d", len(matrix.Rows))
	}
	a := matrix.Rows[0]
	if a.MedianLikes == nil || *a.MedianLikes != 20 || a.HitCount != 1 || a.HitRate == nil || *a.HitRate != 33.3 {
		t.Fatalf("row A wrong: %+v", a)
	}
	if a.MonthlyCount == nil || *a.MonthlyCount != 2 {
		t.Fatalf("row A monthly: %v", a.MonthlyCount)
	}
	if a.TopHitTitle == nil || *a.TopHitTitle != "甲爆款" {
		t.Fatalf("row A top: %v", a.TopHitTitle)
	}
	b := matrix.Rows[1]
	if b.MonthlyCount == nil || *b.MonthlyCount != 0 || b.HitCount != 0 {
		t.Fatalf("row B wrong: %+v", b)
	}
	if matrix.Best.Followers == nil || *matrix.Best.Followers != "bench-b" {
		t.Fatalf("best followers: %v", matrix.Best.Followers)
	}
	if matrix.Best.MedianLikes == nil || *matrix.Best.MedianLikes != "bench-a" {
		t.Fatalf("best median: %v", matrix.Best.MedianLikes)
	}

	// 数量不合法：1 个账号拒绝；不存在账号拒绝
	env = call(t, handler, "benchmark.matrix", map[string]any{"creatorIds": []any{"bench-a"}})
	if env.OK {
		t.Fatal("single creator must be rejected")
	}
	env = call(t, handler, "benchmark.matrix", map[string]any{"creatorIds": []any{"bench-a", "nope"}})
	if env.OK {
		t.Fatal("unknown creator must be rejected")
	}

	// compare：无 AI 时在提示词构建后判未支持，不落库
	env = call(t, handler, "benchmark.compare", map[string]any{"creatorIds": []any{"bench-a", "bench-b"}})
	if env.OK || env.Error == nil || env.Error.Code != "ERR_UNSUPPORTED" {
		t.Fatalf("compare without AI: %+v", env.Error)
	}
	env = call(t, handler, "benchmark.comparisons")
	if !env.OK {
		t.Fatalf("benchmark.comparisons: %+v", env.Error)
	}
	var comparisons []map[string]any
	_ = json.Unmarshal(env.Data, &comparisons)
	if len(comparisons) != 0 {
		t.Fatalf("no comparison should be stored, got %d", len(comparisons))
	}
}
