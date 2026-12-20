package api

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestPlaybookDailySourcingBreakdownScriptsAndHookFork(t *testing.T) {
	fake := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		raw, _ := io.ReadAll(r.Body)
		body := string(raw)
		var content string
		switch {
		case strings.Contains(body, "references"):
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
			refID := ""
			if len(payload.References) > 0 {
				refID = payload.References[0].ID
			}
			b, _ := json.Marshal(map[string]any{
				"results": []map[string]any{
					{"id": refID, "shellStatus": "shootable", "matchScore": 91, "reason": "桌面实拍结构清晰"},
				},
			})
			content = string(b)
		case strings.Contains(body, "hasVideo"):
			// Confirm multimodal attachment was transmitted
			if !strings.Contains(body, "video/mp4") {
				t.Error("expected inline video/mp4 multimodal attachment")
			}
			b, _ := json.Marshal(map[string]any{
				"summary": "前 3 秒松手稳立制造视觉异常，随后实拍尺寸对比",
				"angle":   "使用方式拓展", "format": "产品实测",
				"shellStatus": "shootable", "shellReason": "玄关与桌面均可复刻",
				"hookSix": map[string]any{
					"forWho": "周末布置玄关的家庭用户", "firstFrame": "松手球稳稳停在地板上",
					"whyStay": "打破圣诞球只能挂树的印象", "curiosity": "怎么不滚走",
					"payoff": "展示底部平衡结构", "valueLink": "拓展客厅与玄关摆放场景",
				},
				"progression": []map[string]any{
					{"stage": "hook", "timeHint": "0-3s", "visualMove": "松手稳立", "copyMove": "反常识开场", "proofMove": "一镜不切"},
				},
				"commentPainPoints": []string{"担心气泵不送"},
				"migration": map[string]any{
					"borrowLayer": "structure", "adaptationNotes": "换用 40cm 实测",
					"factWarnings": []string{"画面出现气泵需标注不包含"},
				},
			})
			content = string(b)
		case strings.Contains(body, "motherScript"):
			b, _ := json.Marshal(map[string]any{
				"variants": []map[string]any{
					{
						"titleSuffix": "视觉异常版", "testVariable": "首帧松手反差",
						"hookShot": map[string]any{
							"stage": "hook", "durationSec": 3.0, "visual": "单手松开让球停在门垫中央",
							"spoken": "圣诞球不用挂树上", "subtitle": "直接站地上", "proofNote": "一镜松手", "actionSec": 0.5, "factKeys": []string{"size"},
						},
					},
					{
						"titleSuffix": "痛点共鸣版", "testVariable": "树枝挂满痛点",
						"hookShot": map[string]any{
							"stage": "hook", "durationSec": 3.0, "visual": "镜头从挂满的树枝摇向空玄关",
							"spoken": "圣诞树挂满了玄关还是空", "subtitle": "门口怎么搭", "proofNote": "空间反差", "actionSec": 0.5, "factKeys": []string{"size"},
						},
					},
				},
			})
			content = string(b)
		default:
			b, _ := json.Marshal(map[string]any{
				"title": "40cm 圣诞球玄关实测母片", "language": "zh", "targetPace": 240,
				"audience": "玄关布置用户", "motive": "多场景摆放", "sellingPoint": "40cm 可立可挂",
				"testVariable": "基础母片", "cta": "看 40cm 现货", "complianceNote": "气泵不包含",
				"shots": []map[string]any{
					{"stage": "hook", "durationSec": 3.5, "visual": "松手球稳稳立住", "spoken": "圣诞球不一定非挂树上", "subtitle": "可独立站立", "proofNote": "松手实拍", "actionSec": 0.5, "factKeys": []string{"size"}},
					{"stage": "proof", "durationSec": 5.0, "visual": "卷尺实测 40cm 并挂上门框", "spoken": "实测四十厘米，可挂可立，气泵需自备", "subtitle": "40cm｜不含气泵", "proofNote": "卷尺实测", "actionSec": 1.0, "factKeys": []string{"size"}},
				},
			})
			content = string(b)
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{
			"choices": []any{map[string]any{"message": map[string]string{"content": content}}},
		})
	}))
	defer fake.Close()

	h, _ := newTestServer(t)
	setupDirectorFixtureModel(t, h, fake.URL)

	// 1. Setup product + fact
	created := mustData(t, call(t, h, "playbook.createProduct", map[string]any{"name": "40cm 装饰球", "platform": "tiktok"}))
	prodID := created["product"].(map[string]any)["id"].(string)
	proof := created["analysisTarget"].(map[string]any)["proof"].(string)
	mustData(t, call(t, h, "playbook.saveFact", prodID, map[string]any{
		"field": "size", "value": "直径 40cm", "status": "confirmed", "expectedRevision": 1,
	}))

	// 2. Import competitor CSV + add reference with local mp4 file
	csvRes := mustData(t, call(t, h, "playbook.importReferencesCSV", map[string]any{
		"productId": prodID, "tier": "competitor", "platform": "tiktok",
		"csvText": "标题,作者,播放,点赞,逐字稿\n竞品玄关装饰球,竞品A,120000,8600,先看门口摆放效果",
	}))
	if csvRes["imported"].(float64) != 1 {
		t.Fatalf("csv imported = %v", csvRes)
	}

	// 3. AI screen references against L0 shell blacklist
	screenRes := mustData(t, call(t, h, "playbook.aiScreenReferences", prodID, map[string]any{"destination": proof}))
	if screenRes["updated"].(float64) != 1 {
		t.Fatalf("screen updated = %v", screenRes)
	}

	// 4. Add cross-category reference with local mp4 -> multimodal AI breakdown
	vidPath := filepath.Join(t.TempDir(), "sample.mp4")
	_ = os.WriteFile(vidPath, []byte("synthetic-mp4-data"), 0o644)
	ref := mustData(t, call(t, h, "playbook.addReference", map[string]any{
		"productId": prodID, "tier": "cross_category", "title": "玄关松手演示参考",
		"localMediaPath": vidPath, "transcript": "别再只挂树上了", "commentsText": "气泵送吗",
	}))
	refID := ref["id"].(string)
	bd := mustData(t, call(t, h, "playbook.aiBreakdownReference", refID, map[string]any{"destination": proof, "productId": prodID}))
	if bd["breakdown"] == nil || bd["shellStatus"] != "shootable" {
		t.Fatalf("unexpected breakdown response: %+v", bd)
	}

	// 5. AI generate full shot script with spoken duration budget validation
	mother := mustData(t, call(t, h, "playbook.aiGenerateScript", prodID, map[string]any{
		"destination": proof, "referenceId": refID, "language": "zh",
	}))
	motherID := mother["id"].(string)
	audit := mother["audit"].(map[string]any)
	if audit["passed"] != true {
		t.Fatalf("expected clean duration audit, got %+v", audit)
	}

	// 6. Fork 2 controlled-variable hook variants (body locked!)
	forked := mustData(t, call(t, h, "playbook.aiForkHookVariants", motherID, map[string]any{
		"destination": proof, "count": 2,
	}))
	variants := forked["created"].([]any)
	if len(variants) != 2 {
		t.Fatalf("expected 2 variants, got %d", len(variants))
	}
	v1 := variants[0].(map[string]any)
	if v1["parentScriptId"] != motherID || v1["code"] != "S01-V1" {
		t.Fatalf("unexpected variant genealogy: %+v", v1)
	}
	v1Shots := v1["script"].(map[string]any)["shots"].([]any)
	mShots := mother["script"].(map[string]any)["shots"].([]any)
	if v1Shots[1].(map[string]any)["spoken"] != mShots[1].(map[string]any)["spoken"] {
		t.Fatal("controlled variable violated: shot 2 body changed during hook fork")
	}

	// 7. Sync script to a real Director Project for shooting/teleprompter handoff
	synced := mustData(t, call(t, h, "playbook.syncScriptToProject", motherID))
	if synced["project"].(map[string]any)["id"] == "" {
		t.Fatalf("expected synced project id: %+v", synced)
	}
}
