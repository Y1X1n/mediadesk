package api

import (
	"encoding/json"
	"testing"

	"mediadesk-go/internal/store"
)

func validFrameworkInput() map[string]any {
	return map[string]any{
		"name": "测试框架", "category": "case_demo", "summary": "测试简介",
		"platformFit": []any{"douyin"}, "targetDurationSec": 60,
		"slots": []any{
			map[string]any{"stepNo": 1, "name": "钩子", "pct": 20, "roleTag": "hook", "formula": "「{结果数字}」开头三秒", "writingTips": "先亮结果", "exampleSnippet": "示例一"},
			map[string]any{"stepNo": 2, "name": "方法", "pct": 50, "roleTag": "method", "formula": "三步拆解 {具体步骤}", "writingTips": "分步讲", "exampleSnippet": "示例二"},
			map[string]any{"stepNo": 3, "name": "收口", "pct": 30, "roleTag": "cta", "formula": "回到 {真实案例} 收口", "writingTips": "给行动", "exampleSnippet": "示例三"},
		},
		"requiredFacts": []any{
			map[string]any{"key": "case", "label": "真实案例", "placeholder": "填写案例", "required": true},
			map[string]any{"key": "numbers", "label": "具体数字", "placeholder": "填写数字", "required": true},
		},
		"constraints": []any{"不说躺赚"},
	}
}

func TestFrameworksFlow(t *testing.T) {
	workspace := t.TempDir()
	userData := t.TempDir()
	st, err := store.Open(workspace)
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	srv := &Server{Store: st, Secrets: store.NewSecrets(userData), UserDataDir: userData, Version: "test"}
	handler := srv.Handler()

	// 内置播种：8 个，重复 list 不重复建行
	env := call(t, handler, "frameworks.list", map[string]any{})
	if !env.OK {
		t.Fatalf("frameworks.list: %+v", env.Error)
	}
	var list []map[string]any
	_ = json.Unmarshal(env.Data, &list)
	if len(list) != 8 {
		t.Fatalf("expected 8 builtins, got %d", len(list))
	}
	for _, item := range list {
		if item["isBuiltin"] != true {
			t.Fatalf("builtin flag missing: %v", item)
		}
		slots, _ := item["slots"].([]any)
		sum := 0
		for _, raw := range slots {
			slot, _ := raw.(map[string]any)
			sum += int(slot["pct"].(float64))
		}
		if sum != 100 {
			t.Fatalf("builtin %v slots sum=%d", item["id"], sum)
		}
	}
	env = call(t, handler, "frameworks.list", map[string]any{"category": "pain_reversal"})
	list = nil
	_ = json.Unmarshal(env.Data, &list)
	if len(list) != 1 {
		t.Fatalf("category filter: %d", len(list))
	}

	// 创建（合法）+ 复制 + 删除副本
	env = call(t, handler, "frameworks.create", validFrameworkInput())
	if !env.OK {
		t.Fatalf("frameworks.create: %+v", env.Error)
	}
	var created map[string]any
	_ = json.Unmarshal(env.Data, &created)
	createdID, _ := created["id"].(string)
	if createdID == "" || created["isBuiltin"] != false {
		t.Fatalf("created shape: %+v", created)
	}
	env = call(t, handler, "frameworks.duplicate", map[string]any{"id": createdID})
	if !env.OK {
		t.Fatalf("frameworks.duplicate: %+v", env.Error)
	}
	var dup map[string]any
	_ = json.Unmarshal(env.Data, &dup)
	if dup["name"] != "测试框架（副本）" {
		t.Fatalf("duplicate name: %v", dup["name"])
	}

	// 校验：槽位占比不等于 100 拒绝
	bad := validFrameworkInput()
	badSlots := bad["slots"].([]any)
	badSlots[0].(map[string]any)["pct"] = 10
	env = call(t, handler, "frameworks.create", bad)
	if env.OK {
		t.Fatal("slots sum != 100 must be rejected")
	}

	// 内置不可删除
	env = call(t, handler, "frameworks.delete", map[string]any{"id": "builtin-pain-reversal-v1"})
	if env.OK {
		t.Fatal("builtin delete must be rejected")
	}
	env = call(t, handler, "frameworks.delete", map[string]any{"id": dup["id"]})
	if !env.OK {
		t.Fatalf("delete copy: %+v", env.Error)
	}

	// 生成：缺必填真实事实时在调用 AI 前拦截（与上游一致：先项目/框架/事实校验，再判 AI 就绪）。
	// 用真实项目 + 缺事实调用，期望 ERR_INVALID_ARGUMENT 点名缺少的事实标签。
	env = call(t, handler, "projects.create", map[string]any{"title": "框架生成测试项目"})
	if !env.OK {
		t.Fatalf("projects.create: %+v", env.Error)
	}
	var proj map[string]any
	_ = json.Unmarshal(env.Data, &proj)
	projID, _ := proj["id"].(string)
	env = call(t, handler, "frameworks.generate", map[string]any{
		"projectId": projID, "frameworkId": createdID, "facts": map[string]any{},
	})
	if env.OK || env.Error == nil || env.Error.Code != "ERR_INVALID_ARGUMENT" {
		t.Fatalf("missing facts must be rejected first: %+v", env.Error)
	}
	// 事实齐全但 AI 未初始化 → ERR_UNSUPPORTED，不落任何稿件
	env = call(t, handler, "frameworks.generate", map[string]any{
		"projectId": projID, "frameworkId": createdID,
		"facts": map[string]any{"case": "真实案例", "numbers": "10 次"},
	})
	if env.OK || env.Error == nil || env.Error.Code != "ERR_UNSUPPORTED" {
		t.Fatalf("generate without AI must be unsupported: %+v", env.Error)
	}

	// 更新：改名后读回
	env = call(t, handler, "frameworks.update", map[string]any{"id": createdID, "name": "改名框架"})
	if !env.OK {
		t.Fatalf("frameworks.update: %+v", env.Error)
	}
	var updated map[string]any
	_ = json.Unmarshal(env.Data, &updated)
	if updated["name"] != "改名框架" {
		t.Fatalf("update name: %v", updated["name"])
	}
}

func TestNormalizePctAndCategory(t *testing.T) {
	got := normalizePct([]int{10, 10, 10})
	sum := 0
	for _, v := range got {
		sum += v
	}
	if sum != 100 || len(got) != 3 {
		t.Fatalf("normalizePct: %v", got)
	}
	got = normalizePct([]int{200, 1})
	if got[0] > 60 || got[1] < 5 {
		t.Fatalf("clamp: %v", got)
	}
	if categoryOfReference("wechat", "随便") != "long_article" {
		t.Fatal("wechat category")
	}
	if categoryOfReference("douyin", "门店老板三点清单") != "store_local" {
		t.Fatal("store priority")
	}
	if categoryOfReference("douyin", "无关文本") != "case_demo" {
		t.Fatal("default category")
	}
}
