package api

import (
	"encoding/json"
	"fmt"
	"strings"
	"testing"
	"unicode/utf8"
)

func TestBreakdownTransferKeepsDisplayedScript(t *testing.T) {
	handler, _ := newTestServer(t)
	original := "这是素材中的原始内容，不能覆盖预览中的改写稿。"
	ref := mustData(t, call(t, handler, "radar.importText", map[string]any{"title": "合成拆解", "text": original}))
	id := ref["id"]
	for _, invalid := range []any{"", "  \n", nil, []string{"非法形状"}} {
		if env := call(t, handler, "breakdown.sendToCopy", id, invalid); env.OK {
			t.Errorf("empty/malformed preview accepted: %#v", invalid)
		}
	}
	env := call(t, handler, "projects.list")
	var projects []Project
	if !env.OK || json.Unmarshal(env.Data, &projects) != nil || len(projects) != 0 {
		t.Fatalf("invalid previews should not create projects: %s", env.Data)
	}
	preview := "改写首段：示例面包房 🍞。\n\n改写尾段：欢迎进店。"
	for _, c := range []struct {
		args []any
		want string
	}{
		{[]any{id, preview}, preview},
		{[]any{id}, original},
		{[]any{map[string]any{"referenceId": id}}, original},
	} {
		created := mustData(t, call(t, handler, "breakdown.sendToCopy", c.args...))
		script := mustData(t, call(t, handler, "script.read", created["projectId"]))
		if script["content"] != c.want {
			t.Fatalf("stored script %q; want %q", script["content"], c.want)
		}
	}
	if got := mustData(t, call(t, handler, "radar.get", id))["contentText"]; got != original {
		t.Fatalf("source was modified: %q", got)
	}
}

func TestBreakdownSegmentsAndTimeCoverLongReport(t *testing.T) {
	structure := make([]any, 12)
	for i := range structure {
		structure[i] = map[string]any{"label": fmt.Sprintf("第%d段", i+1)}
	}
	for _, text := range []string{strings.Repeat("合成素材，每个场景按顺序排列。", 13), strings.Repeat("未断句示例🙂", 23)} {
		report := adaptDeepReport(Reference{ContentText: text}, map[string]any{"structure": structure})
		stages := arrayOf(report["stages"])
		steps := arrayOf(recordOf(report["fillBlankTemplate"])["steps"])
		script := arrayOf(recordOf(report["readyToShoot"])["segments"])
		if len(stages) != 12 || len(steps) != 12 || len(script) != 12 {
			t.Fatal("lost sections")
		}
		var joined strings.Builder
		end, total := "0:00", 0
		for i, item := range stages {
			stage := recordOf(item)
			value := textOf(stage["transcriptSegment"])
			if value == "" || !utf8.ValidString(value) || recordOf(script[i])["spokenText"] != value {
				t.Fatalf("stage %d missing/mismatched words: %q", i, value)
			}
			joined.WriteString(value)
			total += stage["pct"].(int)
			label := textOf(stage["rangeLabel"])
			if label != recordOf(steps[i])["secRange"] || label != recordOf(script[i])["timeRange"] || !strings.HasPrefix(label, end+"-") {
				t.Fatalf("inconsistent time range at %d: %q", i, label)
			}
			end = strings.SplitN(label, "-", 2)[1]
		}
		if joined.String() != text || total != 100 || end != mmss(recordOf(report["quantitative"])["durationSec"].(int)) {
			t.Fatalf("report did not cover full text, percentage or duration: %d%% %s", total, end)
		}
	}
}

func TestBreakdownRewriteIsAllOrNothing(t *testing.T) {
	report := adaptDeepReport(Reference{ContentText: "原稿第一句。原稿第二句。"}, map[string]any{"structure": []any{map[string]any{}, map[string]any{}}})
	one, two := map[string]any{"spokenText": "改写一"}, map[string]any{"spokenText": "改写二"}
	before, _ := json.Marshal(report)
	for _, bad := range [][]any{nil, {one}, {one, two, one}, {one, nil}, {one, map[string]any{"spokenText": "  "}}} {
		if applyReportRewrite(report, "合成演示", bad) {
			t.Errorf("incomplete rewrite accepted: %v", bad)
		}
		after, _ := json.Marshal(report)
		if string(after) != string(before) {
			t.Fatal("invalid rewrite changed the preview")
		}
	}
	if !applyReportRewrite(report, "合成演示", []any{one, two}) {
		t.Fatal("complete rewrite rejected")
	}
	draft := recordOf(report["readyToShoot"])
	if draft["customProductPrompt"] != "合成演示" || draft["totalChars"] != 6 || recordOf(arrayOf(draft["segments"])[1])["spokenText"] != "改写二" {
		t.Fatalf("unexpected rewrite: %v", draft)
	}
	if recordOf(arrayOf(report["stages"])[1])["transcriptSegment"] != "原稿第二句。" {
		t.Fatal("rewrite modified original script")
	}
}
