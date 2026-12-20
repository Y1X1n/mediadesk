package api

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"
)

func nowPlusSeconds(n int) time.Time  { return time.Now().Add(time.Duration(n) * time.Second) }
func beforeDeadline(d time.Time) bool { return time.Now().Before(d) }
func sleepMillis(ms int)              { time.Sleep(time.Duration(ms) * time.Millisecond) }

func longGreetingText() string {
	return "哈喽大家好，姐妹们，家人们，今天给大家分享一个我最近每天都在用的摆放小方法，" +
		"不用爬高也不用买一堆装饰，直接放在玄关门口就能看到很舒服的节日氛围，" +
		"朋友来家里第一眼就会问在哪里买的，周末想快速布置又怕麻烦的家庭用户真的可以试试看，" +
		"我放在鞋柜旁、换鞋凳旁和客厅角落都很协调，下面直接看实测效果，喜欢的话记得先收藏。"
}

func cleanScriptJSON(title string) string {
	b, _ := json.Marshal(map[string]any{
		"title": title, "language": "zh", "targetPace": 240,
		"shots": []map[string]any{
			{"stage": "hook", "durationSec": 3, "visual": "双手松手让装饰球稳稳立在玄关地面", "spoken": "哈喽大家好，" + longGreetingText(), "subtitle": "松手就立住", "proofNote": "松手稳立特写", "actionSec": 0.6, "factKeys": []string{"size"}},
			{"stage": "proof", "durationSec": 6, "visual": "拿卷尺贴近球体实测四十厘米并展示底部配重", "spoken": "实测直径四十厘米，放在门口很稳，提醒大家气泵不含需自备。", "proofNote": "卷尺与底部配重近景", "actionSec": 1.0, "factKeys": []string{"size", "excluded"}},
		},
	})
	return string(b)
}

