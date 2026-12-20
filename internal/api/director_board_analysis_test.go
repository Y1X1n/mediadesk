package api

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"

	"mediadesk-go/internal/director"
)

func TestDirectorNewMaterialHandoffUsesOneVersionedWorkspace(t *testing.T) {
	h, _ := newTestServer(t)
	id := createProjectViaAPI(t, h, "新素材验证")["id"].(string)
	other := createProjectViaAPI(t, h, "不可引用的项目")["id"].(string)
	mustData(t, call(t, h, "script.save", id, map[string]any{"content": "保留已有工作文本"}))
	mustData(t, call(t, h, "script.save", other, map[string]any{"content": "禁止带入的另一个项目"}))
	ref := func(title, url, text string) string {
		v := mustData(t, call(t, h, "radar.importText", map[string]any{"title": title, "text": text, "url": url}))
		return "ref:" + v["id"].(string)
	}
	const signal = "为什么两个方案做出来不一样"
	const pattern = "先展示此前留下的两份记录"
	const rejected = "这一个片段没有可比的样本"
	const bodyA = "1\n00:00:01,000 --> 00:00:06,000\n" + signal + "。" + pattern + "，说明是从什么现场记录里读到的。\n"
	a := ref("可迁移的案例", "https://www.douyin.com/video/100001", bodyA)
	b := ref("不适合的案例", "https://www.tiktok.com/@test/video/200001", rejected+"，这里用追踪纪录展示不具有可比性的原因。")
	missing := ref("仅有标题", "https://x.com/test/status/100001", "仅有标题")
	var calls atomic.Int32
	var invalid atomic.Bool
	var hold atomic.Bool
	release := make(chan struct{})
	finished := make(chan struct{}, 1)
	fake := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		raw, _ := io.ReadAll(r.Body)
		if strings.Contains(string(raw), "禁止带入") || strings.Contains(string(raw), "保留已有工作文本") || strings.Contains(string(raw), "仅有标题") {
			t.Error("unapproved source context sent")
		}
		evidence := []director.Evidence{
			{ID: "one", SourceID: a, Role: director.Signal, Quote: signal},
			{ID: "two", SourceID: a, Role: director.Pattern, Quote: pattern},
			{ID: "three", SourceID: b, Role: director.Pattern, Quote: rejected},
		}
		if invalid.Load() {
			evidence[1].Quote = "这个是编造的句子"
		}
		plan := director.Analysis{
			Topics: []director.TopicOption{
				{Question: "两个方案怎么比", Audience: "初次比较的人", Reason: "原片提出的是一个可明确比较的问题", EvidenceIDs: []string{"one"}},
				{Question: "先看哪些条件", Lens: "具体难题", Audience: "准备复测的人", Reason: "比较需要同样的条件", Opening: "你把条件记下来了吗？", NeedsOwn: "补上实际条件", EvidenceIDs: []string{"one"}},
			},
			Assessments: []director.Assessment{
				{SourceID: a, Decision: "recommend", Reason: "可比较的材料在开头给出", EvidenceIDs: []string{"two"}},
				{SourceID: b, Decision: "exclude", Reason: "测试条件不可比", EvidenceIDs: []string{"three"}},
			},
			Plan: director.Proposal{Reason: "用已核片段安排段落作用", RuleIDs: []string{"kawakami-2018.reference-function"}, Evidence: evidence,
				Patterns: []director.PatternCard{{ID: "p", Code: "comparison", AnchorIDs: []string{"two"}}},
				Beats:    []director.Beat{{ID: "q", Code: "question", EvidenceIDs: []string{"one"}}, {ID: "p", Code: "comparison", DependsOn: []string{"q"}, PatternID: "p"}},
			},
		}
		if hold.Load() {
			select {
			case finished <- struct{}{}:
			default:
			}
			select {
			case <-r.Context().Done():
				return
			case <-release:
			}
		}
		data, _ := json.Marshal(plan)
		_ = json.NewEncoder(w).Encode(map[string]any{"choices": []map[string]any{{"message": map[string]string{"role": "assistant", "content": string(data)}}}})
	}))
	defer fake.Close()
	setupDirectorFixtureModel(t, h, fake.URL)
	mustData(t, call(t, h, "settings.saveDefaults", map[string]any{"utility": map[string]string{"provider": "directortest", "id": "fixture"}}))
	v := boardCall(t, h, id, directorBoardView{}, "", "")
	v = boardCall(t, h, id, v, "set_goal", "对比两种方案的证据结构")
	read := func() directorBoardView { return boardCall(t, h, id, directorBoardView{}, "", "") }
	for _, src := range []string{a, b, missing} {
		mustData(t, call(t, h, "director.board", id, map[string]string{"action": "add_source", "revision": v.Revision, "sourceId": src}))
		v = read()
	}
	if v.AnalysisTarget == nil || calls.Load() != 0 {
		t.Fatalf("reading the board triggered provider or hid declared destination: %+v", v)
	}
	start := func(rev, dst string) envelope {
		return call(t, h, "director.board", id, map[string]string{"action": "analyze", "revision": rev, "destination": dst})
	}
	if start(v.Revision, "different").OK || calls.Load() != 0 {
		t.Fatal("changed destination still received data")
	}
	if call(t, h, "director.board", id, map[string]string{"action": "open_draft", "revision": v.Revision}).OK {
		t.Fatal("unconfirmed structure opened handoff")
	}
	dst := v.AnalysisTarget.Proof
	got := mustData(t, start(v.Revision, dst))
	if got["state"] != string(director.Review) || len(got["topics"].([]any)) != 2 || len(got["assessments"].([]any)) != 3 {
		t.Fatal(got)
	}
	v = read()
	if len(v.Beats[1].PatternEvidence) != 1 || v.Beats[1].PatternEvidence[0].Quote != pattern || v.Beats[1].PatternEvidence[0].StartMS == nil {
		t.Fatalf("pattern-only reference lost its subtitle: %+v", v.Beats[1])
	}
	if len(v.Beats[1].Evidence) != 0 || len(v.Assessments[0].Evidence) != 1 || v.Assessments[0].Evidence[0].StartMS == nil {
		t.Fatalf("missing traceable assessment anchor: %+v", v)
	}
	v = boardCall(t, h, id, v, "confirm", "")
	if v.State != "confirmed" || !call(t, h, "director.board", id, map[string]string{"action": "open_draft", "revision": v.Revision}).OK {
		t.Fatal("confirmed plan cannot open the existing editor")
	}
	if got := mustData(t, call(t, h, "script.read", id)); got["content"] != "保留已有工作文本" {
		t.Fatal("handoff modified main draft")
	}
	choose := func(key string) envelope {
		return call(t, h, "director.board", id, map[string]string{"action": "choose_topic", "revision": v.Revision, "topicId": key})
	}
	if !v.Topics[0].Chosen || v.Topics[1].Chosen || choose("unknown").OK {
		t.Fatal("invalid initial selection or forged choice accepted")
	}
	mustData(t, choose(v.Topics[1].Key))
	v = read()
	if v.State != string(director.Review) || !v.Topics[1].Chosen || v.Topics[0].Chosen {
		t.Fatal("switching direction did not require confirmation")
	}
	v = boardCall(t, h, id, v, "confirm", "")
	brief := mustData(t, call(t, h, "director.prepare", id, map[string]string{"kind": "variants"}))
	if brief["direction"] != "先看哪些条件" {
		t.Fatal("wrong writer context", brief)
	}
	invalid.Store(true)
	if start(v.Revision, dst).OK || read().Revision != v.Revision {
		t.Fatal("forged quote overwrote an existing plan")
	}
	invalid.Store(false)
	// A provider response arriving after an edit must not replace the new state.
	hold.Store(true)
	late := make(chan envelope, 1)
	go func(rev string) { late <- start(rev, dst) }(v.Revision)
	<-finished
	changed := boardCall(t, h, id, v, "set_goal", "改为先交代比较条件")
	close(release)
	out := <-late
	if out.OK || out.Error == nil || out.Error.Code != "ERR_CONFLICT" || read().Revision != changed.Revision {
		t.Fatalf("stale response changed current project: %+v", out)
	}
}
