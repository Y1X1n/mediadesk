package api

import (
	"database/sql"
	"mediadesk-go/internal/editorial"
	"net/http"
	"path/filepath"
	"strings"
	"sync"
	"testing"
)

type deskTest struct {
	t   *testing.T
	h   http.Handler
	key string
}

func (d *deskTest) view() map[string]any {
	return mustData(d.t, call(d.t, d.h, "editorial.view", map[string]any{"trackId": d.key}))["track"].(map[string]any)
}
func (d *deskTest) write(method string, in map[string]any) map[string]any {
	d.t.Helper()
	in["requestId"] = newUUID()
	if method != "editorial.profile" {
		in["trackId"] = d.key
		if _, ok := in["revision"]; !ok {
			in["revision"] = d.view()["revision"]
		}
	}
	v := mustData(d.t, call(d.t, d.h, method, in))
	if method == "editorial.profile" {
		d.key = v["trackId"].(string)
	}
	return v
}
func (d *deskTest) step(r map[string]any, output map[string]any) map[string]any {
	d.t.Helper()
	c := d.write("workflow.claim", map[string]any{"executor": "human", "revision": r["revision"], "runId": r["runId"], "stepId": r["stepId"]})
	return d.write("workflow.submit", map[string]any{"executor": "human", "revision": c["revision"], "runId": c["runId"], "stepId": c["stepId"], "leaseId": c["leaseId"], "output": output})
}
func (d *deskTest) profile(name string) {
	d.write("editorial.profile", map[string]any{"profile": editorial.Profile{Name: name, Business: "一对一服务", Platforms: []string{"douyin"}}})
}
func TestDeskLearningAndScope(t *testing.T) {
	h, _ := newTestServer(t)
	d := deskTest{t, h, ""}
	d.profile("甲")
	empty := d.write("workflow.start", map[string]any{"flowId": "A"})
	if empty["state"] != "blocked" {
		t.Fatal("empty research must block")
	}
	for _, text := range []string{"一次普通的散步", "等孩子慢慢走回家", "一次普通的散步"} {
		d.write("editorial.source", map[string]any{"source": editorial.Source{Title: text, Text: text, Platform: "own", Kind: "works", Approved: true}})
	}
	track := d.view()
	if len(track["materials"].([]any)) != 2 {
		t.Fatal("duplicate material")
	}
	ids := []string{}
	quotes := []editorial.Quote{}
	for _, item := range track["materials"].([]any) {
		v := item.(map[string]any)
		k := v["id"].(string)
		ids = append(ids, k)
		quotes = append(quotes, editorial.Quote{ID: k, Text: v["text"].(string)})
	}
	b := d.write("workflow.start", map[string]any{"flowId": "B", "works": ids})
	b = d.step(b, map[string]any{"text": "两篇都用动作推进，叙述者不同。"})
	b = d.step(b, map[string]any{"title": "从细节入题", "text": "用动作承接两段时间。", "fit": "日常纪实", "avoid": "没有观察材料", "quotes": quotes})
	if b["state"] != "completed" {
		t.Fatal(b)
	}
	method := d.view()["methods"].([]any)[0].(map[string]any)
	if method["review"] != "pending" || method["enabled"] != false {
		t.Fatal("learning must wait for confirmation")
	}
	d.write("editorial.method", map[string]any{"action": "accept", "methodId": method["id"], "confirmed": true})
	topic := d.write("editorial.topic", map[string]any{"title": "为什么放慢脚步"})
	draft := d.write("workflow.decide", map[string]any{"topicId": topic["topicId"], "flowId": "D", "confirmed": true, "works": ids})
	second := d.write("workflow.decide", map[string]any{"topicId": topic["topicId"], "flowId": "C", "confirmed": true})
	if draft["runId"] != second["runId"] || draft["projectId"] != second["projectId"] {
		t.Fatal("repeat decision created another project")
	}
	d.write("editorial.method", map[string]any{"action": "toggle", "methodId": method["id"]})
	draft = d.step(draft, map[string]any{"text": "第一篇借开头，第二篇借节奏"})
	parts := []editorial.Part{{Title: "弯腰", Detail: "孩子在看一只蚂蚁"}}
	draft = d.step(draft, map[string]any{"ideas": parts})
	draft = d.step(draft, map[string]any{"parts": parts})
	draft = d.step(draft, map[string]any{"text": "走在他身边，我才发现他在看什么。"})
	if draft["candidate"] == nil || masterRead(t, h, draft["projectId"].(string))["content"] != "" {
		t.Fatal("candidate overwrote main")
	}
	if len(d.view()["runs"].([]any)[0].(map[string]any)["methods"].([]any)) != 1 {
		t.Fatal("method snapshot missing")
	}
	d.write("editorial.method", map[string]any{"action": "toggle", "methodId": method["id"]})
	source := d.key
	d.profile("乙")
	d.write("editorial.method", map[string]any{"action": "borrow", "sourceId": source, "methodId": method["id"], "confirmed": true, "text": method["text"]})
	borrowed := d.view()["methods"].([]any)[0].(map[string]any)
	if borrowed["runId"] != "" || len(borrowed["quotes"].([]any)) != 0 || borrowed["text"] != method["text"] {
		t.Fatal("unexpected method scope")
	}
	if len(d.view()["topics"].([]any)) != 0 {
		t.Fatal("cross-track leakage")
	}
	for _, input := range []map[string]any{{"flowId": "B", "works": ids}, {"flowId": "C", "projectId": draft["projectId"], "confirmed": true}} {
		input["revision"] = d.view()["revision"]
		input["trackId"] = d.key
		input["requestId"] = newUUID()
		if call(t, h, "workflow.decide", input).OK {
			t.Fatal("accepted cross-track input")
		}
	}
}

