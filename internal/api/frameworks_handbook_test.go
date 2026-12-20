package api

import (
	"testing"

	"mediadesk-go/internal/store"
)

func TestFrameworksHandbookSections(t *testing.T) {
	st, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	srv := &Server{Store: st, Version: "test"}
	res := call(t, srv.Handler(), "frameworks.handbook", nil)
	if !res.OK {
		t.Fatalf("frameworks.handbook failed: %+v", res.Error)
	}
	data := mustData(t, res)
	sections, _ := data["sections"].([]any)
	if len(sections) < 5 {
		t.Fatalf("expected handbook sections, got %d", len(sections))
	}
	ids := map[string]bool{}
	for _, raw := range sections {
		s := raw.(map[string]any)
		ids[s["id"].(string)] = true
		items, _ := s["items"].([]any)
		if len(items) < 3 {
			t.Fatalf("section %v should have items", s["id"])
		}
	}
	for _, want := range []string{"hook-three-piece", "hook-moves", "headline-formulas", "funnel-diagnosis", "gates"} {
		if !ids[want] {
			t.Fatalf("handbook missing section %q", want)
		}
	}
}

func TestFrameworkBuiltinsIncludeHookOpening(t *testing.T) {
	st, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	srv := &Server{Store: st, Version: "test"}
	handler := srv.Handler()
	res := call(t, handler, "frameworks.list", map[string]any{})
	if !res.OK {
		t.Fatalf("frameworks.list failed: %+v", res.Error)
	}
	var list []map[string]any
	if err := jsonUnmarshal(res.Data, &list); err != nil {
		t.Fatal(err)
	}
	found := false
	for _, fw := range list {
		if fw["id"] == "builtin-hook-onramp-v1" {
			found = true
			if fw["category"] != "hook_opening" {
				t.Fatalf("category wrong: %v", fw["category"])
			}
			slots, _ := fw["slots"].([]any)
			if len(slots) != 4 {
				t.Fatalf("expected 4 slots: %+v", fw["slots"])
			}
		}
	}
	if !found {
		t.Fatalf("builtin-hook-onramp-v1 not seeded")
	}
}
