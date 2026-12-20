package api

import (
	"encoding/json"
	"strings"
	"testing"

	"mediadesk-go/internal/director"
	"mediadesk-go/internal/store"
)

const (
	aliasWorkURL  = "https://www.douyin.com/video/54101"
	aliasLiveText = "这是当前本地补录较长正文，已经由测试项目主动选择，保留一个可回查而且完整的文字片段。"
	aliasOldText  = "归档正文独有标记，这段测试内容足够长，但留在归档中，不能被候选结果选择或拿来支持判断。"
)

func seedDirectorAliases(t *testing.T, s *Server) (string, string) {
	t.Helper()
	now := store.NowISO()
	for _, q := range []struct {
		query string
		args  []any
	}{
		{"INSERT INTO tracked_creators(id,platform,name,created_at,updated_at) VALUES ('alias-maker','douyin','合成选材账号',?,?)", []any{now, now}},
		{"INSERT INTO creator_works(id,creator_id,title,url,published_at,created_at,updated_at) VALUES ('title-only','alias-maker','合成选材作品',?,?,?,?)", []any{aliasWorkURL, now, now, now}},
	} {
		if _, err := s.Store.DB.Exec(q.query, q.args...); err != nil {
			t.Fatal(err)
		}
	}
	url := aliasWorkURL + "?utm_source=live"
	live, _, err := s.upsertParsedRef(parsedRef{Source: "manual", Title: "合成选材作品", URL: &url, ContentText: aliasLiveText})
	if err != nil {
		t.Fatal(err)
	}
	url = aliasWorkURL + "?utm_source=archive"
	archive, _, err := s.upsertParsedRef(parsedRef{Source: "laowangba", Title: "合成选材历史", URL: &url, ContentText: aliasOldText})
	if err != nil {
		t.Fatal(err)
	}
	return live.ID, archive.ID
}

func TestDirectorCandidateCarriesSelectedRecordText(t *testing.T) {
	s := dashboardFixture(t)
	h := s.Handler()
	live, _ := seedDirectorAliases(t, s)
	out := call(t, h, "director.candidates", map[string]string{"keyword": "选材", "platform": "douyin"})
	var rows []directorCandidate
	if err := json.Unmarshal(out.Data, &rows); !out.OK || err != nil || len(rows) != 1 {
		t.Fatalf("unexpected candidates: %+v, %v", out, err)
	}
	if rows[0].ID != "ref:"+live || rows[0].Text != aliasLiveText || !rows[0].UsableText || rows[0].Tracked {
		t.Fatalf("candidate body does not belong to selectable record: %+v", rows[0])
	}
	id := createProjectViaAPI(t, h, "选择显示的材料")["id"].(string)
	v := boardCall(t, h, id, directorBoardView{}, "", "")
	mustData(t, call(t, h, "director.board", id, map[string]string{"action": "add_source", "revision": v.Revision, "sourceId": rows[0].ID}))
	v = boardCall(t, h, id, directorBoardView{}, "", "")
	if len(v.Materials) != 1 || v.Materials[0].ID != rows[0].ID || v.Materials[0].Status != "已有正文，尚未拆解" {
		t.Fatalf("selected candidate is missing its displayed text: %+v", v.Materials)
	}
}

func TestDirectorMigratedAliasSelectionKeepsOneLiveBody(t *testing.T) {
	s := dashboardFixture(t)
	h := s.Handler()
	live, archive := seedDirectorAliases(t, s)
	id := createProjectViaAPI(t, h, "迁入的对标选择")["id"].(string)
	rec := directorBoardRecord{Selected: []string{"ref:" + archive, "work:title-only", "ref:" + live}}
	blob, _ := json.Marshal(rec)
	if _, err := s.Store.DB.Exec("INSERT INTO director_workspaces(project_id,state_json,updated_at) VALUES(?,?,?)", id, string(blob), store.NowISO()); err != nil {
		t.Fatal(err)
	}
	pack, err := director.Rules()
	if err != nil {
		t.Fatal(err)
	}
	in, err := s.readDirectorBoardInputs(s.Store.DB, id, rec, pack)
	if err != nil {
		t.Fatal(err)
	}
	if len(in.Sources) != 1 || in.Sources["ref:"+live].Text != aliasLiveText {
		t.Fatalf("title-only alias masked usable selected text, or archive was revived: %+v", in.Sources)
	}
	if got := in.materials; len(got) != 3 || got[0].URL != "" || got[0].Status != "已隐藏或移除" || got[1].Status != "同一作品已选择" || got[2].Status != "已有正文，尚未拆解" {
		t.Fatalf("incorrect recovered display: %+v", got)
	}
}

