package api

import (
	"encoding/json"
	"mediadesk-go/internal/director"
	"testing"
)

func TestDirectorEmptyDraftUsesConfirmedBoardAndInvalidatesOldRequest(t *testing.T) {
	h, _ := newTestServer(t)
	id := createProjectViaAPI(t, h, "新口播")["id"].(string)
	next := func(route string) {
		t.Helper()
		if row := mustData(t, call(t, h, "director.next", id)); row["route"] != route {
			t.Fatal(row)
		}
	}
	next("goal")
	brief := func(kind string) map[string]any {
		return mustData(t, call(t, h, "director.prepare", id, map[string]any{"kind": kind}))
	}
	if brief("draft")["action"] != "director" {
		t.Fatal("draft should require a reviewed plan")
	}
	d := directorFixture()
	directorSaveFixture(t, h, id, &d, "approveStructure")
	next("materials")
	v := boardCall(t, h, id, directorBoardView{}, "", "")
	v = selectDirectorTestText(t, h, id, v, d.References[0])
	v = boardCall(t, h, id, v, "organize", "")
	next("structure")
	v = boardCall(t, h, id, v, "confirm", "")
	next("draft")
	if brief("draft")["action"] != "settings" {
		t.Fatal("missing authorization")
	}
	mustData(t, call(t, h, "settings.saveDefaults", map[string]any{"chat": map[string]string{"provider": "deepseek", "id": "deepseek-chat"}}))
	mustData(t, call(t, h, "settings.saveKey", map[string]string{"providerId": "deepseek", "key": "unused"}))
	b := brief("draft")
	if len(b["sections"].([]any)) != 4 || b["revision"] == "" || b["target"].(map[string]any)["host"] != "api.deepseek.com" {
		t.Fatal(b)
	}
	send := map[string]any{"kind": "draft", "destination": "incorrect", "revision": b["revision"]}
	if out := call(t, h, "director.compose", id, send); out.OK || out.Error.Code != "ERR_CONFLICT" {
		t.Fatal(out)
	}
	_ = boardCall(t, h, id, v, "set_goal", "换成新的项目问题")
	if brief("draft")["action"] != "director" {
		t.Fatal("stale board enabled drafting")
	}
	if got := mustData(t, call(t, h, "script.read", id)); got["content"] != "" {
		t.Fatal("approval or preparation wrote the script")
	}
}

func TestWriterSeparatesProjectFactsFromReferences(t *testing.T) {
	snapshot := productionSnapshot{board: directorBoardView{
		State: "confirmed", Goal: "新目标", Topics: []directorBoardJudgment{{Title: "未选角度"}, {Title: "已选角度", Chosen: true, NeedsOwn: "待补一项"}},
		Beats: []directorBoardBeat{{Title: "证明条件", Evidence: []directorBoardEvidence{{Quote: "录音记录", Role: director.Fact, URL: "privateURL"}},
			PatternEvidence: []directorBoardEvidence{{Quote: "仅用作参考", Role: director.Pattern}}}},
	}}
	in := snapshot.confirmedInput()
	if in.Direction.Question != "已选角度" || len(in.Beats) != 1 || len(in.Beats[0].Facts) != 1 || in.Beats[0].References[0] != "仅用作参考" {
		t.Fatal(in)
	}
	snapshot.board.State = "needs_refresh"
	if data := snapshot.confirmedInput(); data.Direction != nil || len(data.Beats) > 0 {
		t.Fatal("stale context exposed")
	}
}

func TestDirectorNextAndFollowUpsUseCurrentPublicationOnly(t *testing.T) {
	h, _ := newTestServer(t)
	project := createProjectViaAPI(t, h, "录音")["id"].(string)
	other := createProjectViaAPI(t, h, "另一条")["id"].(string)
	save := func(text string) { mustData(t, call(t, h, "script.save", project, map[string]string{"content": text})) }
	route := func() any { return mustData(t, call(t, h, "director.next", project))["route"] }
	save("第一版")
	if route() != "audit" {
		t.Fatal("expected audit")
	}
	mustData(t, call(t, h, "copy.setStep", project, "final", "第一版"))
	if route() != "prep" {
		t.Fatal("expected shooting preparation")
	}
	save("第二版")
	if route() != "audit" {
		t.Fatal("carried over old approval")
	}
	r := mustData(t, call(t, h, "publish.createRecord", map[string]any{"projectId": project, "platform": "douyin", "status": "published", "metrics": map[string]int{"views": 0}}))
	if route() != "review" {
		t.Fatal("missing review")
	}
	opts := map[string]any{"kind": "sequel", "recordId": r["id"], "recordVersion": r["reviewVersion"]}
	if call(t, h, "director.prepare", other, opts).OK || !call(t, h, "director.prepare", project, opts).OK {
		t.Fatal("wrong scope")
	}
	opts["recordVersion"] = "old"
	if call(t, h, "director.prepare", project, opts).OK {
		t.Fatal("stale publication")
	}
	perf := publishedPerformance(&PublishRecord{Status: "published", Platform: "tiktok", Metrics: json.RawMessage(`{"likes":0,"views":null,"extra":"unused","comments":-1}`)})
	if perf == nil || len(perf.Metrics) != 1 || perf.Metrics["likes"] != 0 {
		t.Fatal(perf)
	}
	for _, r := range []PublishRecord{
		{Status: "exported", Platform: "douyin", Metrics: json.RawMessage(`{"views":5}`)},
		{Status: "published", Platform: "other", Metrics: json.RawMessage(`{"views":5}`)},
		{Status: "published", Platform: "x", Metrics: json.RawMessage(`{}`)},
	} {
		if publishedPerformance(&r) != nil {
			t.Fatal("ineligible publication enabled")
		}
	}
}
