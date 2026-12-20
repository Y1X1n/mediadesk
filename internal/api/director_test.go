package api

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

const directorFixtureQuote = "先听听空房间里的回音"
const directorFixtureURL = "https://www.douyin.com/video/900001"

func directorFixture() directorDocument {
	d := newDirector()
	d.Topic = directorTopic{Question: "在家拍口播为什么声音发空？", Audience: "刚开始拍口播的人", Angle: "先解决收音距离", Signal: "采访笔记中三次出现这个问题"}
	d.References = []directorReference{{Title: "收音示例", URL: directorFixtureURL, Why: "同样面向家具不多的室内新手", Text: directorFixtureQuote + "，再把手机移近录一遍。对比录音前后，最后问观众哪一版听起来清楚。"}}
	for i := range d.Beats {
		d.Beats[i] = directorBeat{Move: "耳朵先听到问题，再给动作", Quote: directorFixtureQuote, URL: directorFixtureURL}
	}
	d.Facts = "本次在空房录了两次｜本次收音记录"
	d.Draft = "同一个房间录两遍，先别换麦克风，听听距离不同的结果。"
	return d
}
func directorSaveFixture(t *testing.T, h http.Handler, id string, doc *directorDocument, action string) map[string]any {
	t.Helper()
	r := mustData(t, call(t, h, "director.save", id, *doc, action))
	raw, _ := json.Marshal(r["doc"])
	if err := json.Unmarshal(raw, doc); err != nil {
		t.Fatal(err)
	}
	return r
}

func TestDirectorPersistentReviewAndMainDraftHandoff(t *testing.T) {
	h, _ := newTestServer(t)
	id := createProjectViaAPI(t, h, "收音小样")["id"].(string)
	another := createProjectViaAPI(t, h, "另一选题")["id"].(string)
	d := directorFixture()
	mustData(t, call(t, h, "script.save", id, map[string]any{"content": "要保留的原稿。"}))
	prior := mustData(t, call(t, h, "script.read", id))
	if call(t, h, "director.save", id, d, "approveDraft").OK {
		t.Fatal("draft confirmed without approved structure")
	}
	if r := directorSaveFixture(t, h, id, &d, "approveStructure"); r["structureReady"] != true {
		t.Fatal(r)
	}
	if r := directorSaveFixture(t, h, id, &d, "approveDraft"); r["draftReady"] != true {
		t.Fatal(r)
	}
	current := mustData(t, call(t, h, "director.get", id))
	if current["draftReady"] != true || mustData(t, call(t, h, "director.get", another))["topicReady"] != false {
		t.Fatal("incorrect project scoping")
	}
	if call(t, h, "director.promote", id, map[string]any{"revision": d.Revision, "expectedContent": "错误的上次快照", "expectedUpdatedAt": prior["updatedAt"]}).OK {
		t.Fatal("stale main script was replaced")
	}
	mustData(t, call(t, h, "director.promote", id, map[string]any{"revision": d.Revision, "expectedContent": prior["content"], "expectedUpdatedAt": prior["updatedAt"]}))
	if r := mustData(t, call(t, h, "script.read", id)); r["content"] != d.Draft {
		t.Fatal(r)
	}
	if r := call(t, h, "script.versions", id); !r.OK || !strings.Contains(string(r.Data), "编导换稿前备份") {
		t.Fatal(r)
	}
	old := d
	d.Topic.Angle = "先换安静的空间"
	if r := directorSaveFixture(t, h, id, &d, "save"); r["structureReady"] != false || r["draftReady"] != false || d.Draft == "" {
		t.Fatal("downstream stale approval or lost draft")
	}
	if call(t, h, "director.save", id, old, "approveDraft").OK {
		t.Fatal("stale window overwrote newer topic")
	}
	if call(t, h, "director.promote", id, map[string]any{"revision": d.Revision, "expectedContent": d.Draft}).OK {
		t.Fatal("outdated draft promoted")
	}
}
func TestDirectorRejectsTitleAndForgedEvidence(t *testing.T) {
	h, _ := newTestServer(t)
	id := createProjectViaAPI(t, h, "不得虚构结构")["id"].(string)
	d := directorFixture()
	d.References[0].Text = d.References[0].Title
	if r := directorSaveFixture(t, h, id, &d, "save"); r["usableReferences"] != float64(0) {
		t.Fatal("title accepted as body")
	}
	if r := call(t, h, "director.generate", id, map[string]any{"revision": d.Revision, "kind": "structure"}); r.OK || r.Error.Code != "ERR_INVALID_ARGUMENT" {
		t.Fatal(r)
	}
	body := directorFixture().References[0].Text
	d.References[0].Text = body
	d.Beats[0].Quote = "一段素材中根本没有的原句"
	d.StructureSeal = d.structureBasis()
	if r := directorSaveFixture(t, h, id, &d, "save"); r["structureReady"] != false {
		t.Fatal("client minted approval")
	}
	if call(t, h, "director.save", id, d, "approveStructure").OK {
		t.Fatal("untraceable quote accepted")
	}
}
func setupDirectorFixtureModel(t *testing.T, h http.Handler, baseURL string) {
	t.Helper()
	mustData(t, call(t, h, "settings.saveCustomProviders", []map[string]any{{"id": "directortest", "name": "Fixture", "baseUrl": baseURL, "modelIds": []string{"fixture"}}}))
	mustData(t, call(t, h, "settings.saveKey", map[string]any{"providerId": "directortest", "key": "synthetic-only"}))
	mustData(t, call(t, h, "settings.saveDefaults", map[string]any{"chat": map[string]any{"provider": "directortest", "id": "fixture"}, "utility": map[string]any{"provider": "directortest", "id": "fixture"}}))
}

