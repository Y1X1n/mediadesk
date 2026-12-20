package api

import (
	"testing"

	"mediadesk-go/internal/store"
)

func TestCreatorMetaAndListFilters(t *testing.T) {
	st, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	srv := &Server{Store: st, Version: "test"}
	handler := srv.Handler()
	create := func(name string) string {
		data := mustData(t, call(t, handler, "creators.addManual", map[string]any{
			"name": name, "platform": "douyin", "profileUrl": "https://synthetic.invalid/" + name, "createOnly": true}))
		return data["id"].(string)
	}
	a, b := create("美食达人"), create("旅行达人")

	// Persist category + starred on creator a.
	updated := mustData(t, call(t, handler, "creators.setMeta", map[string]any{"id": a, "category": "美食", "starred": true}))
	if updated["category"] != "美食" || updated["starred"] != true {
		t.Fatalf("setMeta not persisted: %+v", updated)
	}
	mustData(t, call(t, handler, "creators.setMeta", map[string]any{"id": b, "category": "旅行"}))

	// 补填主页链接：抖音校验格式，保存后可用于「同步作品」。
	noLink := mustData(t, call(t, handler, "creators.addManual", map[string]any{"name": "无链接达人", "platform": "douyin", "createOnly": true}))
	noLinkID := noLink["id"].(string)
	if bad := call(t, handler, "creators.setMeta", map[string]any{"id": noLinkID, "profileUrl": "https://example.com/not-douyin"}); bad.OK {
		t.Fatalf("invalid douyin profile url must be rejected")
	}
	filled := mustData(t, call(t, handler, "creators.setMeta", map[string]any{"id": noLinkID, "profileUrl": "https://www.douyin.com/user/ABC_123"}))
	if filled["profileUrl"] != "https://www.douyin.com/user/ABC_123" {
		t.Fatalf("profileUrl not persisted: %+v", filled)
	}

	// starredOnly filter returns only a.
	res := call(t, handler, "creators.list", map[string]any{"starredOnly": true})
	var creators []Creator
	if err := jsonUnmarshal(res.Data, &creators); err != nil {
		t.Fatal(err)
	}
	if len(creators) != 1 || creators[0].ID != a || !creators[0].Starred {
		t.Fatalf("starredOnly filter wrong: %+v", creators)
	}

	// category filter.
	res = call(t, handler, "creators.list", map[string]any{"category": "旅行"})
	creators = nil
	if err := jsonUnmarshal(res.Data, &creators); err != nil {
		t.Fatal(err)
	}
	if len(creators) != 1 || creators[0].ID != b {
		t.Fatalf("category filter wrong: %+v", creators)
	}

	// keyword filter (SQL pushdown).
	res = call(t, handler, "creators.list", map[string]any{"keyword": "美食"})
	creators = nil
	if err := jsonUnmarshal(res.Data, &creators); err != nil {
		t.Fatal(err)
	}
	if len(creators) != 1 || creators[0].ID != a {
		t.Fatalf("keyword filter wrong: %+v", creators)
	}

	// setMeta on missing creator errors.
	if call(t, handler, "creators.setMeta", map[string]any{"id": "nope", "starred": true}).OK {
		t.Fatal("setMeta on missing creator should fail")
	}
	// setMeta with no fields errors.
	if call(t, handler, "creators.setMeta", map[string]any{"id": a}).OK {
		t.Fatal("setMeta with no fields should fail")
	}
}
