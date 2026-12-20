package api

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
)

func TestPlaybookProductFactsMatrixAndPromoteFlow(t *testing.T) {
	h, _ := newTestServer(t)

	// Create product
	created := mustData(t, call(t, h, "playbook.createProduct", map[string]any{
		"name":           "40cm 充气圣诞装饰球",
		"code":           "SKU-40",
		"market":         "美国 / 英语",
		"platform":       "tiktok",
		"audienceNote":   "周末布置门厅与客厅的家庭用户",
		"allowedFormats": []string{"产品实测", "对比实验"},
		"blockedFormats": []string{"明星背书"},
	}))
	prod := created["product"].(map[string]any)
	prodID := prod["id"].(string)
	if prod["factRevision"].(float64) != 1 {
		t.Fatalf("initial revision = %v, want 1", prod["factRevision"])
	}

	// Save major fact (size) -> bumps revision to 2
	factRes := mustData(t, call(t, h, "playbook.saveFact", prodID, map[string]any{
		"field": "size", "value": "直径 40cm", "status": "confirmed", "source": "实测", "expectedRevision": 1,
	}))
	chg := factRes["change"].(map[string]any)
	if chg["impact"].(float64) != 1 || chg["revision"].(float64) != 2 {
		t.Fatalf("unexpected fact change: %+v", chg)
	}

	// Save second fact (excluded accessory) -> bumps revision to 3
	mustData(t, call(t, h, "playbook.saveFact", prodID, map[string]any{
		"field": "excluded", "value": "气泵不包含", "status": "confirmed", "source": "包装清点", "expectedRevision": 2,
	}))

	// Create a clean P1 idea tied to size + excluded
	detail := mustData(t, call(t, h, "playbook.saveIdea", prodID, map[string]any{
		"idea": map[string]any{
			"audience":     "周末布置门厅的家庭主妇",
			"scene":        "树枝挂满后玄关还空着",
			"need":         "快速增加多空间节日氛围",
			"motive":       "不止能挂树，也能直接立在地面",
			"sellingPoint": "40cm 可悬挂可站立",
			"angle":        "使用方式拓展",
			"hookType":     "认知冲突",
			"firstFrame":   "松手让装饰球稳稳立在玄关地面",
			"stayReason":   "大家以为装饰球只能挂树",
			"curiosity":    "为什么放地上不会滚走",
			"payoff":       "展示底部平衡与顶部挂环",
			"proof":        "一镜到底实拍摆放和尺寸对比",
			"format":       "产品实测",
			"cta":          "点左下角看 40cm 现货",
			"difficulty":   "低",
			"testGoal":     "验证场景拓展角度点击率",
			"risk":         "气泵入镜必须标注不包含",
			"factKeys":     []string{"size", "excluded"},
		},
		"scores": map[string]any{"audience": 2, "hook": 2, "proof": 2, "purchase": 1, "feasibility": 2},
	}))
	ideas := detail["ideas"].([]any)
	if len(ideas) != 1 {
		t.Fatalf("expected 1 idea, got %d", len(ideas))
	}
	firstIdea := ideas[0].(map[string]any)
	ideaID := firstIdea["id"].(string)
	verdict := firstIdea["verdict"].(map[string]any)
	if verdict["priority"] != "P1" || verdict["total"].(float64) != 9 {
		t.Fatalf("expected P1 (9), got %+v", verdict)
	}

	// Update size fact again -> major revision 4 must flag the idea as stale!
	factRes2 := mustData(t, call(t, h, "playbook.saveFact", prodID, map[string]any{
		"field": "size", "value": "直径 42cm（批次更新）", "status": "confirmed", "source": "新批次复测", "expectedRevision": 3,
	}))
	detail2 := factRes2["detail"].(map[string]any)
	if detail2["product"].(map[string]any)["staleCount"].(float64) != 1 {
		t.Fatalf("expected staleCount=1 after major fact change, got %+v", detail2["product"])
	}
	affected := detail2["ideas"].([]any)[0].(map[string]any)["affectedBy"].([]any)
	if len(affected) != 1 {
		t.Fatalf("expected 1 affected change, got %+v", affected)
	}

	// Promote idea to a real director project
	promoted := mustData(t, call(t, h, "playbook.promoteIdea", prodID, ideaID))
	project := promoted["project"].(map[string]any)
	if project["id"] == "" || !strings.Contains(project["title"].(string), "C01") {
		t.Fatalf("unexpected promoted project: %+v", project)
	}
	if summary := mustData(t, call(t, h, "playbook.summary")); summary["products"].(float64) != 1 || summary["ideas"].(float64) != 1 {
		t.Fatalf("unexpected summary: %+v", summary)
	}
}

func TestPlaybookGenerateMatrixRequiresConfirmedDestination(t *testing.T) {
	var called atomic.Bool
	fake := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		called.Store(true)
		raw, _ := io.ReadAll(r.Body)
		if !strings.Contains(string(raw), "直径 40cm") {
			t.Error("model request missing product facts")
		}
		reply, _ := json.Marshal(map[string]any{
			"ideas": []map[string]any{
				{
					"audience": "门厅装饰家庭", "scene": "玄关空白", "need": "快速出氛围",
					"motive": "可立可挂", "sellingPoint": "40cm 独立站立", "angle": "场景拓展",
					"hookType": "结果前置", "firstFrame": "松手立在玄关", "stayReason": "打破挂树印象",
					"curiosity": "会不会倒", "payoff": "展示底座与挂环", "proof": "实拍松手",
					"format": "产品实测", "cta": "看详情", "difficulty": "低",
					"testGoal": "测3秒留存", "risk": "标注不含气泵", "factKeys": []string{"size"},
					"scores": map[string]any{"audience": 2, "hook": 2, "proof": 2, "purchase": 1, "feasibility": 2},
				},
			},
		})
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{
			"choices": []any{map[string]any{"message": map[string]string{"content": string(reply)}}},
		})
	}))
	defer fake.Close()

	h, _ := newTestServer(t)
	setupDirectorFixtureModel(t, h, fake.URL)

	created := mustData(t, call(t, h, "playbook.createProduct", map[string]any{"name": "圣诞装饰球"}))
	prodID := created["product"].(map[string]any)["id"].(string)
	proof := created["analysisTarget"].(map[string]any)["proof"].(string)

	// Without reliable fact -> rejected before calling model
	if env := call(t, h, "playbook.generateMatrix", prodID, map[string]any{"destination": proof}); env.OK || called.Load() {
		t.Fatal("must reject generation when no reliable facts exist")
	}

	// Add confirmed fact
	mustData(t, call(t, h, "playbook.saveFact", prodID, map[string]any{
		"field": "size", "value": "直径 40cm", "status": "confirmed", "expectedRevision": 1,
	}))

	// Wrong destination proof -> rejected before calling model
	if env := call(t, h, "playbook.generateMatrix", prodID, map[string]any{"destination": "wrong-proof"}); env.OK || called.Load() {
		t.Fatal("must reject generation with unconfirmed destination")
	}

	// Valid destination proof -> calls model and persists validated candidate
	gen := mustData(t, call(t, h, "playbook.generateMatrix", prodID, map[string]any{"destination": proof, "count": 6}))
	if !called.Load() || gen["created"].(float64) != 1 {
		t.Fatalf("unexpected generation result: %+v", gen)
	}
}
