package playbook

import (
	"strings"
	"testing"
)

func f64(v float64) *float64 { return &v }
func i64(v int64) *int64     { return &v }

func TestReadVideoReviewAndHandback(t *testing.T) {
	raw := `{"verdict":"approved","summary":"画面清晰但缺少不含气泵提示","hookCheck":"前3秒松手稳立清晰","factCheck":"第8秒气泵入镜漏标不含","pacingCheck":"节奏紧凑","items":[{"timecode":"00:08","severity":"blocker","category":"fact","issue":"画面出现气泵未标注不包含","fix":"在 00:08–00:11 右上角加白色花字「气泵不包含」"}]}`
	rep, err := ReadVideoReview(raw)
	if err != nil {
		t.Fatalf("ReadVideoReview: %v", err)
	}
	// A blocker item must automatically override verdict to changes_requested.
	if rep.Verdict != "changes_requested" {
		t.Fatalf("expected blocker to force changes_requested, got %s", rep.Verdict)
	}
	text := RenderReviewHandback("S01", "40cm 圣诞球", "V1", rep)
	if !strings.Contains(text, "[00:08][blocker]") || !strings.Contains(text, "气泵不包含") {
		t.Fatalf("unexpected handback text: %s", text)
	}
}

func TestClassifyFunnelAndReadRetro(t *testing.T) {
	if d := ClassifyFunnel(PubMetrics{Views: i64(12000), Hold3sRate: f64(48), CompletionRate: f64(26)}); d.Stage != "mother_ready" {
		t.Fatalf("strong hold+completion should be mother_ready: %+v", d)
	}
	if d := ClassifyFunnel(PubMetrics{Views: i64(120)}); d.Stage != "small_sample" {
		t.Fatalf("120 views should be small_sample: %+v", d)
	}
	if d := ClassifyFunnel(PubMetrics{Views: i64(5000), Hold3sRate: f64(24.5)}); d.Stage != "hook_fix" {
		t.Fatalf("low 3s hold should be hook_fix: %+v", d)
	}
	if d := ClassifyFunnel(PubMetrics{Views: i64(5000), Hold3sRate: f64(38), CompletionRate: f64(12)}); d.Stage != "proof_fix" {
		t.Fatalf("low completion should be proof_fix: %+v", d)
	}

	retro, err := ReadRetroReport(`{"performanceSummary":"3秒留存48%，完播26%，评论追问底座结构","problemLocation":"表现成立","supportingEvidence":["3秒留存高于基线"],"uncertainties":["样本周期偏短"],"nextTestHypothesis":"锁死中后段，裂变3版不同前3秒视觉反差钩子","actions":[{"decision":"keep_scale","target":"S01","reason":"留存与互动均高于同组"}],"factFollowUps":["补充评论区高频提问的充气时间实测"]}`)
	if err != nil || len(retro.Actions) != 1 || retro.Actions[0].Decision != "keep_scale" {
		t.Fatalf("unexpected retro: %+v err=%v", retro, err)
	}
}