func TestPlaybookV21RulesAccountsAssetsCorpusTrashAndCitations(t *testing.T) {
	var accountPromptSeen sync.Map
	fake := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		raw, _ := io.ReadAll(r.Body)
		body := string(raw)
		if strings.Contains(body, "7 个必填维度") {
			accountPromptSeen.Store("seen", strings.Contains(body, "recentWorks") && strings.Contains(body, "A_fast_proof"))
		}
		reply := `{"summary":"结构稳定可复刻","presenceMode":{"form":"手部桌面实拍","faceOnCamera":false,"depersonifyLevel":"高","replicabilityScore":88,"note":"换普通人可拍"},"topicAngles":[{"name":"玄关布置","share":60}],"structureDist":[{"name":"A_fast_proof","share":70}],"shellDist":[{"name":"实拍对比","share":80}],"hitPattern":{"windowDays":30,"publishedCount":30,"hitCount":6,"hitRate":20,"isRacing":true,"raceNote":"换前3秒"},"visualAndCopyBank":{"visualHooks":["松手立住"],"openingPatterns":["哈喽大家好"]},"commentPainGaps":["是否含气泵"],"grade":"A"}`
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{
			"choices": []any{map[string]any{"message": map[string]string{"content": reply}}},
		})
	}))
	defer fake.Close()

	h, workspaceRoot := newTestServer(t)
	setupDirectorFixtureModel(t, h, fake.URL)

	created := mustData(t, call(t, h, "playbook.createProduct", map[string]any{
		"name": "40cm 圣诞装饰球", "market": "美国 / 英语", "platform": "tiktok",
	}))
	prodID := created["product"].(map[string]any)["id"].(string)
	proof := created["analysisTarget"].(map[string]any)["proof"].(string)
	mustData(t, call(t, h, "playbook.saveFact", prodID, map[string]any{"field": "size", "value": "直径 40cm，松手稳立", "status": "confirmed", "source": "实测", "expectedRevision": 1}))
	mustData(t, call(t, h, "playbook.saveFact", prodID, map[string]any{"field": "excluded", "value": "气泵不包含", "status": "confirmed", "source": "包装清点", "expectedRevision": 2}))

	// Rules center: defaults have 4 structures, 6 hooks, allowed greetings, unlimited length.
	rulesRes := mustData(t, call(t, h, "playbook.getRules", prodID))
	rules := rulesRes["rules"].(map[string]any)
	if rules["allowGreetings"] != true || rules["unlimitedLength"] != true {
		t.Fatalf("rules policy flags wrong: %+v", rules)
	}
	if len(rules["structures"].([]any)) != 4 || len(rules["hookTemplates"].([]any)) != 6 {
		t.Fatalf("default structures/hooks wrong: %d/%d", len(rules["structures"].([]any)), len(rules["hookTemplates"].([]any)))
	}
	for _, w := range rules["hypeWords"].([]any) {
		for _, greeting := range []string{"哈喽", "大家好", "姐妹们", "家人们"} {
			if strings.Contains(w.(string), greeting) {
				t.Fatalf("greeting must not be a default hype word: %v", w)
			}
		}
	}
	rules["hypeWords"] = append(rules["hypeWords"].([]any), "绝对第一")
	rules["structures"].([]any)[0].(map[string]any)["beats"] = append(rules["structures"].([]any)[0].(map[string]any)["beats"].([]any), "补充：口播后自然停顿一秒")
	upd := mustData(t, call(t, h, "playbook.updateRules", map[string]any{"productId": prodID, "rules": rules}))
	if !strings.Contains(pbTestJSON(upd["rules"]), "绝对第一") {
		t.Fatalf("custom hype word not persisted: %+v", upd)
	}

	// Benchmark account CT: save -> list -> analyze -> markdown export.
	accRes := mustData(t, call(t, h, "playbook.saveAccount", map[string]any{
		"productId": prodID, "platform": "douyin", "poolGroup": "core_peer", "handle": "demo_home",
		"displayName": "家居实拍研究所", "followerCount": 32000,
		"recentWorks": []map[string]any{{"externalId": "w1", "title": "玄关松手立球", "views": 120000}},
	}))
	accID := accRes["account"].(map[string]any)["id"].(string)
	mustData(t, call(t, h, "playbook.saveAccount", map[string]any{"productId": prodID, "platform": "tiktok", "poolGroup": "dark_horse", "handle": "small_win", "displayName": "低粉黑马号"}))
	listAcc := mustData(t, call(t, h, "playbook.listAccounts", map[string]any{"productId": prodID}))
	if len(listAcc["items"].([]any)) != 2 || listAcc["counts"].(map[string]any)["core_peer"].(float64) != 1 || len(listAcc["eliminationRules"].([]any)) != 5 {
		t.Fatalf("account list/counts wrong: %+v", listAcc)
	}
	analyzed := mustData(t, call(t, h, "playbook.analyzeAccount", accID, map[string]any{"destination": proof}))
	if analyzed["grade"] != "A" {
		t.Fatalf("expected grade A: %+v", analyzed)
	}
	exportRel, _ := analyzed["exportPath"].(string)
	if !strings.HasPrefix(exportRel, "02_拆解档案_breakdowns/accounts/") {
		t.Fatalf("account CT markdown export missing: %q", exportRel)
	}
	if md, err := os.ReadFile(filepath.Join(workspaceRoot, exportRel)); err != nil || !strings.Contains(string(md), "7 维内容 CT") || !strings.Contains(string(md), "一票淘汰红线") {
		t.Fatalf("account markdown incomplete: err=%v", err)
	}
	if seen, _ := accountPromptSeen.Load("seen"); seen != true {
		t.Fatal("account analyze prompt did not include works/rules context")
	}

	// Assets: local import copies to canonical folder, SHA-256 dedup.
	tmpSrc := filepath.Join(t.TempDir(), "proof-clip.mp4")
	if err := os.WriteFile(tmpSrc, []byte("synthetic-proof-video-bytes-001"), 0o644); err != nil {
		t.Fatal(err)
	}
	assetRes := mustData(t, call(t, h, "asset.importLocal", map[string]any{
		"productId": prodID, "kind": "broll_proof", "path": tmpSrc, "title": "卷尺实测证明镜头", "tags": []string{"松手", "实测"}, "durationSec": 4.2,
	}))
	asset := assetRes["asset"].(map[string]any)
	assetID := asset["id"].(string)
	if assetRes["deduped"] != false || !strings.HasPrefix(asset["relPath"].(string), "01_素材库_assets/broll_proofs/") {
		t.Fatalf("asset import wrong: %+v", assetRes)
	}
	base := filepath.Base(asset["relPath"].(string))
	if !strings.HasPrefix(base, "20") || !strings.Contains(base, "_broll_proof_") || !strings.HasSuffix(base, ".mp4") {
		t.Fatalf("asset canonical name wrong: %s", base)
	}
	dupRes := mustData(t, call(t, h, "asset.importLocal", map[string]any{"productId": prodID, "kind": "broll_proof", "path": tmpSrc, "title": "重复素材"}))
	if dupRes["deduped"] != true || dupRes["asset"].(map[string]any)["id"] != assetID {
		t.Fatalf("asset SHA dedup failed: %+v", dupRes)
	}

	// Corpus: six categories, create, update, sorted list.
	corpusRes := mustData(t, call(t, h, "corpus.save", map[string]any{
		"productId": prodID, "category": "hook", "title": "松手稳立钩子", "content": "哈喽大家好，先看它松手后稳稳立在玄关这一秒。", "tags": []string{"松手", "钩子"},
	}))
	corpusID := corpusRes["corpus"].(map[string]any)["id"].(string)
	mustData(t, call(t, h, "corpus.save", map[string]any{"productId": prodID, "category": "proof", "title": "卷尺实测", "content": "卷尺贴边实测直径四十厘米，再展示底部配重。"}))
	if env := call(t, h, "corpus.save", map[string]any{"productId": prodID, "category": "invalid_cat", "title": "x", "content": "x"}); env.OK {
		t.Fatal("invalid corpus category must be rejected")
	}
	corpusList := mustData(t, call(t, h, "corpus.list", map[string]any{"productId": prodID, "category": "hook"}))
	if len(corpusList["items"].([]any)) != 1 || len(corpusList["categories"].([]any)) != 6 {
		t.Fatalf("corpus list wrong: %+v", corpusList)
	}

	// Citation search across fact / corpus / asset.
	citSearch := mustData(t, call(t, h, "citation.search", map[string]any{"productId": prodID, "query": "松手"}))
	totals := citSearch["totals"].(map[string]any)
	if totals["fact"].(float64) < 1 || totals["corpus"].(float64) < 1 || totals["asset"].(float64) < 1 {
		t.Fatalf("citation search missed groups: %+v", totals)
	}

	// Draft script with @ citations: saves snapshot JSON and increments usage counts.
	draft := map[string]any{
		"title": "长问候脚本", "language": "zh", "targetPace": 240,
		"shots": []map[string]any{
			{"stage": "hook", "durationSec": 2.5, "visual": "双手松手让球稳稳立在玄关地面", "spoken": "哈喽大家好，" + longGreetingText(), "subtitle": "松手就立住", "proofNote": "松手稳立特写", "actionSec": 0.6, "factKeys": []string{"size"}},
			{"stage": "proof", "durationSec": 5, "visual": "卷尺贴近球体测直径并拍底部配重", "spoken": "实测四十厘米，气泵不含需自备。", "proofNote": "卷尺实测", "actionSec": 0.8, "factKeys": []string{"size", "excluded"}},
		},
	}
	scriptDTO := mustData(t, call(t, h, "playbook.saveScript", prodID, map[string]any{
		"script": draft,
		"citations": []map[string]any{
			{"kind": "fact", "id": "size"}, {"kind": "corpus", "id": corpusID}, {"kind": "asset", "id": assetID},
		},
	}))
	scriptID := scriptDTO["id"].(string)
	if len(scriptDTO["citations"].([]any)) != 3 || scriptDTO["saveState"] != "draft" {
		t.Fatalf("script citations/saveState wrong: %+v", scriptDTO)
	}
	if scriptDTO["audit"].(map[string]any)["passed"] != true {
		t.Fatalf("long greeting script should pass audit: %+v", scriptDTO["audit"])
	}
	assetAfter := mustData(t, call(t, h, "asset.list", map[string]any{"productId": prodID}))
	if assetAfter["items"].([]any)[0].(map[string]any)["usageCount"].(float64) < 1 {
		t.Fatalf("asset usage_count not incremented: %+v", assetAfter)
	}
	corpusAfter := mustData(t, call(t, h, "corpus.list", map[string]any{"productId": prodID, "category": "hook"}))
	if corpusAfter["items"].([]any)[0].(map[string]any)["usageCount"].(float64) < 1 {
		t.Fatalf("corpus usage_count not incremented: %+v", corpusAfter)
	}

	// Save final: draft -> saved and exports clean markdown under outputs/scripts_final.
	finalRes := mustData(t, call(t, h, "playbook.saveFinalScript", scriptID))
	finalPath := finalRes["exportPath"].(string)
	if !strings.HasPrefix(finalPath, "03_已保存成品_outputs/scripts_final/") {
		t.Fatalf("final export path wrong: %q", finalPath)
	}
	if raw, err := os.ReadFile(filepath.Join(workspaceRoot, finalPath)); err != nil || !strings.Contains(string(raw), "哈喽大家好") {
		t.Fatalf("final markdown missing greeting: err=%v", err)
	}
	if finalRes["script"].(map[string]any)["saveState"] != "saved" {
		t.Fatalf("saveState not saved: %+v", finalRes["script"])
	}
	finalID := finalRes["script"].(map[string]any)["id"].(string)

	// Delete source corpus permanently; saved script citation snapshot stays complete.
	mustData(t, call(t, h, "corpus.delete", corpusID))
	if env := call(t, h, "trash.purge", map[string]any{"kind": "corpus", "id": corpusID}); !env.OK {
		t.Fatalf("purge corpus failed: %+v", env)
	}
	savedGet := mustData(t, call(t, h, "playbook.getScript", finalID))
	cited := savedGet["citations"].([]any)
	if len(cited) != 3 || cited[1].(map[string]any)["content"] == "" || !strings.Contains(cited[1].(map[string]any)["title"].(string), "松手") {
		t.Fatalf("citation snapshot broke after corpus purge: %+v", cited)
	}

	// Archive losing published script -> anti_pattern corpus entry.
	archived := mustData(t, call(t, h, "playbook.archiveFailedScript", finalID, map[string]any{"lesson": "开头太绕导致前三秒流失，下次先给结果画面。"}))
	if archived["script"].(map[string]any)["saveState"] != "archived_fail" || archived["corpusCreated"] != true {
		t.Fatalf("archiveFailedScript wrong: %+v", archived)
	}
	anti := mustData(t, call(t, h, "corpus.list", map[string]any{"productId": prodID, "category": "anti_pattern"}))
	if len(anti["items"].([]any)) != 1 || !strings.Contains(anti["items"].([]any)[0].(map[string]any)["content"].(string), "开头太绕") {
		t.Fatalf("anti_pattern missing: %+v", anti)
	}

	// Draft delete -> trash -> restore; clear unsaved drafts parks them in trash.
	d1 := mustData(t, call(t, h, "playbook.saveScript", prodID, map[string]any{"script": draft}))["id"].(string)
	d2 := mustData(t, call(t, h, "playbook.saveScript", prodID, map[string]any{"script": draft}))["id"].(string)
	mustData(t, call(t, h, "playbook.deleteScript", d1))
	trash := mustData(t, call(t, h, "trash.list", map[string]any{"productId": prodID}))
	foundTrash := false
	for _, rawIt := range trash["items"].([]any) {
		it := rawIt.(map[string]any)
		if it["kind"] == "script" && it["id"] == d1 {
			foundTrash = true
		}
	}
	if !foundTrash {
		t.Fatalf("deleted draft not in trash: %+v", trash)
	}
	mustData(t, call(t, h, "trash.restore", map[string]any{"kind": "script", "id": d1}))
	cleared := mustData(t, call(t, h, "playbook.clearDraftScripts", map[string]any{"productId": prodID}))
	if cleared["cleared"].(float64) != 2 {
		t.Fatalf("expected 2 cleared drafts, got %+v", cleared)
	}
	scripts := mustData(t, call(t, h, "playbook.listScripts", map[string]any{"productId": prodID}))
	countActive := 0
	for _, rawSc := range scripts["items"].([]any) {
		if rawSc.(map[string]any)["saveState"] == "draft" {
			countActive++
		}
	}
	if countActive != 0 {
		t.Fatalf("draft scripts still active after clear: %+v", scripts)
	}
	_ = d2
	emptied := mustData(t, call(t, h, "trash.empty", map[string]any{"productId": prodID}))
	if emptied["purged"].(float64) < 2 {
		t.Fatalf("trash.empty should purge cleared drafts: %+v", emptied)
	}
	trashAfterEmpty := mustData(t, call(t, h, "trash.list", map[string]any{"productId": prodID}))
	if len(trashAfterEmpty["items"].([]any)) != 0 {
		t.Fatalf("trash should be empty after empty call: %+v", trashAfterEmpty)
	}
}

