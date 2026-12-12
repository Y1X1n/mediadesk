package api

import (
	"strings"
	"testing"
)

func TestDouyinDirectOnlyAPI(t *testing.T) {
	handler, _ := newTestServer(t)
	for _, raw := range []string{"https://example.invalid/a，https://v.douyin.com/abcde/", "https://example.invalid/a　https://v.douyin.com/abcde/", "https://example.invalid/?u=https://v.douyin.com/abcde/", "https://example.invalid/other", "http://v.douyin.com/abcde/"} {
		env := call(t, handler, "resolver.resolve", raw, true, "douyin_public")
		if env.OK || env.Error == nil || !strings.Contains(env.Error.Message, "抖音") {
			t.Fatalf("bad direct route: %+v", env.Error)
		}
	}
	env := call(t, handler, "breakdown.runFromInput", "https://www.douyin.com/video/7123456789123456789")
	if env.OK || env.Error == nil || !strings.Contains(env.Error.Message, "先直连") {
		t.Fatalf("model guard missing: %+v", env.Error)
	}
}

func TestDouyinImportAndWeakData(t *testing.T) {
	handler, _ := newTestServer(t)
	const id = "7123456789123456789"
	args := map[string]any{"title": "合成标题", "sourceLayer": "douyin_public", "sourceItemId": id, "url": "https://www.douyin.com/video/7123456789123456780", "likes": 0, "summary": "这不是逐字稿", "description": "这也不是逐字稿"}
	if env := call(t, handler, "discover.importResolved", args); env.OK || env.Error == nil || env.Error.Code != "ERR_INVALID_ARGUMENT" {
		t.Fatalf("accepted wrong id %+v", env.Error)
	}
	args["url"] = "https://www.douyin.com/video/" + id
	ref := mustData(t, call(t, handler, "discover.importResolved", args))
	if ref["title"] != "合成标题" || ref["source"] != "url_fetch" || ref["platform"] != "douyin" || ref["contentText"] != "" || ref["likes"] != float64(0) {
		t.Fatal(ref)
	}
	args["title"] = "不应覆盖"
	args["contentText"] = strings.Repeat("合成文字", 30)
	if env := call(t, handler, "discover.importResolved", args); env.OK || env.Error == nil || env.Error.Code != "ERR_ALREADY_EXISTS" {
		t.Fatalf("duplicate accepted: %+v", env.Error)
	}
	result := mustData(t, call(t, handler, "breakdown.runBatch", map[string]any{"referenceIds": []any{ref["id"]}}))
	if result["failed"] != float64(1) || !strings.Contains(result["results"].([]any)[0].(map[string]any)["error"].(string), "逐字稿不足 30 字") {
		t.Fatal(result)
	}
}
