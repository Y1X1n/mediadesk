package api

import (
	"database/sql"
	"encoding/json"
	"net/http"
	"path/filepath"
	"strings"
	"testing"

	"mediadesk-go/internal/director"
)

func boardCall(t *testing.T, h http.Handler, id string, current directorBoardView, action, goal string) directorBoardView {
	t.Helper()
	var env envelope
	if action == "" {
		env = call(t, h, "director.board", id)
	} else {
		env = call(t, h, "director.board", id, map[string]any{"action": action, "revision": current.Revision, "goal": goal})
	}
	if !env.OK {
		t.Fatalf("board %s failed: %+v", action, env.Error)
	}
	var out directorBoardView
	if err := json.Unmarshal(env.Data, &out); err != nil {
		t.Fatal(err)
	}
	return out
}

func TestDirectorBoardKeepsRulesAndStateInBackend(t *testing.T) {
	h, workspace := newTestServer(t)
	id := createProjectViaAPI(t, h, "声场结构测试")["id"].(string)
	other := createProjectViaAPI(t, h, "空白工作台")["id"].(string)
	d := directorFixture()
	d.References[0].Text = "1\n00:00:02,100 --> 00:00:08,400\n" + d.References[0].Text + "\n"
	directorSaveFixture(t, h, id, &d, "approveStructure")
	mustData(t, call(t, h, "script.save", id, map[string]any{"content": "已存在的主稿仍然保留"}))
	first := boardCall(t, h, id, directorBoardView{}, "", "")
	first = selectDirectorTestText(t, h, id, first, d.References[0])
	if first.Goal == "" || first.RuleCount != 15 || len(first.Beats) != 0 || first.LegacyDraft != d.Draft {
		t.Fatalf("unexpected workspace: %+v", first)
	}
	plan := boardCall(t, h, id, first, "organize", "")
	if plan.State != string(director.Review) || len(plan.Beats) != 4 || len(plan.Rules) != 4 {
		t.Fatalf("expected evidence-backed plan: %+v", plan)
	}
	found := false
	for _, b := range plan.Beats {
		for _, e := range b.Evidence {
			if e.StartMS != nil && *e.StartMS == 2100 {
				found = true
			}
		}
	}
	if !found {
		t.Fatal("subtitle anchor not offered")
	}
	db, err := sql.Open("sqlite", filepath.Join(workspace, "mediadesk.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	var timed int
	if err := db.QueryRow(`SELECT count(*) FROM director_evidence WHERE project_id=? AND role='pattern' AND start_ms=2100 AND end_ms=8400`, id).Scan(&timed); err != nil || timed != 1 {
		t.Fatalf("checked locator not persisted: %d %v", timed, err)
	}
	confirmed := boardCall(t, h, id, plan, "confirm", "")
	if confirmed.State != "confirmed" || boardCall(t, h, id, directorBoardView{}, "", "").State != "confirmed" {
		t.Fatal("confirmation not persistent")
	}
	if out := call(t, h, "director.board", id, map[string]any{"action": "organize", "revision": plan.Revision}); out.OK || out.Error.Code != "ERR_CONFLICT" {
		t.Fatal("old window can overwrite a new board confirmation")
	}
	d.Beats[0].Move = "旧拆解已经修改但没有重新确认"
	directorSaveFixture(t, h, id, &d, "save")
	if changed := boardCall(t, h, id, directorBoardView{}, "", ""); changed.State == "confirmed" || !strings.Contains(changed.Status, "变化") {
		t.Fatalf("legacy changes left an approved stale board: %+v", changed)
	}
	if out := boardCall(t, h, other, directorBoardView{}, "", ""); out.State != "need_intent" || len(out.Materials) != 0 {
		t.Fatalf("project data crossed: %+v", out)
	}
	if out := mustData(t, call(t, h, "script.read", id)); out["content"] != "已存在的主稿仍然保留" {
		t.Fatal(out)
	}
}
func TestDirectorBoardShowsMissingEvidenceWithoutInventingAStory(t *testing.T) {
	h, _ := newTestServer(t)
	id := createProjectViaAPI(t, h, "没有实际素材")["id"].(string)
	v := boardCall(t, h, id, directorBoardView{}, "", "")
	v = boardCall(t, h, id, v, "set_goal", "先确定问题和证据")
	if v.GoalOrigin != "编导目标" {
		t.Fatal(v)
	}
	if v.State != "empty" || len(v.Beats) != 0 || v.AnalysisHint == "" {
		t.Fatal(v)
	}
	for _, a := range v.Actions {
		if a.ID == "organize" || a.ID == "analyze" {
			t.Fatal("analysis offered without evidence", a)
		}
	}
	if call(t, h, "director.board", id, map[string]any{"action": "organize", "revision": v.Revision}).OK {
		t.Fatal("generated an outline without a reviewed source")
	}
	if out := call(t, h, "director.board", id, map[string]any{"action": "confirm", "revision": v.Revision}); out.OK || out.Error.Code != "ERR_INVALID_ARGUMENT" {
		t.Fatal("client bypassed backend evidence gate")
	}
	if out := call(t, h, "director.board", id, map[string]any{"action": "write", "revision": v.Revision}); out.OK {
		t.Fatal("structure workbench accepted a writing action")
	}
}

func TestDirectorBoardSelectionIsLocalAndDoesNotCopyOrCertifyMaterial(t *testing.T) {
	h, _ := newTestServer(t)
	id := createProjectViaAPI(t, h, "选择对标")["id"].(string)
	other := createProjectViaAPI(t, h, "少一个引用")["id"].(string)
	in := mustData(t, call(t, h, "radar.importText", map[string]any{
		"title": "测试选材", "text": "这个来源有正文，但这一段尚未进行过对应功能的拆解与原句核对。不要当作已核验事实。",
		"url": "https://www.douyin.com/video/100001",
	}))
	key := "ref:" + in["id"].(string)
	v := boardCall(t, h, id, directorBoardView{}, "", "")
	v = boardCall(t, h, id, v, "set_goal", "整理已有选题材料")
	raw := mustData(t, call(t, h, "director.board", id, map[string]any{"action": "add_source", "revision": v.Revision, "sourceId": key}))
	if len(raw["materials"].([]any)) != 1 {
		t.Fatal(raw)
	}
	v = boardCall(t, h, id, directorBoardView{}, "", "")
	if v.Materials[0].Status != "已有正文，尚未拆解" {
		t.Fatal(v.Materials)
	}
	if !v.AnalysisNeedsSetup || v.AnalysisTarget != nil || len(v.Beats) != 0 {
		t.Fatal("selected source accepted without analysis", v)
	}
	if call(t, h, "director.board", id, map[string]any{"action": "add_source", "revision": v.Revision, "sourceId": key}).OK {
		t.Fatal("same source can be selected twice")
	}
	if call(t, h, "director.board", id, map[string]any{"action": "add_source", "revision": v.Revision, "sourceId": "ref:missing"}).OK {
		t.Fatal("client can invent source identity")
	}
	removed := mustData(t, call(t, h, "director.board", id, map[string]any{"action": "remove_source", "revision": v.Revision, "sourceId": key}))
	if len(removed["materials"].([]any)) != 0 || !call(t, h, "radar.get", in["id"]).OK {
		t.Fatal("removing a reference from the board deleted source storage")
	}
	if len(boardCall(t, h, other, directorBoardView{}, "", "").Materials) != 0 {
		t.Fatal("project materials leaked across boards")
	}
}
