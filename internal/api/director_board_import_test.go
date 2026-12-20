package api

import "testing"

func TestDirectorConfirmationSurvivesIdenticalImportOnly(t *testing.T) {
	h, _ := newTestServer(t)
	id := createProjectViaAPI(t, h, "重复导入同一段字幕")["id"].(string)
	d := directorFixture()
	directorSaveFixture(t, h, id, &d, "approveStructure")
	v := boardCall(t, h, id, directorBoardView{}, "", "")
	ref := d.References[0]
	v = selectDirectorTestText(t, h, id, v, ref)
	if !v.AnalysisNeedsSetup || v.AnalysisHint == "" || v.AnalysisTarget != nil {
		t.Fatalf("missing model setup guidance: %s", v.AnalysisHint)
	}
	v = boardCall(t, h, id, v, "organize", "")
	v = boardCall(t, h, id, v, "confirm", "")
	ref.URL += "?utm_source=duplicate"
	same := selectDirectorTestText(t, h, id, v, ref)
	if same.State != "confirmed" || same.Revision != v.Revision || same.Beats[1].Status != "已确认" ||
		len(same.Beats[1].Evidence) != 1 || len(same.Beats[1].PatternEvidence) != 0 {
		t.Fatalf("unchanged text lost approval or repeated its citation: %+v", same)
	}
	ref.Text += "这里补充新的一句。"
	changed := selectDirectorTestText(t, h, id, same, ref)
	if changed.State == "confirmed" || changed.Revision == same.Revision || len(changed.Beats[1].Evidence) != 0 {
		t.Fatalf("changed text kept stale evidence: %+v", changed)
	}
}

func TestDirectorCaptionImportUsesStableLocalSource(t *testing.T) {
	h, _ := newTestServer(t)
	id := createProjectViaAPI(t, h, "本地作品字幕")["id"].(string)
	v := boardCall(t, h, id, directorBoardView{}, "", "")
	imp := func(url, text string) envelope {
		return call(t, h, "director.board", id, map[string]string{"action": "import_source", "revision": v.Revision, "sourceUrl": url, "sourceName": "合成字幕", "sourceText": text})
	}
	const body = "WEBVTT\n\n00:01.000 --> 00:04.000\n这是测试用的一段较长字幕，用于核实稳定来源、时间定位和更新边界，不包含真实素材。"
	for _, url := range []string{"https://www.douyin.com/video/111", "https://weixin.qq.com/sph/222", "https://www.tiktok.com/@test/video/333", "https://x.com/test/status/444"} {
		mustData(t, imp(url, body))
		v = boardCall(t, h, id, directorBoardView{}, "", "")
		first := v.Materials[len(v.Materials)-1]
		count := len(v.Materials)
		mustData(t, imp(url+"?utm_source=fixture", ""))
		v = boardCall(t, h, id, directorBoardView{}, "", "")
		last := v.Materials[len(v.Materials)-1]
		if len(v.Materials) != count || last.ID != first.ID || last.Status != "已有正文，尚未拆解" {
			t.Fatalf("caption was overwritten or duplicated: %+v", v.Materials)
		}
	}
	for _, item := range [][2]string{{"https://www.youtube.com/watch?v=test", body}, {"https://x.com/test/status/555", "WEBVTT\n\n00:04.000 --> 00:01.000\n不合法的区间"}} {
		if imp(item[0], item[1]).OK {
			t.Fatal("invalid source was imported")
		}
	}
	other := createProjectViaAPI(t, h, "另一个项目")["id"].(string)
	if got := boardCall(t, h, other, directorBoardView{}, "", ""); len(got.Materials) != 0 {
		t.Fatalf("source selection crossed projects: %+v", got)
	}
}
