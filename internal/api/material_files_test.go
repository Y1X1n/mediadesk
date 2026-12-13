package api

import (
	"encoding/csv"
	"encoding/json"
	"strings"
	"testing"
)

func TestMaterialFilePhysicalRowsAndRetry(t *testing.T) {
	h, _ := newTestServer(t)
	stats := mustData(t, call(t, h, "radar.importCsv", "\uFEFF标题,平台,链接,正文,收藏,点赞\r\n甲,抖音,https://example.invalid/a,\"甲,乙\n正文\",0,1.2万\r\n,抖音,https://example.invalid/b,缺标题,,\r\n重复,douyin,https://example.invalid/a,不覆盖,,\r\n乙,抖音,https://example.invalid/c,原文,,\r\n"))
	if stats["inserted"] != float64(2) || stats["skipped"] != float64(1) || len(stats["failed"].([]any)) != 1 || stats["failed"].([]any)[0].(map[string]any)["row"] != float64(4) || stats["duplicates"].([]any)[0].(map[string]any)["row"] != float64(5) {
		t.Fatalf("wrong receipt: %v", stats)
	}
	retry := stats["retryText"].(string)
	rows, err := csv.NewReader(strings.NewReader(retry)).ReadAll()
	if err != nil || len(rows) != 2 || rows[1][2] != "https://example.invalid/b" {
		t.Fatalf("retry contains another item: %q", retry)
	}
	repaired := strings.Replace(retry, "\n,抖音", "\n补充,抖音", 1)
	if r := mustData(t, call(t, h, "radar.importCsv", repaired)); r["inserted"] != float64(1) || r["updated"] != float64(0) || r["retryText"] != "" {
		t.Fatalf("retry %v", r)
	}
	data := mustData(t, call(t, h, "discover.exportCsv", map[string]any{"column": "douyin", "sort": "likes"}))
	if data["count"] != float64(3) {
		t.Fatalf("unexpected total: %v", data)
	}
	rows, err = csv.NewReader(strings.NewReader(data["csv"].(string))).ReadAll()
	if err != nil || rows[1][1] != "甲" || rows[1][7] != "12000" || rows[1][10] != "0" || rows[1][14] != "甲,乙\n正文" || rows[2][7] != "" {
		t.Fatalf("field fidelity: %v", rows)
	}
}

func TestMaterialFileJSONAndIdentity(t *testing.T) {
	h, _ := newTestServer(t)
	mustData(t, call(t, h, "radar.importCsv", "title,url\n甲,https://example.invalid/first"))
	stats := mustData(t, call(t, h, "radar.importJson", "\uFEFF"+`[{"标题":"乙","链接":"https://example.invalid/new","平台":"抖音","编号":4527210987654321234,"正文":"保留","播放":10},null,{"title":"重复","url":"https://example.invalid/first"},{"title":"坏链接","url":"not-url"},{"title":"坏数据","likes":-2}]`))
	if stats["inserted"] != float64(1) || stats["skipped"] != float64(1) || len(stats["failed"].([]any)) != 3 {
		t.Fatalf("unexpected %v", stats)
	}
	var failed []any
	if err := json.Unmarshal([]byte(stats["retryText"].(string)), &failed); err != nil || len(failed) != 3 || failed[0] != nil || failed[1].(map[string]any)["title"] != "坏链接" {
		t.Fatalf("unexpected retry: %v", failed)
	}
	changes := mustData(t, call(t, h, "radar.importJson", `[{"id":"4527210987654321234","title":"新标题","likes":30},{"id":"4527210987654321234","title":"重复项"}]`))
	if changes["updated"] != float64(1) || changes["skipped"] != float64(1) {
		t.Fatalf("explicit same ID: %v", changes)
	}
	conflict := mustData(t, call(t, h, "radar.importJson", `[{"id":"4527210987654321234","title":"冲突","url":"https://example.invalid/bad"}]`))
	if conflict["updated"] != float64(0) || len(conflict["failed"].([]any)) != 1 {
		t.Fatalf("conflict must not update: %v", conflict)
	}
	out := mustData(t, call(t, h, "discover.exportCsv", map[string]any{"column": "douyin"}))
	rows, err := csv.NewReader(strings.NewReader(out["csv"].(string))).ReadAll()
	if err != nil || len(rows) != 2 || rows[1][1] != "新标题" || rows[1][2] != "https://example.invalid/new" || rows[1][6] != "10" || rows[1][7] != "30" || rows[1][14] != "保留" || rows[1][16] != "4527210987654321234" {
		t.Fatalf("partial update erased original %v", rows)
	}
}

func TestMaterialFileSyntaxFailureDoesNotWritePrefix(t *testing.T) {
	h, _ := newTestServer(t)
	for _, tt := range []struct{ method, text string }{
		{"radar.importCsv", "标题,作者\n第一行,普通\n\"坏引号,末行"},
		{"radar.importCsv", "作者,正文\n陈,无标题"},
		{"radar.importCsv", "title\n"},
		{"radar.importJson", `[{"title":"第一行"},broken]`},
		{"radar.importJson", `{"title":"非数组"}`},
		{"radar.importJson", `null`},
	} {
		if call(t, h, tt.method, tt.text).OK {
			t.Fatalf("accepted malformed input %s", tt.text)
		}
	}
	if r := mustData(t, call(t, h, "discover.exportCsv", map[string]any{})); r["count"] != float64(0) {
		t.Fatal("malformed file retained partial records")
	}
}

func TestMaterialFileSelectedExportIsBoundToFilter(t *testing.T) {
	h, _ := newTestServer(t)
	mustData(t, call(t, h, "radar.importCsv", "title,author,contentText,platform,likes\n甲,作者,=1+2,抖音,4\n乙,@文本,正文,抖音,80\n丙,作者,无关,小红书,999"))
	out := mustData(t, call(t, h, "discover.exportCsv", map[string]any{"column": "douyin", "sort": "likes", "limit": 1}))
	rows, err := csv.NewReader(strings.NewReader(out["csv"].(string))).ReadAll()
	if err != nil || len(rows) != 3 || rows[1][1] != "乙" || rows[1][3] != "'@文本" || rows[2][14] != "'=1+2" || out["protected"] != float64(2) {
		t.Fatalf("scope/order/escaping: %+v", out)
	}
	id := rows[2][0]
	original := mustData(t, call(t, h, "radar.get", id))
	if original["contentText"] != "=1+2" {
		t.Fatalf("export modified the text: %v", original)
	}
	query := map[string]any{"column": "douyin", "referenceIds": []string{id}}
	if r := mustData(t, call(t, h, "discover.exportCsv", query)); r["count"] != float64(1) {
		t.Fatalf("wrong selection: %v", r)
	}
	for _, ids := range []any{nil, "bad", []string{}, []string{id, "missing"}, []string{id, id}, []string{""}, []int{2}} {
		if call(t, h, "discover.exportCsv", map[string]any{"referenceIds": ids}).OK {
			t.Fatalf("unsafe selection: %v", ids)
		}
	}
	mustData(t, call(t, h, "discover.setStatus", id, "hidden"))
	if call(t, h, "discover.exportCsv", query).OK {
		t.Fatal("exported an item removed from the active view")
	}
	query["status"] = "hidden"
	if r := mustData(t, call(t, h, "discover.exportCsv", query)); r["count"] != float64(1) {
		t.Fatal("hidden export failed")
	}
}
