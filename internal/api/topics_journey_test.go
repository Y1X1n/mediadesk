package api

import (
	"encoding/json"
	"mediadesk-go/internal/store"
	"testing"
)

func TestTopicsScopeBeforeLimitAndReviewOnlyRequestedIDs(t *testing.T) {
	st, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	user := t.TempDir()
	h := (&Server{Store: st, UserDataDir: user, Secrets: store.NewSecrets(user)}).Handler()
	exec := func(q string, args ...any) {
		t.Helper()
		if _, err := st.DB.Exec(q, args...); err != nil {
			t.Fatal(err)
		}
	}
	exec(`INSERT INTO references_items (id,title,source,author,observed_at,created_at,updated_at,deep_breakdown_json,comment_analysis_json,deconstruct_json)
 VALUES ('old','旧题_%','manual','作者Alpha','2022','2022','2022','{"summary":"ok"}',NULL,NULL),
        ('other','旧题abc','manual','甲','2022','2022','2022','null','{}',NULL),
        ('both','双项','manual','乙','2022','2022','2022','{}','{}',NULL),
        ('old-simple','浅层','manual','丙','2022','2022','2022','{','null','{}')`)
	group := mustData(t, call(t, h, "topics.createCollection", map[string]any{"name": "历史分组"}))["id"]
	mustData(t, call(t, h, "topics.assign", "old", group))
	exec(`WITH RECURSIVE seq(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM seq WHERE i < 2002)
 INSERT INTO references_items (id,title,source,observed_at,created_at,updated_at)
 SELECT 'new-'||i,'最新入库','manual','2026','2026','2026' FROM seq`)
	check := func(filter any, want ...string) {
		t.Helper()
		env := call(t, h, "topics.list", filter)
		var rows []topicItem
		if !env.OK || json.Unmarshal(env.Data, &rows) != nil || len(rows) != len(want) {
			t.Fatalf("filter=%v got %d items instead of %v: %+v", filter, len(rows), want, env.Error)
		}
		for _, id := range want {
			found := false
			for _, r := range rows {
				if r.ID == id {
					found = true
					if id == "old" && (len(r.CollectionIDs) != 1 || r.CollectionIDs[0] != group) {
						t.Fatal("lost group")
					}
				}
			}
			if !found {
				t.Fatalf("missing %s for %v", id, filter)
			}
		}
	}
	check(map[string]any{"collectionId": group}, "old")
	check(map[string]any{"keyword": "  ALPHA "}, "old")
	check(map[string]any{"keyword": "_%"}, "old")
	check(map[string]any{"analysis": "comments"}, "other")
	check(map[string]any{"analysis": "both"}, "both")
	check(map[string]any{"analysis": "breakdown", "sort": "topicscore"}, "old")
	check(map[string]any{"analysis": "pending", "keyword": "浅层"}, "old-simple")
	check(map[string]any{"referenceIds": []string{"old", "other", "old"}}, "old", "other")
	check(map[string]any{"referenceIds": []string{}})
	check(map[string]any{"collectionId": group, "referenceIds": []string{"other"}})
	check("breakdown", "old-simple") // legacy filter retains its original semantics
	for _, bad := range []any{[]string{""}, []string{"a", "b", "c", "d", "e", "f", "g", "h", "i", "j", "k"}, "bad", nil} {
		if env := call(t, h, "topics.list", map[string]any{"referenceIds": bad}); env.OK {
			t.Fatalf("invalid scope %v returned unscoped data", bad)
		}
	}
}
