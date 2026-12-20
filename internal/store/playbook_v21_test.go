package store

import (
	"path/filepath"
	"strings"
	"testing"
)

func seedV21Product(t *testing.T, st *Store) string {
	t.Helper()
	now := NowISO()
	if err := st.InsertPlaybookProduct(PlaybookProductRow{
		ID: "prod-1", Name: "40cm 装饰球", Code: "SKU40", Market: "US", Platform: "tiktok",
		AllowedFormats: []string{"实拍对比"}, BlockedFormats: []string{"明星背书"}, FactRevision: 1,
		CreatedAt: now, UpdatedAt: now,
	}); err != nil {
		t.Fatal(err)
	}
	return "prod-1"
}

func TestV21AccountsAssetsCorpusCRUDAndDedup(t *testing.T) {
	st, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	pid := seedV21Product(t, st)
	now := NowISO()

	// Accounts: insert, CT save, soft delete + trash restore.
	acc := PlaybookAccountRow{ID: "acc-1", ProductID: pid, Platform: "douyin", PoolGroup: "core_peer", Handle: "demo", DisplayName: "对标账号A", FollowerCount: 1000, CreatedAt: now, UpdatedAt: now}
	if err := st.InsertPlaybookAccount(acc); err != nil {
		t.Fatal(err)
	}
	if err := st.SavePlaybookAccountCT("acc-1", "A", `{"grade":"A"}`, `[{"id":"w1"}]`, 2000, now); err != nil {
		t.Fatal(err)
	}
	gotAcc, err := st.GetPlaybookAccount("acc-1")
	if err != nil || gotAcc.Grade != "A" || gotAcc.FollowerCount != 2000 || !strings.Contains(gotAcc.CTJSON, "grade") {
		t.Fatalf("account CT not saved: %+v err=%v", gotAcc, err)
	}
	if err := st.SoftDeletePlaybookAccount("acc-1", now); err != nil {
		t.Fatal(err)
	}
	if rows, _ := st.ListPlaybookAccounts(pid, ""); len(rows) != 0 {
		t.Fatalf("soft-deleted account leaked: %+v", rows)
	}
	if err := st.RestoreTrash("account", "acc-1"); err != nil {
		t.Fatal(err)
	}
	if rows, _ := st.ListPlaybookAccounts(pid, "core_peer"); len(rows) != 1 || rows[0].Grade != "A" {
		t.Fatalf("account restore failed: %+v", rows)
	}

	// Assets: dedup by SHA-256, usage counter, soft delete hides from dedup.
	asset := PlaybookAssetRow{ID: "asset-1", ProductID: &pid, Kind: "ref_video", Title: "原片", RelPath: "01_素材库_assets/ref_videos/a.mp4", SHA256: "abc123", MimeType: "video/mp4", SizeBytes: 10, TagsJSON: `["对比"]`, CreatedAt: now, UpdatedAt: now}
	if err := st.InsertPlaybookAsset(asset); err != nil {
		t.Fatal(err)
	}
	found, ok, err := st.FindPlaybookAssetBySHA("abc123")
	if err != nil || !ok || found.ID != "asset-1" {
		t.Fatalf("sha dedup lookup failed: %+v ok=%v err=%v", found, ok, err)
	}
	if err := st.IncrementAssetUsage("asset-1", 2); err != nil {
		t.Fatal(err)
	}
	if rows, _ := st.ListPlaybookAssets(pid, "ref_video", "对比"); len(rows) != 1 || rows[0].UsageCount != 2 {
		t.Fatalf("asset list/usage failed: %+v", rows)
	}
	if err := st.SoftDeletePlaybookAsset("asset-1", now); err != nil {
		t.Fatal(err)
	}
	if _, ok, _ := st.FindPlaybookAssetBySHA("abc123"); ok {
		t.Fatal("soft-deleted asset must not dedup new imports")
	}

	// Corpus: sort by win_count desc then usage_count desc, increment, soft delete.
	corpusRows := []PlaybookCorpusRow{
		{ID: "c1", ProductID: &pid, Category: "hook", Title: "低胜出", Content: "内容一", TagsJSON: `["玄关"]`, CreatedAt: now, UpdatedAt: now},
		{ID: "c2", ProductID: &pid, Category: "hook", Title: "高胜出", Content: "内容二", WinCount: 3, UsageCount: 1, TagsJSON: `["玄关"]`, CreatedAt: now, UpdatedAt: now},
		{ID: "c3", ProductID: &pid, Category: "proof", Title: "证明卡", Content: "卷尺实测", TagsJSON: `["实测"]`, CreatedAt: now, UpdatedAt: now},
	}
	for _, c := range corpusRows {
		if err := st.InsertPlaybookCorpus(c); err != nil {
			t.Fatal(err)
		}
	}
	if err := st.IncrementCorpusUsage("c2", 4); err != nil {
		t.Fatal(err)
	}
	if err := st.IncrementCorpusWin("c1", 5); err != nil {
		t.Fatal(err)
	}
	list, err := st.ListPlaybookCorpus(pid, "hook", "")
	if err != nil || len(list) != 2 || list[0].ID != "c1" || list[1].ID != "c2" {
		t.Fatalf("corpus sort wrong: %+v err=%v", list, err)
	}
	if list[0].WinCount != 5 || list[0].UsageCount != 0 || list[1].UsageCount != 5 {
		t.Fatalf("corpus counters wrong: %+v", list)
	}
	if hits, _ := st.ListPlaybookCorpus(pid, "", "玄关"); len(hits) != 2 {
		t.Fatalf("keyword search wrong: %d", len(hits))
	}
	if hits, _ := st.ListPlaybookCorpus(pid, "proof", "卷尺"); len(hits) != 1 || hits[0].ID != "c3" {
		t.Fatalf("category+keyword search wrong: %+v", hits)
	}
}

