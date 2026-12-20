package api

import (
	"net/http"
	"strings"
	"testing"
)

func masterRead(t *testing.T, h http.Handler, id string) map[string]any {
	t.Helper()
	return mustData(t, call(t, h, "script.read", id))
}

func guardedSave(t *testing.T, h http.Handler, id, text string, base map[string]any) envelope {
	t.Helper()
	return call(t, h, "script.save", map[string]any{"projectId": id, "content": text,
		"expectedContent": base["content"], "expectedUpdatedAt": base["updatedAt"], "expectedRevision": base["revision"], "forceSnapshot": true})
}

func requireScriptConflict(t *testing.T, reply envelope) {
	t.Helper()
	if reply.OK || reply.Error == nil || reply.Error.Code != "ERR_CONFLICT" {
		t.Fatalf("expected conflict, got %+v", reply)
	}
}

func TestScriptRevisionRejectsStaleEditorDirectorAndHistory(t *testing.T) {
	h, _ := newTestServer(t)
	id := createProjectViaAPI(t, h, "共同主稿")["id"].(string)
	a := "原稿 A，等候确认。"
	start := mustData(t, guardedSave(t, h, id, a, masterRead(t, h, id)))
	version := start["version"].(map[string]any)["relPath"]
	aBase := masterRead(t, h, id)
	d := directorFixture()
	directorSaveFixture(t, h, id, &d, "approveStructure")
	directorSaveFixture(t, h, id, &d, "approveDraft")
	promote := func(base map[string]any) envelope {
		return call(t, h, "director.promote", id, map[string]any{"revision": d.Revision,
			"expectedContent": base["content"], "expectedRevision": base["revision"], "expectedUpdatedAt": base["updatedAt"]})
	}
	b := "新窗口的稿件 B，请勿覆盖。"
	mustData(t, guardedSave(t, h, id, b, aBase))
	bBase := masterRead(t, h, id)
	requireScriptConflict(t, guardedSave(t, h, id, "旧窗口保存", aBase))
	requireScriptConflict(t, promote(aBase))
	if now := masterRead(t, h, id); now["content"] != b || now["revision"] != bBase["revision"] {
		t.Fatal(now)
	}
	record := mustData(t, call(t, h, "director.get", id))
	if record["doc"].(map[string]any)["draft"] != d.Draft {
		t.Fatal("losing Director draft disappeared")
	}
	r := mustData(t, call(t, h, "script.applyVersion", id, version, b, map[string]any{"content": a, "updatedAt": bBase["updatedAt"], "revision": bBase["revision"]}))
	if _, ok := r["backupRelPath"].(string); !ok {
		t.Fatal("restoration must back up the replaced manuscript")
	}
	now := masterRead(t, h, id)
	if now["content"] != a || now["revision"] == aBase["revision"] {
		t.Fatalf("ABA token reused: %v", now)
	}
	// Keep content and time equal to today's file: the old opaque revision still loses.
	stale := map[string]any{"content": a, "revision": aBase["revision"], "updatedAt": now["updatedAt"]}
	requireScriptConflict(t, guardedSave(t, h, id, "旧 A 窗口", stale))
	requireScriptConflict(t, promote(stale))
	requireScriptConflict(t, call(t, h, "script.applyVersion", id, version, a, map[string]any{"content": a, "updatedAt": now["updatedAt"], "revision": aBase["revision"]}))
	requireScriptConflict(t, call(t, h, "copy.setStep", id, "final", a, aBase["revision"]))
	if after := masterRead(t, h, id); after["revision"] != now["revision"] {
		t.Fatal("rejected request changed the master")
	}
}

func TestOptimizeLateAnswerCannotOverwriteRestoredMaster(t *testing.T) {
	h, _ := newTestServer(t)
	id := createProjectViaAPI(t, h, "模型回复迟到")["id"].(string)
	a := "原稿 A 等待 AI。"
	first := mustData(t, guardedSave(t, h, id, a, masterRead(t, h, id)))
	version := first["version"].(map[string]any)["relPath"]
	orig := masterRead(t, h, id)
	syntheticCopyProvider(t, h, func(prompt string) {
		if !strings.Contains(prompt, "你是资深短视频编导") {
			return
		}
		mustData(t, guardedSave(t, h, id, "期间有人保存 B。", orig))
		b := masterRead(t, h, id)
		mustData(t, call(t, h, "script.applyVersion", id, version, b["content"], map[string]any{"content": a, "updatedAt": b["updatedAt"], "revision": b["revision"]}))
	})
	requireScriptConflict(t, call(t, h, "copy.optimize", id, a, orig["revision"]))
	if after := masterRead(t, h, id); after["content"] != a || after["revision"] == orig["revision"] {
		t.Fatal(after)
	}
}
