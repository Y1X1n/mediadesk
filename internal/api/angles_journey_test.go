package api

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestRadarAnglePreviewAndOpening(t *testing.T) {
	h, workspace := newTestServer(t)
	ref := mustData(t, call(t, h, "radar.importText", map[string]any{"title": "街巷", "text": "只供阅读的参考原文。"}))
	angle := mustData(t, call(t, h, "angles.create", map[string]any{"referenceId": ref["id"], "statement": "  关注回头客  ", "notes": "只供自己查看的备注"}))
	if angle["statement"] != "关注回头客" || angle["revision"] == "" {
		t.Fatalf("invalid angle: %v", angle)
	}
	args := map[string]any{"expectedRevision": angle["revision"], "expectedReferenceId": ref["id"], "opening": "第一行：回头客\n第二行：街坊的选择"}
	project := mustData(t, call(t, h, "angles.createProject", angle["id"], "街区笔记", args))
	if project["sourceAngleId"] != angle["id"] || project["sourceRefId"] != ref["id"] || project["goal"] != angle["statement"] || project["openingSaved"] != true || project["title"] != "街区笔记" {
		t.Fatalf("wrong receipt: %v", project)
	}
	if script := mustData(t, call(t, h, "script.read", project["id"])); script["content"] != args["opening"] {
		t.Fatalf("wrong script: %v", script)
	}
	meta, err := os.ReadFile(filepath.Join(workspace, "projects", project["folderRelPath"].(string), "project.json"))
	if err != nil || strings.Contains(string(meta), "只供") {
		t.Fatalf("metadata copied context or unreadable: %s, %v", meta, err)
	}
	delete(args, "opening")
	blank := mustData(t, call(t, h, "angles.createProject", angle["id"], "另一个草案", args))
	if script := mustData(t, call(t, h, "script.read", blank["id"])); script["content"] != "" {
		t.Fatalf("unexpected text: %v", script)
	}
	if _, ok := blank["openingSaved"]; ok {
		t.Fatal("opt out should not claim a save")
	}
}

func TestRadarAngleConflictsAndDeletion(t *testing.T) {
	h, _ := newTestServer(t)
	ref := mustData(t, call(t, h, "radar.importText", map[string]any{"text": "本地合成的测试材料"}))
	id := ref["id"]
	a := mustData(t, call(t, h, "angles.create", map[string]any{"statement": "最初主张", "referenceId": id}))
	angle := a["id"]
	for _, bad := range []any{"  ", nil, 42} {
		if call(t, h, "angles.update", angle, map[string]any{"statement": bad}).OK {
			t.Fatalf("accepted invalid statement %v", bad)
		}
		if call(t, h, "angles.createProject", angle, "空开头", map[string]any{"opening": bad}).OK {
			t.Fatalf("accepted invalid opening %v", bad)
		}
	}
	updated := mustData(t, call(t, h, "angles.update", angle, map[string]any{"expectedRevision": a["revision"], "expectedReferenceId": id, "statement": "  修订主张  ", "notes": "新备注"}))
	if updated["statement"] != "修订主张" || updated["revision"] == a["revision"] {
		t.Fatalf("unexpected edit: %v", updated)
	}
	for _, args := range []map[string]any{
		{"expectedReferenceId": "wrong-reference", "expectedRevision": updated["revision"]},
		{"expectedReferenceId": id, "expectedRevision": a["revision"]},
	} {
		args["statement"] = "过期主张"
		if call(t, h, "angles.update", angle, args).OK || call(t, h, "angles.delete", angle, args).OK || call(t, h, "angles.createProject", angle, "不要创建", args).OK {
			t.Fatal("stale action succeeded")
		}
	}
	var projects []Project
	if e := call(t, h, "projects.list"); !e.OK || json.Unmarshal(e.Data, &projects) != nil || len(projects) != 0 {
		t.Fatal("rejected previews must leave no projects")
	}
	var list []Angle
	if e := call(t, h, "angles.list", map[string]any{"referenceId": id}); !e.OK || json.Unmarshal(e.Data, &list) != nil || len(list) != 1 || list[0].Statement != "修订主张" || list[0].Notes != "新备注" {
		t.Fatalf("unexpected state: %v", list)
	}
	good := map[string]any{"expectedReferenceId": id, "expectedRevision": updated["revision"]}
	project := mustData(t, call(t, h, "angles.createProject", angle, "保留项目", good))
	if result := mustData(t, call(t, h, "angles.delete", angle, good)); result["deleted"] != true {
		t.Fatal("delete unconfirmed")
	}
	if call(t, h, "angles.delete", angle).OK || call(t, h, "angles.createProject", angle).OK {
		t.Fatal("action on missing angle reported success")
	}
	mustData(t, call(t, h, "script.read", project["id"]))
}
