package api

import (
	"fmt"
	"testing"
	"time"

	"mediadesk-go/internal/store"
)

func TestTodayPlatformBoundaryAppliesToCandidatesAndEveryWritePath(t *testing.T) {
	s := dashboardFixture(t)
	h := s.Handler()
	now := store.NowISO()
	old := time.Now().AddDate(0, 0, -9).Format(time.RFC3339)
	exec := func(q string, args ...any) {
		t.Helper()
		if _, err := s.Store.DB.Exec(q, args...); err != nil {
			t.Fatal(err)
		}
	}
	for i := range 6 {
		exec(`INSERT INTO news_items(id,title,url,source_name,published_at,fetched_at,first_seen_at,appear_count)
			VALUES(?,?,?,'历史来源',?,?,?,100)`,
			fmt.Sprintf("news-old-%d", i), "旧热点", fmt.Sprintf("https://news.example.invalid/old/%d", i), now, now, now)
		exec(`INSERT INTO references_items(id,source,title,url,platform,views,fans,observed_at,created_at,updated_at)
			VALUES(?,'manual','历史爆款',?,'bilibili',90000,100,?,?,?)`,
			fmt.Sprintf("ref-old-%d", i), fmt.Sprintf("https://www.bilibili.com/video/BV%d", i), now, now, now)
	}
	exec(`INSERT INTO references_items(id,source,title,url,platform,views,fans,observed_at,created_at,updated_at)
		VALUES('ref-supported','manual','可用样本','https://x.com/fixture/status/123','web',30000,100,?,?,?),
		      ('ref-archive','laowangba','历史样本','https://www.douyin.com/video/1234','douyin',90000,100,?,?,?)`,
		now, now, now, now, now, now)
	for _, creator := range []struct{ id, platform string }{
		{"old-creator", "bilibili"},
		{"current-creator", "douyin"},
		{"mixed-creator", "douyin"},
	} {
		exec(`INSERT INTO tracked_creators(id,platform,name,created_at,updated_at) VALUES(?,?,?,?,?)`, creator.id, creator.platform, creator.id, now, now)
		for i := range 6 {
			url := fmt.Sprintf("https://www.douyin.com/video/987%d", i)
			if creator.id != "current-creator" {
				url = fmt.Sprintf("https://www.bilibili.com/video/BV%d", i)
			}
			views := 100
			if i == 5 {
				views = 10000
			}
			exec(`INSERT INTO creator_works(id,creator_id,title,url,views,published_at,created_at,updated_at)
				VALUES(?,?,'工作样本',?,?,?,?,?)`, fmt.Sprintf("%s-work-%d", creator.id, i), creator.id, url, views, old, now, now)
		}
	}
	picks := mustData(t, call(t, h, "topics.todayPicks"))
	for _, group := range []struct {
		key, first string
		cases      int
	}{{"hotspots", "", 2}, {"lowFanRefs", "ref-supported", 1}, {"outlierWorks", "current-creator-work-5", 1}} {
		rows := picks[group.key].([]any)
		if len(rows) != group.cases || group.first != "" && rows[0].(map[string]any)["id"] != group.first {
			t.Fatalf("%s consists of wrong entries: %+v", group.key, rows)
		}
	}

	for _, candidate := range []struct{ kind, id string }{
		{"reference", "ref-old-0"}, {"reference", "ref-archive"},
		{"work", "old-creator-work-5"}, {"work", "mixed-creator-work-5"}, {"hotspot", "news-old-0"},
	} {
		for _, pool := range []bool{false, true} {
			if call(t, h, "topics.useTodayPick", map[string]any{"kind": candidate.kind, "id": candidate.id, "toPool": pool}).OK {
				t.Fatalf("accepted historical source: %+v, pool=%t", candidate, pool)
			}
		}
	}
	if call(t, h, "news.sendToTopic", "news-old-0").OK {
		t.Fatal("news alias bypassed editorial platform scope")
	}

	accepted := mustData(t, call(t, h, "topics.useTodayPick", map[string]any{"kind": "reference", "id": "ref-supported", "toPool": true}))
	if accepted["referenceId"] != "ref-supported" || accepted["inPool"] != true {
		t.Fatalf("supported reference not admitted: %+v", accepted)
	}
	var collection string
	if err := s.Store.DB.QueryRow("SELECT id FROM topic_collections WHERE name='今日选题池'").Scan(&collection); err != nil {
		t.Fatal(err)
	}
	if call(t, h, "topics.assign", "ref-old-0", collection).OK {
		t.Fatal("generic collection action bypassed today pool bounds")
	}
	history := mustData(t, call(t, h, "creators.detail", "old-creator"))
	if history["workAccess"] != "history" || len(history["works"].([]any)) != 6 {
		t.Fatalf("old works no longer readable: %+v", history)
	}
	mustData(t, call(t, h, "radar.get", "ref-old-0"))
}
