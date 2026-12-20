package api

import (
	"encoding/json"
	"strings"
	"testing"

	"mediadesk-go/internal/director"
)

func TestNotebookEditsRespectProjectRevisionAndLeaveConfirmationIntact(t *testing.T) {
	h, _ := newTestServer(t)
	id := createProjectViaAPI(t, h, "录音笔记")["id"].(string)
	other := createProjectViaAPI(t, h, "另一项目")["id"].(string)
	d := directorFixture()
	directorSaveFixture(t, h, id, &d, "approveStructure")
	v := boardCall(t, h, id, directorBoardView{}, "", "")
	v = selectDirectorTestText(t, h, id, v, d.References[0])
	v = boardCall(t, h, id, v, "organize", "")
	v = boardCall(t, h, id, v, "confirm", "")
	read := func(pid string) directorBoardView { return boardCall(t, h, pid, directorBoardView{}, "", "") }
	clip := map[string]any{"action": "save_clip", "kind": "quote", "text": "我回去又听了一遍。", "revision": v.Revision}
	if call(t, h, "director.board", id, clip).OK {
		t.Fatal("missing attribution")
	}
	clip["source"] = "片场"
	mustData(t, call(t, h, "director.board", id, clip))
	if call(t, h, "director.board", id, clip).OK {
		t.Fatal("stale writer accepted")
	}
	next := read(id)
	if len(next.Clips) != 1 || next.State != "confirmed" || next.Revision == v.Revision {
		t.Fatal(next)
	}
	clip["clipId"] = next.Clips[0].ID
	clip["revision"] = read(other).Revision
	if call(t, h, "director.board", other, clip).OK {
		t.Fatal("cross-project clip accepted")
	}
	clip["action"] = "delete_clip"
	clip["revision"] = next.Revision
	res := mustData(t, call(t, h, "director.board", id, clip))
	after := read(id)
	if after.Revision != res["revision"] || after.State != "confirmed" || len(after.Clips) != 0 {
		t.Fatal("inconsistent revision after deletion")
	}
	if doc := mustData(t, call(t, h, "script.read", id)); doc["content"] != "" {
		t.Fatal("notes wrote to master script")
	}
}

func TestSelectionUsesOnlySavedScriptRange(t *testing.T) {
	h, _ := newTestServer(t)
	id := createProjectViaAPI(t, h, "录音")["id"].(string)
	text := "这一小句有点多余。"
	mustData(t, call(t, h, "script.save", id, map[string]any{"content": "前文不发。" + text + "下文也不发。"}))
	for _, sel := range []string{"", "正文中没有", strings.Repeat("字", 1201)} {
		if call(t, h, "director.prepare", id, map[string]string{"kind": "selection", "selection": sel}).OK {
			t.Fatal("invalid range accepted")
		}
	}
	got := mustData(t, call(t, h, "director.prepare", id, map[string]string{"kind": "selection", "selection": text}))
	if got["scope"] != "仅选中的主稿文字" {
		t.Fatal(got)
	}
	in := director.WritingInput{Title: "私密", Goal: "私密", Audience: "私密", Script: []string{text}, Beats: []director.WritingBeat{{Purpose: "私密"}}}
	_, body, err := in.Request("selection")
	if err != nil || strings.Contains(body, "私密") || !strings.Contains(body, text) {
		t.Fatal(body, err)
	}
	in.AuthorNotes = "私密"
	if _, _, err = in.Request("selection"); err == nil {
		t.Fatal("author notes leaked into selection")
	}
	if _, err = in.ReadComposition("selection", `{"replacement":"  "}`); err == nil {
		t.Fatal("empty replacement accepted")
	}
	reply, err := in.ReadComposition("selection", `{"replacement":"这句多余了。"}`)
	if err != nil || reply.Replacement != "这句多余了。" {
		t.Fatal(reply, err)
	}
}

func TestDraftAllowsMergingButRejectsSplitReference(t *testing.T) {
	in := director.WritingInput{Beats: []director.WritingBeat{{Purpose: "现场", References: []string{"这段不能原样照搬进任何一篇稿子"}}, {Purpose: "试音"}}}
	draft := func(paragraphs ...string) error {
		data, _ := json.Marshal(director.Composition{Versions: []director.DraftVersion{{Label: "第一版", Paragraphs: paragraphs}}})
		_, err := in.ReadComposition("draft", string(data))
		return err
	}
	if draft("站在门口又录了一次。") != nil || draft("这段不能原样", "照搬进任何一篇稿子") == nil {
		t.Fatal("incorrect paragraph rules")
	}
}

func TestShootingSheetPreservesOriginalWhenAnchorIsAmbiguous(t *testing.T) {
	script := "试音。\n\n窗外有风。\n试音。"
	notes := []director.Clip{
		{Kind: "question", Text: "谁敲的门？", Anchor: "试音。"},
		{Kind: "picture", Text: "推近窗台", Anchor: "有风"},
		{Kind: "quote", Text: "改天再来", Source: "本人"},
		{Kind: "picture", Text: "关门", Anchor: "不存在"},
	}
	first := director.BuildShootingSheet("现场", script, notes)
	if first.Script != script || first.Unresolved != 2 || !strings.Contains(first.Plan, "窗外有风。\n　画面　推近窗台") || !strings.Contains(first.Plan, "待核对的原段") {
		t.Fatal(first)
	}
	notes[1].Text = "拍窗外"
	if first.Revision == director.BuildShootingSheet("现场", script, notes).Revision {
		t.Fatal("missed note change")
	}
}