func pbTestJSON(v any) string {
	b, _ := json.Marshal(v)
	return string(b)
}

func TestV21VariantLockGate(t *testing.T) {
	fake := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		raw, _ := io.ReadAll(r.Body)
		body := string(raw)
		var content string
		if strings.Contains(body, "母片 5 维控制变量") {
			variants := []map[string]any{}
			for i, suffix := range []string{"V1 换视觉第一帧", "V2 换痛点场景", "V3 换情绪切口", "V4 倒叙高潮前置", "V5 评论追问开场"} {
				variants = append(variants, map[string]any{
					"titleSuffix": suffix, "testVariable": suffix,
					"hookShot": map[string]any{"stage": "hook", "durationSec": 3, "visual": "倒叙从高处松手球落地稳停第" + string(rune('A'+i)) + "版", "spoken": "哈喽大家好，先看它落地这一秒", "proofNote": "落地稳停特写", "actionSec": 0.6, "factKeys": []string{"size"}},
				})
			}
			b, _ := json.Marshal(map[string]any{"variants": variants})
			content = string(b)
		} else {
			content = cleanScriptJSON("母片脚本")
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{"choices": []any{map[string]any{"message": map[string]string{"content": content}}}})
	}))
	defer fake.Close()
	h, _ := newTestServer(t)
	setupDirectorFixtureModel(t, h, fake.URL)
	created := mustData(t, call(t, h, "playbook.createProduct", map[string]any{"name": "装饰球"}))
	prodID := created["product"].(map[string]any)["id"].(string)
	proof := created["analysisTarget"].(map[string]any)["proof"].(string)
	mustData(t, call(t, h, "playbook.saveFact", prodID, map[string]any{"field": "size", "value": "直径 40cm", "status": "confirmed"}))
	mustData(t, call(t, h, "playbook.saveFact", prodID, map[string]any{"field": "excluded", "value": "气泵不包含", "status": "confirmed"}))
	script := map[string]any{
		"title": "母片脚本", "language": "zh", "targetPace": 240,
		"shots": []map[string]any{
			{"stage": "hook", "durationSec": 3, "visual": "松手让装饰球稳稳立在玄关地面", "spoken": "哈喽大家好，松手就立住", "proofNote": "松手特写", "factKeys": []string{"size"}},
			{"stage": "proof", "durationSec": 5, "visual": "拿卷尺实测四十厘米并展示底部配重", "spoken": "实测四十厘米，气泵不含需自备", "proofNote": "卷尺实测", "factKeys": []string{"size", "excluded"}},
		},
	}
	mother := mustData(t, call(t, h, "playbook.saveScript", prodID, map[string]any{"script": script}))
	motherID := mother["id"].(string)
	forked := mustData(t, call(t, h, "playbook.aiForkHookVariants", motherID, map[string]any{"destination": proof, "count": 5}))
	variants := forked["created"].([]any)
	if len(variants) != 5 {
		t.Fatalf("expected 5 V1-V5 variants, got %d", len(variants))
	}
	v0 := variants[0].(map[string]any)
	vID := v0["id"].(string)
	if v0["audit"].(map[string]any)["passed"] != true {
		t.Fatalf("fresh variant should pass lock audit: %+v", v0["audit"])
	}
	// Tamper shot #2 in variant -> save final must be rejected with variant_body_drift.
	tampered := v0["script"].(map[string]any)
	shots := tampered["shots"].([]any)
	shots[1].(map[string]any)["spoken"] = "偷偷改坏了第二镜的卖点口播"
	tampered["variantType"] = "hook_variant"
	mustData(t, call(t, h, "playbook.saveScript", prodID, map[string]any{"id": vID, "script": tampered, "status": "draft"}))
	blocked := call(t, h, "playbook.saveFinalScript", vID)
	if blocked.OK || !strings.Contains(blocked.Error.Message, "不一致") {
		t.Fatalf("tampered variant should be blocked by body lock: %+v", blocked)
	}
	// Restore body from mother -> passes and exports.
	shots[1] = script["shots"].([]map[string]any)[1]
	mustData(t, call(t, h, "playbook.saveScript", prodID, map[string]any{"id": vID, "script": tampered, "status": "draft"}))
	okFinal := mustData(t, call(t, h, "playbook.saveFinalScript", vID))
	if okFinal["script"].(map[string]any)["saveState"] != "saved" {
		t.Fatalf("repaired variant should save final: %+v", okFinal)
	}
}

