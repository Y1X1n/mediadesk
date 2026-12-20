package api

import (
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestWatcherRPCRadarDropAndCutReview(t *testing.T) {
	h, workspaceRoot := newTestServer(t)
	// watcher.scanNow bootstraps layout & watcher instance.
	st0 := mustData(t, call(t, h, "watcher.status"))
	if st0["status"] == nil {
		t.Fatalf("watcher.status missing payload: %+v", st0)
	}
	for _, rel := range []string{"01_素材库_assets/ref_videos", "04_待处理投递_dropzone/radar-drop", "04_待处理投递_dropzone/cuts-review", "99_回收站_trash"} {
		if info, err := os.Stat(filepath.Join(workspaceRoot, rel)); err != nil || !info.IsDir() {
			t.Fatalf("watcher layout dir missing: %s err=%v", rel, err)
		}
	}
	created := mustData(t, call(t, h, "playbook.createProduct", map[string]any{"name": "装饰球"}))
	prodID := created["product"].(map[string]any)["id"].(string)
	// Long greeting draft script S01 to match cut file.
	script := map[string]any{
		"title": "玄关松手实测", "language": "zh", "targetPace": 240,
		"shots": []map[string]any{
			{"stage": "hook", "durationSec": 3, "visual": "双手松手让装饰球稳稳立在玄关地面", "spoken": "哈喽大家好，" + longGreetingText(), "proofNote": "松手特写", "factKeys": []string{"size"}},
			{"stage": "proof", "durationSec": 4, "visual": "卷尺贴近球体实测四十厘米", "spoken": "实测四十厘米", "proofNote": "卷尺实测", "factKeys": []string{"size"}},
		},
	}
	mustData(t, call(t, h, "playbook.saveScript", prodID, map[string]any{"script": script}))

	radarDir := filepath.Join(workspaceRoot, "04_待处理投递_dropzone", "radar-drop")
	cutDir := filepath.Join(workspaceRoot, "04_待处理投递_dropzone", "cuts-review")
	if err := os.WriteFile(filepath.Join(radarDir, "radar-clip.mp4"), []byte("synthetic-radar-video-bytes"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(radarDir, "radar-ref.url"), []byte("https://www.tiktok.com/@demo/video/778899\n跨类目参考片标题\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(cutDir, "S01_初剪版本.mp4"), []byte("synthetic-cut-video-bytes"), 0o644); err != nil {
		t.Fatal(err)
	}
	// First scan records sizes; no model configured so no auto AI review.
	first := mustData(t, call(t, h, "watcher.scanNow"))
	_ = first
	time.Sleep(1150 * time.Millisecond)
	second := mustData(t, call(t, h, "watcher.scanNow"))
	results, _ := second["results"].([]any)
	if len(results) != 3 {
		t.Fatalf("expected 3 processed drop files, got %+v", second)
	}
	for _, r := range results {
		if r.(map[string]any)["error"] != nil && r.(map[string]any)["error"] != "" {
			t.Fatalf("drop processing returned error: %+v", r)
		}
	}
	// Source files moved out of dropzone.
	for _, p := range []string{filepath.Join(radarDir, "radar-clip.mp4"), filepath.Join(radarDir, "radar-ref.url"), filepath.Join(cutDir, "S01_初剪版本.mp4")} {
		if _, err := os.Stat(p); !os.IsNotExist(err) {
			t.Fatalf("dropzone source should leave after processing: %s", p)
		}
	}
	// Assets archived in canonical folders.
	assets := mustData(t, call(t, h, "asset.list", map[string]any{"productId": prodID}))
	assetKinds := map[string]int{}
	var videoAssetID string
	for _, rawA := range assets["items"].([]any) {
		a := rawA.(map[string]any)
		assetKinds[a["kind"].(string)]++
		if a["kind"] == "ref_video" && strings.HasSuffix(a["relPath"].(string), ".mp4") {
			videoAssetID = a["id"].(string)
		}
		if a["kind"] == "ref_video" && !strings.HasPrefix(a["relPath"].(string), "01_素材库_assets/ref_videos/") {
			t.Fatalf("ref asset wrong folder: %+v", a)
		}
		if a["kind"] == "review_cut" && !strings.HasPrefix(a["relPath"].(string), "01_素材库_assets/cuts_review/") {
			t.Fatalf("cut asset wrong folder: %+v", a)
		}
	}
	if assetKinds["ref_video"] != 2 || assetKinds["review_cut"] != 1 {
		t.Fatalf("unexpected archived asset kinds: %+v", assetKinds)
	}
	// Cross-category references created (video + url).
	refs := mustData(t, call(t, h, "playbook.listReferences", map[string]any{"productId": prodID}))
	cross := 0
	urlRefTitle := ""
	for _, rawR := range refs["items"].([]any) {
		r := rawR.(map[string]any)
		if r["tier"] == "cross_category" {
			cross++
			if strings.Contains(r["url"].(string), "tiktok.com") {
				urlRefTitle = r["title"].(string)
			}
		}
	}
	if cross != 2 || urlRefTitle != "跨类目参考片标题" {
		t.Fatalf("cross_category refs wrong count=%d urlTitle=%q", cross, urlRefTitle)
	}
	// Pending review auto-created for S01.
	reviews := mustData(t, call(t, h, "playbook.listReviews", map[string]any{"productId": prodID}))
	if len(reviews["items"].([]any)) != 1 {
		t.Fatalf("expected 1 pending review from cut drop: %+v", reviews)
	}
	rv := reviews["items"].([]any)[0].(map[string]any)
	if rv["verdict"] != "pending" || rv["scriptCode"] != "S01" {
		t.Fatalf("review wrong: %+v", rv)
	}
	// Duplicate upload of same video bytes dedups asset & reference when dropped as other extension name? use .url duplicate.
	if err := os.WriteFile(filepath.Join(radarDir, "dup.url"), []byte("https://www.tiktok.com/@demo/video/778899\n重复投递\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	mustData(t, call(t, h, "watcher.scanNow"))
	time.Sleep(1150 * time.Millisecond)
	mustData(t, call(t, h, "watcher.scanNow"))
	refsAfter := mustData(t, call(t, h, "playbook.listReferences", map[string]any{"productId": prodID}))
	crossAfter := 0
	for _, rawR := range refsAfter["items"].([]any) {
		if rawR.(map[string]any)["tier"] == "cross_category" {
			crossAfter++
		}
	}
	if crossAfter != 2 {
		t.Fatalf("duplicate URL drop must not create new ref: %d", crossAfter)
	}
	_ = videoAssetID
	_ = json.Marshal
	_ = http.MethodPost
}