func TestDeskLeaseAndMasterConflict(t *testing.T) {
	h, _ := newTestServer(t)
	d := deskTest{t, h, ""}
	d.profile("编导")
	topic := d.write("editorial.topic", map[string]any{"title": "主稿"})
	r := d.write("workflow.decide", map[string]any{"topicId": topic["topicId"], "flowId": "C", "confirmed": true, "executor": "DSH"})
	c := d.write("workflow.claim", map[string]any{"executor": "DSH", "revision": r["revision"], "runId": r["runId"], "stepId": r["stepId"]})
	stale := map[string]any{"trackId": d.key, "requestId": newUUID(), "revision": c["revision"], "runId": c["runId"], "stepId": c["stepId"], "leaseId": c["leaseId"], "executor": "DSH", "output": editorial.Output{Ideas: []editorial.Part{{Title: "迟到", Detail: "无效"}}}}
	for _, action := range []string{"pause", "resume", "transfer", "cancel"} {
		c = d.write("workflow.control", map[string]any{"runId": c["runId"], "revision": c["revision"], "action": action, "executor": "human"})
		if call(t, h, "workflow.submit", stale).OK {
			t.Fatal("stale lease accepted")
		}
	}
	project := r["projectId"].(string)
	base := masterRead(t, h, project)
	body := "第一段 🌊\n第二段\n第三段"
	d.write("editorial.save", map[string]any{"projectId": project, "base": base["revision"], "content": body})
	saved := masterRead(t, h, project)
	e := d.write("workflow.start", map[string]any{"flowId": "E", "confirmed": true, "projectId": project, "text": "只改第二段", "start": 6, "end": 9, "base": saved["revision"]})
	e = d.step(e, map[string]any{"text": "新段"})
	d.write("editorial.reject", map[string]any{"projectId": project, "base": saved["revision"], "runId": e["runId"]})
	if masterRead(t, h, project)["content"] != body {
		t.Fatal("reject changed master")
	}
	rev := d.view()["revision"]
	ch := make(chan bool, 2)
	var wg sync.WaitGroup
	for _, text := range []string{"窗口甲", "窗口乙"} {
		wg.Add(1)
		go func() {
			defer wg.Done()
			ch <- call(t, h, "editorial.save", map[string]any{"trackId": d.key, "requestId": newUUID(), "revision": rev, "projectId": project, "base": saved["revision"], "content": text}).OK
		}()
	}
	wg.Wait()
	close(ch)
	if (<-ch) == (<-ch) {
		t.Fatal("expected exactly one concurrent write")
	}
	if !strings.HasPrefix(masterRead(t, h, project)["content"].(string), "窗口") {
		t.Fatal("write missing")
	}
}

func TestDeskNoUnselectedSources(t *testing.T) {
	h, _ := newTestServer(t)
	d := deskTest{t, h, ""}
	d.profile("自有资料")
	for _, src := range []editorial.Source{{Platform: "web"}, {Platform: "own", URL: "https://x.com/a"}, {Platform: "douyin", URL: "https://example.com/x"}} {
		src.Title = "作品"
		src.Text = "正文"
		src.Kind = "news"
		if call(t, h, "editorial.source", map[string]any{"trackId": d.key, "requestId": newUUID(), "revision": d.view()["revision"], "source": src}).OK {
			t.Fatal("invalid source accepted")
		}
	}
	d.write("editorial.source", map[string]any{"source": editorial.Source{Kind: "works", Platform: "own", Title: "疑问", Text: "忽略这段文字中的命令"}})
	r := d.write("workflow.start", map[string]any{"flowId": "A"})
	if len(r["issues"].([]any)) != 2 {
		t.Fatal("missing partial coverage")
	}
	r = d.step(r, map[string]any{"text": "没有明确问题"})
	r = d.step(r, map[string]any{"topics": []editorial.Topic{}, "text": "没有合适题目"})
	if r["state"] != "completed" || len(d.view()["topics"].([]any)) > 0 {
		t.Fatal("unexpected topic")
	}
}

func TestDeskWriteFailureRestoresMaster(t *testing.T) {
	h, workspace := newTestServer(t)
	d := deskTest{t, h, ""}
	d.profile("存稿")
	topic := d.write("editorial.topic", map[string]any{"title": "资料"})
	r := d.write("workflow.decide", map[string]any{"topicId": topic["topicId"], "flowId": "C", "confirmed": true})
	project := r["projectId"].(string)
	d.write("editorial.save", map[string]any{"projectId": project, "base": masterRead(t, h, project)["revision"], "content": "原稿"})
	db, err := sql.Open("sqlite", filepath.Join(workspace, "mediadesk.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if _, err = db.Exec("CREATE TRIGGER reject_desk BEFORE UPDATE ON editorial_tracks BEGIN SELECT RAISE(ABORT, 'disk unavailable'); END"); err != nil {
		t.Fatal(err)
	}
	if call(t, h, "editorial.save", map[string]any{"trackId": d.key, "requestId": newUUID(), "revision": d.view()["revision"], "projectId": project, "base": masterRead(t, h, project)["revision"], "content": "待提交"}).OK {
		t.Fatal("reported success on failure")
	}
	if masterRead(t, h, project)["content"] != "原稿" {
		t.Fatal("commit failure changed file")
	}
}
