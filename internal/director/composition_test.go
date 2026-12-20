package director

import (
	"strings"
	"testing"
)

func TestCompositionRequiresCompleteOriginalResults(t *testing.T) {
	in := WritingInput{
		Title: "怎样比较两段录音", Goal: "只改变收音距离",
		Direction: &Direction{Question: "环境不变能听到什么", NeedsOwn: "提供两次试听"},
		Beats: []WritingBeat{
			{Purpose: "提问", References: []string{"不能直接把这句完整对标文案写入我的主稿"}},
			{Purpose: "比较", Facts: []string{"同一间屋子录了两次"}},
		},
	}
	_, body, err := in.Request("draft")
	if err != nil || !strings.Contains(body, "提供两次试听") || !strings.Contains(body, "ownFacts") || !strings.Contains(body, "referenceOnly") {
		t.Fatal(body, err)
	}
	good := `{"versions":[{"label":"试听对比","paragraphs":["先听两段声音。","这两段是在同一间屋子录的。"]}]}`
	got, err := in.ReadComposition("draft", "```json\n"+good+"\n```")
	if err != nil || len(got.Versions) != 1 {
		t.Fatal(got, err)
	}
	for _, raw := range []string{"", good + good, `{"versions":[{"label":"空稿","paragraphs":[]}]}`,
		strings.Replace(good, "先听两段声音。", in.Beats[0].References[0], 1)} {
		if _, err := in.ReadComposition("draft", raw); err == nil {
			t.Fatalf("accepted %s", raw)
		}
	}
	if _, err := in.ReadComposition("variants", good); err == nil {
		t.Fatal("single rewrite returned as three")
	}
	if _, err := in.ReadComposition("openings", `{"openings":["句子一","句子二","句子二"]}`); err == nil {
		t.Fatal("duplicate hook")
	}
	if _, err := in.ReadComposition("openings", `{"openings":["听第一遍。","你听出了什么？","手机先别动。"]}`); err != nil {
		t.Fatal(err)
	}
	if _, _, err := (WritingInput{}).Request("draft"); err == nil {
		t.Fatal("draft without a structure")
	}
}

func TestAuthorNotesAreOptionalDraftInputOnly(t *testing.T) {
	input := WritingInput{AuthorNotes: "我记录了两次测试", Beats: []WritingBeat{{Purpose: "提问"}}}
	if _, body, err := input.Request("draft"); err != nil || !strings.Contains(body, input.AuthorNotes) {
		t.Fatal(body, err)
	}
	if _, _, err := input.Request("openings"); err == nil {
		t.Fatal("author notes leaked to a separate action")
	}
	input.AuthorNotes = strings.Repeat("字", 801)
	if _, _, err := input.Request("draft"); err == nil {
		t.Fatal("oversized author notes")
	}
}

func TestParagraphReviewHonorsOrderAndUntouchedText(t *testing.T) {
	in := WritingInput{Script: SplitScript("第一段\r\n \n第二段\n")}
	raw := `{"audit":{"value":"主题明确","resonance":"从场景进入","rhythm":"减少并列句","edits":[{"index":1,"action":"keep","reason":"点题","text":"应当忽略"},{"index":2,"action":"fill","text":"【待填：两次录音距离】","reason":"缺少距离","after":"再听一遍。"}]}}`
	got, err := in.ReadComposition("audit", raw)
	if err != nil || got.Audit.Edits[0].Text != "第一段" || got.Audit.Edits[1].After != "再听一遍。" {
		t.Fatal(got, err)
	}
	for _, invalid := range []string{strings.Replace(raw, `"index":2`, `"index":1`, 1), strings.Replace(raw, "待填", "确定", 1), strings.Replace(raw, "keep", "delete", 1)} {
		if _, err := in.ReadComposition("audit", invalid); err == nil {
			t.Fatal("incorrect edit accepted")
		}
	}
}

func TestFollowUpsRequireThreeDistinctTitles(t *testing.T) {
	raw := `{"topics":[{"title":"距离","angle":"换位置","hook":"先别换设备。"},{"title":"房间","angle":"听混响","hook":"空屋有多响？"},{"title":"噪声","angle":"找来源","hook":"先关风扇。"}]}`
	var in WritingInput
	if _, _, err := in.Request("sequel"); err == nil {
		t.Fatal("no metrics")
	}
	in.Performance = &Performance{Platform: "channels", Metrics: map[string]float64{"views": 0}}
	if _, _, err := in.Request("sequel"); err != nil {
		t.Fatal(err)
	}
	if _, err := in.ReadComposition("sequel", raw); err != nil {
		t.Fatal(err)
	}
	if _, err := in.ReadComposition("sequel", strings.Replace(raw, "噪声", "房间", 1)); err == nil {
		t.Fatal("duplicate topics accepted")
	}
}
