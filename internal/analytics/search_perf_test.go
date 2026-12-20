package analytics

import (
	"fmt"
	"sort"
	"testing"
	"time"

	"mediadesk-go/internal/store"
)

// TestSearchWorks10kP95 is the T05 performance gate: with 10k persisted works,
// keyword search pushed into SQL must answer within a 1s P95 budget. It seeds an
// isolated sandbox, measures real query latency, and logs an environment report.
func TestSearchWorks10kP95(t *testing.T) {
	svc, _ := newTestService(t)
	channelID := insertChannel(t, svc, "douyin", "万条压测号")
	now := store.NowISO()

	tx, err := svc.Store.DB.Begin()
	if err != nil {
		t.Fatal(err)
	}
	stmt, err := tx.Prepare(`INSERT INTO channel_works
		(id, channel_account_id, platform_item_id, title, url, published_at, views, likes, collects, shares, comments, extra_json, collected_at, active, created_at, updated_at, source_id, field_provenance, missing_fields)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '{}', ?, 1, ?, ?, 'extension', '{}', '[]')`)
	if err != nil {
		t.Fatal(err)
	}
	const total = 10000
	topics := []string{"美食教程", "旅行攻略", "数码评测", "穿搭分享", "健身打卡"}
	for i := 0; i < total; i++ {
		title := fmt.Sprintf("%s 第%d期", topics[i%len(topics)], i)
		pub := fmt.Sprintf("2026-%02d-%02dT00:00:00.000Z", (i%12)+1, (i%28)+1)
		if _, err := stmt.Exec(fmt.Sprintf("w%d", i), channelID, fmt.Sprintf("item-%d", i),
			title, "https://synthetic.invalid/"+fmt.Sprint(i), pub,
			int64(1000+i), int64(50+i%500), int64(i%100), int64(i%50), int64(i%30),
			now, now, now); err != nil {
			t.Fatal(err)
		}
	}
	if err := stmt.Close(); err != nil {
		t.Fatal(err)
	}
	if err := tx.Commit(); err != nil {
		t.Fatal(err)
	}

	keywords := []string{"美食", "旅行", "数码", "穿搭", "健身", "教程", "第999期", ""}
	const rounds = 8
	var latencies []time.Duration
	for r := 0; r < rounds; r++ {
		for _, kw := range keywords {
			start := time.Now()
			works, err := svc.SearchChannelWorks(channelID, kw, 200, 0)
			if err != nil {
				t.Fatal(err)
			}
			latencies = append(latencies, time.Since(start))
			if kw == "" && len(works) != 200 {
				t.Fatalf("empty keyword should page 200, got %d", len(works))
			}
		}
	}
	sort.Slice(latencies, func(i, j int) bool { return latencies[i] < latencies[j] })
	p95 := latencies[int(float64(len(latencies))*0.95)-1]
	p50 := latencies[len(latencies)/2]
	max := latencies[len(latencies)-1]
	t.Logf("T05 报告：样本=%d 查询数=%d P50=%s P95=%s 最大=%s（隔离沙箱，SQL 下推+复合索引）",
		total, len(latencies), p50, p95, max)
	if p95 > time.Second {
		t.Fatalf("10k 搜索 P95=%s 超过 1s 预算", p95)
	}
}