func TestDirectorReimportDoesNotRewriteHiddenManualArchive(t *testing.T) {
	s := dashboardFixture(t)
	h := s.Handler()
	id := createProjectViaAPI(t, h, "本地导入的隐藏档案")["id"].(string)
	v := boardCall(t, h, id, directorBoardView{}, "", "")
	importText := func(text string) envelope {
		return call(t, h, "director.board", id, map[string]string{
			"action": "import_source", "revision": v.Revision, "sourceUrl": aliasWorkURL + "?utm_source=manual", "sourceName": "合成选材作品", "sourceText": text,
		})
	}
	mustData(t, importText(aliasOldText))
	v = boardCall(t, h, id, directorBoardView{}, "", "")
	key := v.Materials[0].ID
	local := key[len("ref:"):]
	mustData(t, call(t, h, "discover.setStatus", local, "hidden"))
	v = boardCall(t, h, id, directorBoardView{}, "", "")
	out := importText(aliasLiveText)
	if out.OK || out.Error == nil || out.Error.Code != "ERR_INVALID_ARGUMENT" {
		t.Fatalf("reimport should clearly reject archived identity: %+v", out)
	}
	var hiddenText, status string
	if err := s.Store.DB.QueryRow("SELECT content_text,status FROM references_items WHERE id=?", local).Scan(&hiddenText, &status); err != nil || hiddenText != aliasOldText || status != "hidden" {
		t.Fatalf("archived original changed: %q, %s, %v", hiddenText, status, err)
	}
	got := boardCall(t, h, id, directorBoardView{}, "", "")
	if got.Revision != v.Revision || len(got.Materials) != 1 || got.Materials[0].Status != "已隐藏或移除" {
		t.Fatalf("failed import changed selection: %+v", got.Materials)
	}
	mustData(t, call(t, h, "discover.setStatus", local, "active"))
	v = boardCall(t, h, id, directorBoardView{}, "", "")
	mustData(t, importText(aliasLiveText))
	v = boardCall(t, h, id, directorBoardView{}, "", "")
	if len(v.Materials) != 1 || v.Materials[0].ID != key || v.Materials[0].Status != "已有正文，尚未拆解" {
		t.Fatalf("restore and explicit reimport changed source identity: %+v", v.Materials)
	}
	if err := s.Store.DB.QueryRow("SELECT content_text FROM references_items WHERE id=?", local).Scan(&hiddenText); err != nil || hiddenText != aliasLiveText {
		t.Fatalf("explicit reimport did not update restored source: %q, %v", hiddenText, err)
	}
}

func TestDirectorRecommendationKeepsUsableAliasFromLaterGoalTerm(t *testing.T) {
	s := dashboardFixture(t)
	h := s.Handler()
	live, _ := seedDirectorAliases(t, s)
	if _, err := s.Store.DB.Exec("UPDATE creator_works SET title='开场手势' WHERE id='title-only'"); err != nil {
		t.Fatal(err)
	}
	if _, err := s.Store.DB.Exec("UPDATE references_items SET title='不同手工标题',content_text=? WHERE id=?", aliasLiveText+"并且这里加入补录段。", live); err != nil {
		t.Fatal(err)
	}
	id := createProjectViaAPI(t, h, "根据项目匹配素材")["id"].(string)
	v := boardCall(t, h, id, directorBoardView{}, "", "")
	boardCall(t, h, id, v, "set_goal", "开场手势 补录段")
	out := call(t, h, "director.candidates", map[string]string{"projectId": id, "platform": "douyin"})
	var rows []directorCandidate
	if err := json.Unmarshal(out.Data, &rows); !out.OK || err != nil || len(rows) != 1 {
		t.Fatalf("unexpected candidates: %s, %v", out.Data, err)
	}
	if rows[0].ID != "ref:"+live || rows[0].Text != "" || !strings.Contains(rows[0].MatchNote, "补录段") {
		t.Fatalf("first goal term stranded the usable local alias: %+v", rows[0])
	}
}
