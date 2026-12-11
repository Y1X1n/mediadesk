package api

import "testing"

// Regression tests for the frontend two-arg call shapes (bare positional
// arguments) that several handlers used to reject because they only read
// the single-object form. See script.save / creators.detail incidents.

func TestTwoArgShapesCreatorsTopicsDiscover(t *testing.T) {
	handler, _ := newTestServer(t)

	// creators.detail(id, metric) bare two-arg form.
	env := call(t, handler, "creators.addManual", map[string]any{"platform": "douyin", "name": "形状测试博主"})
	creator := mustData(t, env)
	creatorID, _ := creator["id"].(string)
	if creatorID == "" {
		t.Fatalf("creator id empty: %v", creator)
	}
	env = call(t, handler, "creators.detail", creatorID, "likes")
	if !env.OK {
		t.Fatalf("creators.detail two-arg failed: %+v", env.Error)
	}

	// topics.assign / topics.remove bare two-arg forms.
	env = call(t, handler, "radar.importText", map[string]any{"title": "形状素材", "text": "正文内容足够长的一段素材文本。"})
	ref := mustData(t, env)
	refID, _ := ref["id"].(string)
	env = call(t, handler, "topics.createCollection", map[string]any{"name": "形状分组"})
	collection := mustData(t, env)
	collectionID, _ := collection["id"].(string)

	env = call(t, handler, "topics.assign", refID, collectionID)
	if !env.OK {
		t.Fatalf("topics.assign two-arg failed: %+v", env.Error)
	}
	env = call(t, handler, "topics.remove", refID, collectionID)
	if !env.OK {
		t.Fatalf("topics.remove two-arg failed: %+v", env.Error)
	}

	// discover.setStatus(id, status) bare two-arg form.
	env = call(t, handler, "discover.setStatus", refID, "hidden")
	if !env.OK {
		t.Fatalf("discover.setStatus two-arg failed: %+v", env.Error)
	}
	env = call(t, handler, "radar.get", refID)
	updated := mustData(t, env)
	if updated["status"] != "hidden" {
		t.Fatalf("status not updated: %v", updated["status"])
	}
}

func TestTwoArgShapesAnglesAndPublish(t *testing.T) {
	handler, _ := newTestServer(t)

	env := call(t, handler, "radar.importText", map[string]any{"title": "角度素材", "text": "正文内容足够长的一段素材文本。"})
	ref := mustData(t, env)
	refID, _ := ref["id"].(string)

	env = call(t, handler, "angles.create", map[string]any{"referenceId": refID, "statement": "从评论痛点切入"})
	angle := mustData(t, env)
	angleID, _ := angle["id"].(string)
	if angleID == "" {
		t.Fatalf("angle id empty: %v", angle)
	}

	// angles.createProject(angleId) bare form.
	env = call(t, handler, "angles.createProject", angleID)
	if !env.OK {
		t.Fatalf("angles.createProject bare failed: %+v", env.Error)
	}
	project := mustData(t, env)
	projectID, _ := project["id"].(string)
	if projectID == "" {
		t.Fatalf("project id empty: %v", project)
	}

	// angles.update(id, patch) bare form.
	env = call(t, handler, "angles.update", angleID, map[string]any{"notes": "已更新备注"})
	if !env.OK {
		t.Fatalf("angles.update two-arg failed: %+v", env.Error)
	}
	if updated := mustData(t, env); updated["notes"] != "已更新备注" {
		t.Fatalf("angle notes not updated: %v", updated)
	}

	// publish.exportPlatform(projectId, platform) bare form.
	env = call(t, handler, "script.save", projectID, map[string]any{"content": "正文内容。"})
	_ = mustData(t, env)
	env = call(t, handler, "publish.exportPlatform", projectID, "douyin")
	if !env.OK {
		t.Fatalf("publish.exportPlatform two-arg failed: %+v", env.Error)
	}
}
