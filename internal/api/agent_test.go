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

func scriptResponseJSON(title, spoken string) string {
	b, _ := json.Marshal(map[string]any{
		"title": title, "language": "zh", "targetPace": 240,
		"shots": []map[string]any{
			{"stage": "hook", "durationSec": 2.0, "visual": "双手松手让装饰球稳稳立在玄关地面", "spoken": spoken, "subtitle": "玄关松手实测", "proofNote": "松手站立特写", "actionSec": 0.5, "factKeys": []string{"size"}},
			{"stage": "proof", "durationSec": 5.0, "visual": "拿卷尺贴近球体实测四十厘米并展示底座", "spoken": "实测四十厘米，放门口很稳，气泵不含需自备", "proofNote": "卷尺与底座近景", "actionSec": 1.0, "factKeys": []string{"size", "excluded"}},
		},
	})
	return string(b)
}

func TestAgentExtractFactsParallelSourcingAndAutoSelfRepairScript(t *testing.T) {
	longGreeting := "哈喽大家好，姐妹们，家人们，今天给大家分享一个我最近每天都在用的玄关布置小方法，" +
		"不用爬上爬下也不用买很多装饰，直接放在门口就能看到很舒服的节日气氛，" +
		"而且朋友来家里第一眼就会问链接，真的特别适合周末想快速布置又怕麻烦的家庭用户，" +
		"我把它放在鞋柜旁边、换鞋凳旁边和客厅角落都很协调，下面直接看实测效果。"
	var scriptCalls atomic.Int32
	fake := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		raw, _ := io.ReadAll(r.Body)
		body := string(raw)
		var content string
		switch {
		case strings.Contains(body, "详情文案原文"):
			b, _ := json.Marshal(map[string]any{
				"productName":  "40cm 圣诞装饰球",
				"market":       "美国 / 英语",
				"audienceNote": "周末布置玄关与客厅的家庭用户",
				"facts": []map[string]any{
					{"field": "size", "value": "直径 40cm", "status": "confirmed", "source": "详情页"},
					{"field": "excluded", "value": "气泵不包含", "status": "supplier", "source": "包装说明"},
				},
				"unknownGaps": []string{"户外抗风等级"},
			})
			content = string(b)
		case strings.Contains(body, `\"references\":`):
			var req struct {
				Messages []struct {
					Content string `json:"content"`
				} `json:"messages"`
			}
			_ = json.Unmarshal(raw, &req)
			var payload struct {
				References []struct {
					ID string `json:"id"`
				} `json:"references"`
			}
			_ = json.Unmarshal([]byte(strings.Split(req.Messages[1].Content, "\n\n")[0]), &payload)
			results := []map[string]any{}
			for _, ref := range payload.References {
				results = append(results, map[string]any{
					"id": ref.ID, "shellStatus": "shootable", "matchScore": 92, "reason": "实拍清晰",
				})
			}
			b, _ := json.Marshal(map[string]any{"results": results})
			content = string(b)
		case strings.Contains(body, "hasVideo"):
			b, _ := json.Marshal(map[string]any{
				"summary": "前3秒松手稳立留人", "angle": "场景拓展", "format": "产品实测",
				"shellStatus": "shootable", "shellReason": "可拍",
				"hookSix": map[string]any{
					"forWho": "家庭用户", "firstFrame": "松手立住", "whyStay": "反常识",
					"curiosity": "为何不滚", "payoff": "展示底座", "valueLink": "拓展玄关场景",
				},
				"progression":       []map[string]any{{"stage": "hook", "timeHint": "0-3s", "visualMove": "松手", "copyMove": "反问", "proofMove": "特写"}},
				"commentPainPoints": []string{"气泵是否赠送"},
				"migration":         map[string]any{"borrowLayer": "structure", "adaptationNotes": "换自家实测", "factWarnings": []string{"标明不含气泵"}},
			})
			content = string(b)
		case strings.Contains(body, "质检修订师"):
			content = scriptResponseJSON("40cm 圣诞球玄关实测", "哈喽姐妹们，"+longGreeting)
		default:
			callNum := scriptCalls.Add(1)
			if callNum == 1 {
				// Long spoken text + natural greetings in a 2s shot must pass with ZERO repair.
				content = scriptResponseJSON("长口播问候也能直接通过", "哈喽大家好，"+longGreeting)
			} else {
				// Second run intentionally breaks guardrails: hype word + excluded accessory without notice.
				content = scriptResponseJSON("含违规词初稿", "哈喽大家好，全网第一好用，还送气泵")
			}
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{
			"choices": []any{map[string]any{"message": map[string]string{"content": content}}},
		})
	}))
	defer fake.Close()

	h, _ := newTestServer(t)
	setupDirectorFixtureModel(t, h, fake.URL)

	// 1. One-paste AI fact extraction (never self-upgrades to confirmed)
	inbox0 := mustData(t, call(t, h, "agent.inbox"))
	proof := inbox0["analysisTarget"].(map[string]any)["proof"].(string)

	ext := mustData(t, call(t, h, "agent.extractFacts", map[string]any{
		"destination": proof,
		"rawText":     "详情文案原文：40cm 圣诞装饰球，单个装，气泵不包含，PVC 材质。",
		"platform":    "tiktok",
	}))
	detail := ext["detail"].(map[string]any)
	prodID := detail["product"].(map[string]any)["id"].(string)
	for _, rawF := range detail["facts"].([]any) {
		fm := rawF.(map[string]any)
		if fm["status"] == "confirmed" {
			t.Fatalf("AI extraction must not silently mark fact confirmed: %+v", fm)
		}
	}

	// 2. Add 2 pending competitor references -> run autonomous morning sourcing pipeline (parallel breakdown!)
	mustData(t, call(t, h, "playbook.addReference", map[string]any{
		"productId": prodID, "tier": "competitor", "title": "竞品A实拍", "transcript": "先看玄关松手立球效果",
	}))
	mustData(t, call(t, h, "playbook.addReference", map[string]any{
		"productId": prodID, "tier": "competitor", "title": "竞品B对比", "transcript": "四十厘米和门框实测比例",
	}))
	srcRes := mustData(t, call(t, h, "agent.runSourcing", prodID, map[string]any{"destination": proof, "maxBreakdown": 4}))
	if srcRes["screened"].(float64) != 2 || srcRes["brokenDown"].(float64) != 2 {
		t.Fatalf("expected 2 screened & 2 brokenDown concurrently: %+v", srcRes)
	}

	// 3a. Long greeting script passes with 0 blockers and 0 repair rounds.
	auto1 := mustData(t, call(t, h, "agent.runAutoScript", prodID, map[string]any{
		"destination": proof, "structureType": "A_fast_proof", "hookCategory": "visual_contrast",
	}))
	if auto1["repairRounds"].(float64) != 0 {
		t.Fatalf("long greeting script must not trigger repair: %+v", auto1)
	}
	sc1 := auto1["script"].(map[string]any)
	if sc1["audit"].(map[string]any)["passed"] != true || sc1["status"] != "ready" {
		t.Fatalf("long greeting script must pass cleanly: %+v", sc1)
	}
	if sc1["saveState"] != "draft" {
		t.Fatalf("AI script must default to draft saveState: %+v", sc1)
	}

	// 3b. Hype word + excluded missing notice triggers automatic repair (1 round) and final pass.
	auto2 := mustData(t, call(t, h, "agent.runAutoScript", prodID, map[string]any{"destination": proof}))
	if auto2["repairRounds"].(float64) != 1 {
		t.Fatalf("expected 1 automatic repair round, got %+v", auto2)
	}
	sc2 := auto2["script"].(map[string]any)
	if sc2["audit"].(map[string]any)["passed"] != true || sc2["status"] != "ready" {
		t.Fatalf("expected self-repaired script to pass audit & be ready: %+v", sc2)
	}

	// 4. Decision Inbox aggregates candidates, drafts and all four queue shapes.
	inbox := mustData(t, call(t, h, "agent.inbox", map[string]any{"productId": prodID}))
	if len(inbox["toApproveRefs"].([]any)) != 2 || len(inbox["toFinalizeScripts"].([]any)) != 2 {
		t.Fatalf("unexpected inbox queues: refs=%d scripts=%d", len(inbox["toApproveRefs"].([]any)), len(inbox["toFinalizeScripts"].([]any)))
	}
	if len(inbox["topCandidates"].([]any)) != 2 || len(inbox["draftScripts"].([]any)) != 2 {
		t.Fatalf("topCandidates/draftScripts missing: %+v", inbox)
	}
	if _, ok := inbox["crossMigrations"]; !ok {
		t.Fatal("inbox missing crossMigrations queue")
	}
	if _, ok := inbox["hotDirs"]; !ok {
		t.Fatal("inbox missing hotDirs status")
	}
}
