package api

import (
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"testing"
)

func TestTimelineProjectBoundDelivery(t *testing.T) {
	h, work := newTestServer(t)
	a := createProjectViaAPI(t, h, "交付一")
	b := createProjectViaAPI(t, h, "交付二")
	id := a["id"].(string)
	other := b["id"].(string)
	asset := filepath.Join(t.TempDir(), "fixture.mp4")
	if err := os.WriteFile(asset, []byte("test"), 0600); err != nil {
		t.Fatal(err)
	}
	imported := mustData(t, call(t, h, "media.import", id, []string{asset}))
	aid := imported["assets"].([]any)[0].(map[string]any)["id"]
	if e := call(t, h, "media.saveSubtitles", map[string]any{"assetId": aid, "cues": []map[string]any{{"startMs": 0, "endMs": 2000, "text": "开场字幕"}}}); !e.OK {
		t.Fatal(e.Error)
	}
	if e := call(t, h, "timeline.exportSrt", map[string]any{"projectId": id, "expectedRevision": 9999}); e.OK {
		t.Fatal("stale export")
	}
	srt := mustData(t, call(t, h, "timeline.exportSrt", id))
	list := mustData(t, call(t, h, "timeline.deliveries", id))
	items := list["items"].([]any)
	if len(items) != 1 {
		t.Fatal(list)
	}
	row := items[0].(map[string]any)
	if row["fileName"] != srt["fileName"] || row["available"] != true || row["current"] != true || row["absPath"] != nil || row["hash"] != nil {
		t.Fatal(row)
	}
	listB := mustData(t, call(t, h, "timeline.deliveries", other))
	if len(listB["items"].([]any)) != 0 {
		t.Fatal("foreign files listed")
	}
	itemID := row["id"].(string)
	if e := call(t, h, "timeline.openDelivery", map[string]any{"projectId": other, "id": itemID}); e.OK {
		t.Fatal("foreign file open")
	}
	name := row["fileName"].(string)
	fetch := func(pid, filename, receipt string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodGet, "/project-media/"+pid+"/exports/"+url.PathEscape(filename)+"?delivery="+url.QueryEscape(receipt), nil)
		rr := httptest.NewRecorder()
		h.ServeHTTP(rr, req)
		return rr
	}
	own := fetch(id, name, itemID)
	if own.Code != 200 || own.Body.String() != srt["content"] {
		t.Fatalf("download %d %s", own.Code, own.Body.String())
	}
	for _, bad := range []*httptest.ResponseRecorder{fetch(other, name, itemID), fetch(id, "different.srt", itemID), fetch(id, name, "unknown")} {
		if bad.Code != 404 {
			t.Fatalf("wrong receipt served %d", bad.Code)
		}
	}
	full := filepath.Join(work, "projects", a["folderRelPath"].(string), "exports", name)
	if err := os.WriteFile(full, []byte("externally edited"), 0600); err != nil {
		t.Fatal(err)
	}
	if fetch(id, name, itemID).Code != 404 {
		t.Fatal("modified file served")
	}
}
