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

func TestPlaybookReviewPublishMetricsRetroAndMotherPromotion(t *testing.T) {
	fake := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		raw, _ := io.ReadAll(r.Body)
		body := string(raw)
		var content string
		if strings.Contains(body, "cutVersion") {
			if !strings.Contains(body, "video/mp4") {
				t.Error("expected inline video/mp4 attachment in AI video review")
			}
			b, _ := json.Marshal(map[string]any{
				"verdict":     "changes_requested",
				"summary":     "前 3 秒钩子到位，但第 6 秒气泵入镜漏标不含配件",
				"hookCheck":   "首帧松手稳立清晰无废话",
				"factCheck":   "00:06 出现气泵未打字标注不含",
				"pacingCheck": "节奏紧凑",
				"items": []map[string]any{
					{"timecode": "00:06", "severity": "blocker", "category": "fact", "issue": "气泵入镜未提示不包含", "fix": "在 00:06–00:09 右上角加「气泵不包含」花字"},
				},
			})
			content = string(b)
		} else {
			b, _ := json.Marshal(map[string]any{
				"performanceSummary": "3 秒留存 46%，完播率 24%，评论互动活跃",
				"problemLocation":    "表现成立",
				"supportingEvidence": []string{"3 秒留存高于 35% 基线", "完播率高于 20% 基线"},
				"uncertainties":      []string{"样本周期偏短待继续观察"},
				"nextTestHypothesis": "锁死中后段实测，裂变 3 版不同前 3 秒视觉反差钩子",
				"actions":            []map[string]any{{"decision": "keep_scale", "target": "S01", "reason": "晋升为自营起量母片并放大"}},
				"factFollowUps":      []string{"在商品档案补充实测充气耗时"},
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

	// 1. Create product + script
	prodRes := mustData(t, call(t, h, "playbook.createProduct", map[string]any{"name": "40cm 圣诞装饰球", "platform": "tiktok"}))
	prodID := prodRes["product"].(map[string]any)["id"].(string)
	proof := prodRes["analysisTarget"].(map[string]any)["proof"].(string)

	sc := mustData(t, call(t, h, "playbook.saveScript", prodID, map[string]any{
		"status": "ready",
		"script": map[string]any{
			"title": "40cm 玄关实测母片", "language": "zh", "targetPace": 240,
			"shots": []map[string]any{
				{"stage": "hook", "durationSec": 3, "visual": "松手立球", "spoken": "圣诞球不用挂树", "proofNote": "松手静止", "actionSec": 0.5},
				{"stage": "proof", "durationSec": 5, "visual": "卷尺实测 40cm", "spoken": "实测四十厘米，气泵不包含", "proofNote": "卷尺特写", "actionSec": 1.0},
			},
		},
	}))
	scriptID := sc["id"].(string)

	// 2. Submit V1 cut mp4 -> run multimodal AI review -> verify blocker forces changes_requested
	vid := filepath.Join(t.TempDir(), "cut-v1.mp4")
	_ = os.WriteFile(vid, []byte("synthetic-cut-bytes"), 0o644)
	rev := mustData(t, call(t, h, "playbook.createReview", scriptID, map[string]any{
		"videoPath": vid, "cutNotes": "初剪 V1",
	}))
	revID := rev["id"].(string)

	aiRev := mustData(t, call(t, h, "playbook.aiRunReview", revID, map[string]any{"destination": proof}))
	if aiRev["verdict"] != "changes_requested" || !strings.Contains(aiRev["handbackText"].(string), "00:06") {
		t.Fatalf("unexpected AI review: %+v", aiRev)
	}

	// 3. Approve after editor fixes -> script status becomes approved
	decided := mustData(t, call(t, h, "playbook.decideReview", revID, map[string]any{
		"verdict": "approved", "manualNotes": "V2 已补全不含气泵花字",
	}))
	if decided["verdict"] != "approved" {
		t.Fatalf("expected approved review, got %+v", decided)
	}

	// 4. Bind publication -> import content performance CSV -> verify mother_ready diagnosis
	pub := mustData(t, call(t, h, "playbook.bindPublication", scriptID, map[string]any{
		"platform": "tiktok", "platformItemId": "7499999999999999",
		"publishedUrl": "https://www.tiktok.com/@shop/video/7499999999999999",
	}))
	pubID := pub["id"].(string)

	csvRes := mustData(t, call(t, h, "playbook.importMetricsCSV", map[string]any{
		"productId": prodID,
		"csvText":   "脚本编号,播放,点赞,评论,3秒留存,完播率,点击率\nS01,42000,2800,310,46.0,24.0,3.1",
	}))
	if csvRes["updated"].(float64) != 1 {
		t.Fatalf("expected 1 metric row updated: %+v", csvRes)
	}

	// 5. Run AI funnel retrospective -> promote winning script into own_mother sourcing pool
	retro := mustData(t, call(t, h, "playbook.aiAnalyzePublication", pubID, map[string]any{"destination": proof}))
	diag := retro["diagnosis"].(map[string]any)
	if diag["stage"] != "mother_ready" || retro["retro"] == nil {
		t.Fatalf("expected mother_ready + retro report: %+v", retro)
	}

	promoted := mustData(t, call(t, h, "playbook.promoteMother", pubID))
	ref := promoted["reference"].(map[string]any)
	if ref["tier"] != "own_mother" || promoted["publication"].(map[string]any)["status"] != "promoted_mother" {
		t.Fatalf("unexpected mother promotion: %+v", promoted)
	}
}