func TestV21TrashRestorePurgeClearDraftsAndExpiry(t *testing.T) {
	st, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	pid := seedV21Product(t, st)
	now := NowISO()
	old := "2020-01-01T00:00:00.000Z"

	// Seed one row in each of the six trash-able libraries.
	if err := st.InsertPlaybookIdea(PlaybookIdeaRow{ID: "i1", ProductID: pid, Code: "C01", IdeaJSON: `{"angle":"场景拓展","audience":"家庭用户"}`, ScoresJSON: "{}", State: "active", ReviewedFactRev: 1, CreatedAt: old, UpdatedAt: old}); err != nil {
		t.Fatal(err)
	}
	if err := st.InsertPlaybookReference(PlaybookRefRow{ID: "r1", ProductID: &pid, Tier: "competitor", Platform: "tiktok", Title: "参考片", ShellStatus: "pending", MetricsJSON: "{}", CreatedAt: old, UpdatedAt: old}); err != nil {
		t.Fatal(err)
	}
	if err := st.InsertPlaybookAccount(PlaybookAccountRow{ID: "a1", ProductID: pid, Platform: "douyin", PoolGroup: "adjacent", DisplayName: "账号", CreatedAt: old, UpdatedAt: old}); err != nil {
		t.Fatal(err)
	}
	if err := st.InsertPlaybookAsset(PlaybookAssetRow{ID: "as1", ProductID: &pid, Kind: "broll_proof", Title: "素材", RelPath: "01_素材库_assets/broll_proofs/x.mp4", CreatedAt: old, UpdatedAt: old}); err != nil {
		t.Fatal(err)
	}
	if err := st.InsertPlaybookCorpus(PlaybookCorpusRow{ID: "co1", ProductID: &pid, Category: "proof", Title: "语料", Content: "实测", CreatedAt: old, UpdatedAt: old}); err != nil {
		t.Fatal(err)
	}
	draft := PlaybookScriptRow{ID: "s-draft", ProductID: pid, Code: "S01", Title: "废稿", Language: "zh", TargetPace: 240, ScriptJSON: `{"title":"废稿","shots":[]}`, Status: "draft", SaveState: "draft", CitationsJSON: `[{"kind":"corpus","id":"co1","title":"语料","content":"实测快照"}]`, FactRevAtWrite: 1, CreatedAt: old, UpdatedAt: old}
	saved := draft
	saved.ID, saved.Code, saved.SaveState, saved.Title = "s-saved", "S02", "saved", "定稿"
	if err := st.InsertPlaybookScript(draft); err != nil {
		t.Fatal(err)
	}
	if err := st.InsertPlaybookScript(saved); err != nil {
		t.Fatal(err)
	}
	oldSaved := saved
	oldSaved.SaveState, oldSaved.Title = "saved", "旧过期稿"
	if err := st.InsertPlaybookScript(PlaybookScriptRow{ID: "s-expired", ProductID: pid, Code: "S03", Title: "旧稿", Language: "zh", TargetPace: 240, ScriptJSON: `{"title":"旧稿","shots":[]}`, Status: "draft", SaveState: "saved", FactRevAtWrite: 1, CreatedAt: old, UpdatedAt: old}); err != nil {
		t.Fatal(err)
	}
	_ = oldSaved

	// Citations round-trip and save_state transition.
	gotScript, err := st.GetPlaybookScript("s-saved")
	if err != nil || gotScript.SaveState != "saved" || !strings.Contains(gotScript.CitationsJSON, "实测快照") {
		t.Fatalf("script state/citations not persisted: %+v err=%v", gotScript, err)
	}
	if err := st.UpdatePlaybookScript(gotScript); err != nil {
		t.Fatal(err)
	}

	// Clear unsaved drafts only touches drafts, never saved scripts.
	n, err := st.ClearUnsavedDraftScripts(pid, now)
	if err != nil || n != 1 {
		t.Fatalf("clear drafts expected 1, got %d err=%v", n, err)
	}
	if rows, _ := st.ListPlaybookScripts(pid); len(rows) != 2 {
		t.Fatalf("saved scripts must remain, got %d", len(rows))
	}
	if err := st.SoftDeletePlaybookScript("s-saved", now); err != nil {
		t.Fatal(err)
	}

	// Soft-delete the other five libraries.
	if err := st.SoftDeletePlaybookIdea("i1", now); err != nil {
		t.Fatal(err)
	}
	if err := st.SoftDeletePlaybookReference("r1", now); err != nil {
		t.Fatal(err)
	}
	if err := st.SoftDeletePlaybookAccount("a1", now); err != nil {
		t.Fatal(err)
	}
	if err := st.SoftDeletePlaybookAsset("as1", now); err != nil {
		t.Fatal(err)
	}
	if err := st.SoftDeletePlaybookCorpus("co1", now); err != nil {
		t.Fatal(err)
	}
	trash, err := st.ListTrash(pid)
	if err != nil {
		t.Fatal(err)
	}
	seen := map[string]bool{}
	for _, it := range trash {
		seen[it.Kind] = true
		if it.DeletedAt == "" || it.ExpiresAt == "" {
			t.Fatalf("trash item missing timestamps: %+v", it)
		}
		if it.Kind == "idea" && !strings.Contains(it.Title, "场景拓展") {
			t.Fatalf("idea trash copy not decoded: %+v", it)
		}
	}
	for _, kind := range []string{"script", "idea", "reference", "account", "asset", "corpus"} {
		if !seen[kind] {
			t.Fatalf("trash missing kind %s: %+v", kind, trash)
		}
	}
	if err := st.RestoreTrash("corpus", "co1"); err != nil {
		t.Fatal(err)
	}
	if got, err := st.GetPlaybookCorpus("co1"); err != nil || got.DeletedAt != nil {
		t.Fatalf("corpus restore failed: %+v err=%v", got, err)
	}
	if err := st.PurgeTrash("script", "s-draft"); err != nil {
		t.Fatal(err)
	}
	if _, err := st.GetPlaybookScript("s-draft"); err == nil {
		t.Fatal("purged script should be gone")
	}
	// Saved script still holds a complete citation snapshot after its source is hard-deleted.
	if err := st.SoftDeletePlaybookCorpus("co1", now); err != nil {
		t.Fatal(err)
	}
	if err := st.PurgeTrash("corpus", "co1"); err != nil {
		t.Fatal(err)
	}
	still, err := st.GetPlaybookScript("s-saved")
	if err != nil || !strings.Contains(still.CitationsJSON, "实测快照") {
		t.Fatalf("saved script citation snapshot broke after purge: %+v err=%v", still, err)
	}

	// Expired trash rows (older than 30 days) are physically purged.
	if _, err := st.DB.Exec(`UPDATE playbook_scripts SET deleted_at = ? WHERE id = 's-expired'`, old); err != nil {
		t.Fatal(err)
	}
	if _, err := st.DB.Exec(`UPDATE playbook_scripts SET deleted_at = ? WHERE id = 's-expired'`, "2020-01-01T00:00:00.000Z"); err != nil {
		t.Fatal(err)
	}
	purged, err := st.PurgeExpiredTrash("2024-01-01T00:00:00.000Z")
	if err != nil || purged < 1 {
		t.Fatalf("expired purge expected >=1, got %d err=%v", purged, err)
	}
	if _, err := st.GetPlaybookScript("s-expired"); err == nil {
		t.Fatal("expired script should be purged")
	}

	// Product rules_json round-trip.
	prod, _ := st.GetPlaybookProduct(pid)
	prod.RulesJSON = `{"version":1}`
	if err := st.UpdatePlaybookProduct(prod); err != nil {
		t.Fatal(err)
	}
	if got, _ := st.GetPlaybookProduct(pid); got.RulesJSON != `{"version":1}` {
		t.Fatalf("rules_json lost: %+v", got)
	}
	_ = filepath.Clean("")
}