func TestV21ExtensionIngestCrossMigrateAndCitations(t *testing.T) {
	var promptMu sync.Mutex
	scriptPrompts := []string{}
	fake := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		raw, _ := io.ReadAll(r.Body)
		body := string(raw)
		var content string
		switch {
		case strings.Contains(body, "5 层骨相"):
			reply := `{"summary":"跨类目松手视觉反差留人","angle":"结果前置","format":"桌面实拍","shellStatus":"shootable","shellReason":"桌面可复刻","hookAnatomy":{"hookCategory":"visual_contrast","firstFrameVisual":"玄关近景松手球稳稳立住","openingCopy":"哈喽大家好，松手它竟然自己站住了","overlayText":"松手就立住","stopScrollWhy":"打破必须挂树的常识","payoffTimeSec":3},"structureBeats":{"structureType":"A_fast_proof","totalSec":28,"avgShotSec":2.8,"beats":[{"stage":"hook","timeHint":"0-3s","shotCount":1,"visualMove":"松手立球","copyFunction":"反常识开场"},{"stage":"proof","timeHint":"3-12s","shotCount":2,"visualMove":"卷尺实测","copyFunction":"规格锚定"}]},"proofEngine":{"proofType":"现场实测","keyProofAction":"松手站立即刻推倒再复立","reproducibility":"desktop_easy"},"copyAndRetention":{"toneFeatures":["像邻居聊天"],"retentionHooks":["中段反问为什么不会滚"],"commentPainPoints":["是不是很容易倒"]},"hookSix":{"firstFrame":"松手立住","whyStay":"反常识"},"progression":[{"stage":"hook","timeHint":"0-3s","visualMove":"松手","copyMove":"反问"}],"commentPainPoints":["气泵送不送"],"migration":{"borrowLayer":"structure","adaptationNotes":"换成自家 40cm 球","factWarnings":["标注气泵不含"]},"suggestedCorpus":[{"category":"hook","title":"松手站立钩子","content":"哈喽大家好，松手它竟然自己站住了","tags":["反差"]},{"category":"proof","title":"松手推倒复立实证","content":"同一镜头松手立住再轻推复立","tags":["实测"]}]}`
			content = reply
		default:
			promptMu.Lock()
			scriptPrompts = append(scriptPrompts, body)
			promptMu.Unlock()
			content = cleanScriptJSON("跨类目迁移草稿")
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{"choices": []any{map[string]any{"message": map[string]string{"content": content}}}})
	}))
	defer fake.Close()
	h, _ := newTestServer(t)
	setupDirectorFixtureModel(t, h, fake.URL)
	created := mustData(t, call(t, h, "playbook.createProduct", map[string]any{"name": "40cm 装饰球", "platform": "douyin"}))
	prodID := created["product"].(map[string]any)["id"].(string)
	mustData(t, call(t, h, "playbook.saveFact", prodID, map[string]any{"field": "size", "value": "直径 40cm", "status": "confirmed"}))
	mustData(t, call(t, h, "playbook.saveFact", prodID, map[string]any{"field": "excluded", "value": "气泵不包含", "status": "confirmed"}))
	// Anti-pattern must be injected into the cross-migration writing prompt.
	mustData(t, call(t, h, "corpus.save", map[string]any{"productId": prodID, "category": "anti_pattern", "title": "上次跑输", "content": "上次反例：第一镜不要空镜，要先给可验证结果。"}))
	// Own mother for @母片 citation search.
	mustData(t, call(t, h, "playbook.addReference", map[string]any{"productId": prodID, "tier": "own_mother", "platform": "douyin", "title": "自营母片松手立球", "transcript": "哈喽大家好，松手立球实测"}))

	payload := map[string]any{
		"sourceType": "radar_drop", "platform": "douyin", "productId": prodID,
		"url": "https://www.douyin.com/video/7770001", "title": "跨类目刷感片：玄关松手",
		"externalId": "dy-7770001", "accountHandle": "radar_creator",
		"transcript": "哈喽大家好，把一个圆球放在门口松手，它居然稳稳站住了，推一下也不倒。",
		"comments":   []map[string]any{{"text": "这个底座是不是很重？", "likes": 88}},
		"metrics":    map[string]any{"views": 520000, "likes": 88000},
	}
	ing := mustData(t, call(t, h, "extension.ingestNetworkPayload", payload))
	if ing["deduped"] != false || ing["dispatched"] != true {
		t.Fatalf("radar ingest should insert and dispatch cross migrate: %+v", ing)
	}
	refID := ing["reference"].(map[string]any)["id"].(string)
	// Same external_id is idempotent.
	ing2 := mustData(t, call(t, h, "extension.ingestNetworkPayload", payload))
	if ing2["deduped"] != true || ing2["reference"].(map[string]any)["id"] != refID {
		t.Fatalf("extension ingest must dedupe by externalId: %+v", ing2)
	}

	// Wait for asynchronous cross migrate chain to finish.
	deadline := nowPlusSeconds(4)
	var ref map[string]any
	var scriptFound map[string]any
	for beforeDeadline(deadline) {
		refs := mustData(t, call(t, h, "playbook.listReferences", map[string]any{"productId": prodID}))
		for _, rawRef := range refs["items"].([]any) {
			r := rawRef.(map[string]any)
			if r["id"] == refID && r["breakdown"] != nil {
				ref = r
			}
		}
		scripts := mustData(t, call(t, h, "playbook.listScripts", map[string]any{"productId": prodID}))
		for _, rawSc := range scripts["items"].([]any) {
			sc := rawSc.(map[string]any)
			if sc["referenceId"] == refID {
				scriptFound = sc
			}
		}
		if ref != nil && scriptFound != nil {
			break
		}
		sleepMillis(40)
	}
	if ref == nil || scriptFound == nil {
		t.Fatalf("cross migrate did not finish: ref=%v script=%v", ref != nil, scriptFound != nil)
	}
	bd := ref["breakdown"].(map[string]any)
	if bd["hookAnatomy"] == nil || bd["structureBeats"] == nil || bd["proofEngine"] == nil || bd["copyAndRetention"] == nil {
		t.Fatalf("5-layer breakdown incomplete: %+v", bd)
	}
	if len(bd["suggestedCorpus"].([]any)) < 2 {
		t.Fatalf("suggestedCorpus missing: %+v", bd["suggestedCorpus"])
	}
	// Corpus auto-extracted and stored.
	corpusList := mustData(t, call(t, h, "corpus.list", map[string]any{"productId": prodID}))
	autoCards := 0
	for _, rawC := range corpusList["items"].([]any) {
		c := rawC.(map[string]any)
		if c["sourceType"] == "breakdown" && c["sourceId"] == refID {
			autoCards++
		}
	}
	if autoCards < 2 {
		t.Fatalf("auto-extracted corpus cards not stored: %d", autoCards)
	}
	imp := mustData(t, call(t, h, "corpus.importFromBreakdown", refID, map[string]any{"productId": prodID}))
	if imp["created"].(float64) != 0 {
		t.Fatalf("importFromBreakdown should be idempotent after auto extraction: %+v", imp)
	}
	if scriptFound["saveState"] != "draft" || scriptFound["audit"].(map[string]any)["passed"] != true {
		t.Fatalf("migration draft wrong: %+v", scriptFound)
	}
	if len(scriptFound["citations"].([]any)) < 2 {
		t.Fatalf("migration script should cite breakdown/corpus: %+v", scriptFound["citations"])
	}
	promptMu.Lock()
	joined := strings.Join(scriptPrompts, "\n")
	promptMu.Unlock()
	if !strings.Contains(joined, "上次反例：第一镜不要空镜") {
		t.Fatal("anti_pattern lesson was not injected into script prompt")
	}
	if !strings.Contains(joined, "不限字数") || !strings.Contains(joined, "哈喽大家好") {
		t.Fatal("script prompt missing greeting/length policy")
	}
	if !strings.Contains(joined, "A_fast_proof") {
		t.Fatal("migration script prompt missing breakdown structure type")
	}
	// Inbox: cross queue moved into draft script queue.
	inbox := mustData(t, call(t, h, "agent.inbox", map[string]any{"productId": prodID}))
	if len(inbox["draftScripts"].([]any)) != 1 {
		t.Fatalf("migration draft not in inbox draftScripts: %+v", inbox["draftScripts"])
	}
	// Citation search now sees all five kinds including breakdown and mother.
	search := mustData(t, call(t, h, "citation.search", map[string]any{"productId": prodID, "query": ""}))
	totals := search["totals"].(map[string]any)
	for _, k := range []string{"fact", "corpus", "breakdown", "asset", "mother"} {
		if k == "asset" {
			continue
		}
		if totals[k].(float64) < 1 {
			t.Fatalf("citation search missing kind %s: %+v", k, totals)
		}
	}

	// Extension other sourceTypes: account_works / comments / creator_metrics.
	worksPayload := map[string]any{
		"sourceType": "account_works", "platform": "douyin", "productId": prodID, "accountHandle": "bench_demo",
		"url": "https://www.douyin.com/user/bench_demo", "title": "对标主页",
		"works": []map[string]any{
			{"externalId": "aw-1", "title": "玄关松手实测", "url": "https://www.douyin.com/video/aw-1", "views": 100000, "likes": 9000},
			{"externalId": "aw-2", "title": "门厅对比实验", "url": "https://www.douyin.com/video/aw-2", "views": 88000, "likes": 7000},
		},
		"metrics": map[string]any{"followers": 15000},
	}
	w1 := mustData(t, call(t, h, "extension.ingestNetworkPayload", worksPayload))
	if w1["worksStored"].(float64) != 2 || w1["referencesCreated"].(float64) != 2 {
		t.Fatalf("account_works first ingest wrong: %+v", w1)
	}
	w2 := mustData(t, call(t, h, "extension.ingestNetworkPayload", worksPayload))
	if w2["worksStored"].(float64) != 0 || w2["worksDeduped"].(float64) != 2 || w2["referencesDeduped"].(float64) != 2 {
		t.Fatalf("account_works second ingest should dedupe: %+v", w2)
	}
	accList := mustData(t, call(t, h, "playbook.listAccounts", map[string]any{"productId": prodID}))
	if len(accList["items"].([]any)) != 1 || accList["items"].([]any)[0].(map[string]any)["handle"] != "bench_demo" {
		t.Fatalf("captured account missing: %+v", accList)
	}
	commentsPayload := map[string]any{
		"sourceType": "comments", "platform": "douyin", "productId": prodID,
		"url": "https://www.douyin.com/video/aw-1", "externalId": "aw-1",
		"comments": []map[string]any{{"text": "气泵送不送？", "likes": 120}, {"text": "放门口会不会倒？", "likes": 66}},
	}
	c1 := mustData(t, call(t, h, "extension.ingestNetworkPayload", commentsPayload))
	if c1["commentsStored"].(float64) != 2 {
		t.Fatalf("comments first ingest wrong: %+v", c1)
	}
	c2 := mustData(t, call(t, h, "extension.ingestNetworkPayload", commentsPayload))
	if c2["commentsStored"].(float64) != 0 || c2["commentsDeduped"].(float64) != 2 {
		t.Fatalf("comments second ingest not idempotent: %+v", c2)
	}
	metricsPayload := map[string]any{
		"sourceType": "creator_metrics", "platform": "douyin", "productId": prodID,
		"accountHandle": "bench_demo", "metrics": map[string]any{"followers": 22000, "summary": "近30天粉丝净增1200"},
	}
	m1 := mustData(t, call(t, h, "extension.ingestNetworkPayload", metricsPayload))
	m2 := mustData(t, call(t, h, "extension.ingestNetworkPayload", metricsPayload))
	if m1["account"].(map[string]any)["followerCount"].(float64) != 22000 || m2["account"].(map[string]any)["followerCount"].(float64) != 22000 {
		t.Fatalf("creator_metrics did not update account: %+v %+v", m1, m2)
	}
	notes := m2["account"].(map[string]any)["notes"].(string)
	if strings.Count(notes, "近30天粉丝净增1200") != 1 {
		t.Fatalf("creator_metrics notes duplicated: %q", notes)
	}
}
