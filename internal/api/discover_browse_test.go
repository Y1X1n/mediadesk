package api

import "testing"

func TestDiscoverBrowseStatusesNeverLoseAnItem(t *testing.T) {
	handler, _ := newTestServer(t)
	row := mustData(t, call(t, handler, "radar.importText", map[string]any{"title": "演练题", "text": "合成素材内容"}))
	id := row["id"]
	if r := call(t, handler, "discover.setStatus", "missing", "hidden"); r.OK {
		t.Fatal("missing item reported success")
	}
	for _, unknown := range []string{"", "deleted", "typo"} {
		if r := call(t, handler, "discover.setStatus", id, unknown); r.OK {
			t.Fatalf("unknown state %q accepted", unknown)
		}
	}
	if got := mustData(t, call(t, handler, "radar.get", id)); got["status"] != "active" {
		t.Fatal("invalid status hid the original")
	}
	for _, state := range []string{"hidden", "active", "junk", "active"} {
		saved := mustData(t, call(t, handler, "discover.setStatus", id, state))
		if saved["id"] != id || saved["status"] != state {
			t.Fatal("incorrect status receipt")
		}
		for _, view := range []string{"active", "hidden", "junk"} {
			var rows []Reference
			result := call(t, handler, "discover.list", map[string]any{"status": view, "keyword": "演练题"})
			if !result.OK || jsonUnmarshal(result.Data, &rows) != nil || (state == view && (len(rows) != 1 || rows[0].ID != id)) || (state != view && len(rows) != 0) {
				t.Fatalf("state %s in %s: %d", state, view, len(rows))
			}
		}
	}
}