func directorTestDestination(t *testing.T, h http.Handler, id string) string {
	t.Helper()
	return mustData(t, call(t, h, "director.get", id))["analysisTarget"].(map[string]any)["proof"].(string)
}

func TestDirectorModelEvidenceAndPromptSeparation(t *testing.T) {
	h, _ := newTestServer(t)
	id := createProjectViaAPI(t, h, "模型不替代核对")["id"].(string)
	d := directorFixture()
	selectDirectorTestText(t, h, id, boardCall(t, h, id, directorBoardView{}, "", ""), d.References[0])
	refs := make([]map[string]string, 0, len(d.Beats))
	for _, beat := range d.Beats {
		refs = append(refs, map[string]string{"sourceId": "r1", "quote": beat.Quote})
	}
	payload, _ := json.Marshal(map[string]any{"beats": refs})
	bad := strings.ReplaceAll(string(payload), directorFixtureQuote, "并不在正文中的假引句")
	fake := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		text := string(body)
		if strings.Contains(text, directorFixtureURL) {
			t.Error("legacy structure request included the original URL")
		}
		answer := string(payload)
		if strings.Contains(text, "模型测试坏引句") {
			answer = bad
		}
		if strings.Contains(text, "只输出可说出口") {
			if strings.Contains(text, directorFixtureQuote) {
				t.Error("reference quote entered writing prompt")
			}
			answer = "这是合成口播建议，不会直接替换主稿。"
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{"choices": []any{map[string]any{"message": map[string]any{"role": "assistant", "content": answer}}}})
	}))
	defer fake.Close()
	setupDirectorFixtureModel(t, h, fake.URL)
	gen := func(kind string) envelope {
		return call(t, h, "director.generate", id, map[string]any{"revision": d.Revision, "kind": kind,
			"destination": directorTestDestination(t, h, id)})
	}
	d.Topic.Signal = "模型测试坏引句"
	directorSaveFixture(t, h, id, &d, "save")
	if gen("structure").OK {
		t.Fatal("fabricated model quote accepted")
	}
	d.Topic.Signal = "合成访谈记录"
	directorSaveFixture(t, h, id, &d, "save")
	if gen("draft").OK {
		t.Fatal("model wrote without explicit approval")
	}
	if !gen("structure").OK {
		t.Fatal("grounded structure not returned")
	}
	directorSaveFixture(t, h, id, &d, "approveStructure")
	p := mustData(t, gen("draft"))
	if !strings.Contains(p["draft"].(string), "合成口播") {
		t.Fatal(p)
	}
	state := mustData(t, call(t, h, "director.get", id))
	if state["doc"].(map[string]any)["draft"] != d.Draft {
		t.Fatal("AI silently saved draft")
	}
}
