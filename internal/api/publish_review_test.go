package api

import (
	"net/http"
	"strings"
	"testing"

	"mediadesk-go/internal/store"
)

type reviewFixture struct {
	s                        *Server
	h                        http.Handler
	project, account, record string
}

func seedReview(t *testing.T) reviewFixture {
	t.Helper()
	st, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st.Close() })
	root := t.TempDir()
	s := &Server{Store: st, Secrets: store.NewSecrets(root), UserDataDir: root}
	h := s.Handler()
	a := mustData(t, call(t, h, "accounts.create", map[string]any{"name": "甲", "learnedNotes": "原笔记\n保留提问"}))["id"].(string)
	p := mustData(t, call(t, h, "projects.create", map[string]any{"title": "本期", "accountId": a}))["id"].(string)
	mustData(t, call(t, h, "script.save", p, map[string]any{"content": "初稿"}))
	r := mustData(t, call(t, h, "publish.createRecord", map[string]any{"projectId": p, "platform": "douyin", "status": "exported", "metrics": map[string]any{"views": 12}}))["id"].(string)
	return reviewFixture{s, h, p, a, r}
}

func (f reviewFixture) proposal(t *testing.T) map[string]any {
	t.Helper()
	scope, err := f.s.reviewScope(f.s.Store.DB, f.record)
	if err != nil {
		t.Fatal(err)
	}
	return map[string]any{"recordId": f.record, "projectId": f.project, "accountId": f.account,
		"accountName": "甲", "expectedNotes": "原笔记\n保留提问", "contextVersion": scope.version,
		"rules": []string{"保留提问", "展示结果", " 展示结果 ", "短句\n展示结果"}, "confirmed": true}
}

func TestPublishReviewExplicitAppendIsIdempotent(t *testing.T) {
	f := seedReview(t)
	input := f.proposal(t)
	for key, value := range map[string]any{"confirmed": false, "accountId": "乙", "projectId": "错误项目", "accountName": "其他账号", "contextVersion": "过期"} {
		valid := input[key]
		input[key] = value
		if call(t, f.h, "publish.appendReviewRules", input).OK {
			t.Fatalf("accepted %s", key)
		}
		input[key] = valid
	}
	for _, expected := range []float64{2, 0} {
		result := mustData(t, call(t, f.h, "publish.appendReviewRules", input))
		if result["added"] != expected {
			t.Fatalf("duplicate append or missing rule: %v", result)
		}
	}
	acct, _ := f.s.getAccount(f.account)
	if acct.LearnedNotes != "原笔记\n保留提问\n展示结果\n短句" {
		t.Fatalf("notes changed: %q", acct.LearnedNotes)
	}
	if call(t, f.h, "publish.confirm", f.record, []string{"a rule"}).OK {
		t.Fatal("rule array used as publication confirmation")
	}
	row, _ := f.s.getPublishRecord(f.record)
	if row.Status != "exported" || row.PublishedAt != nil {
		t.Fatalf("review marked as published: %+v", row)
	}
}

func TestPublishReviewOriginalNotesAndChangesWin(t *testing.T) {
	f := seedReview(t)
	input := f.proposal(t)
	mustData(t, call(t, f.h, "accounts.update", f.account, map[string]any{"learnedNotes": "另一个窗口的新笔记"}))
	if call(t, f.h, "publish.appendReviewRules", input).OK {
		t.Fatal("stale notes accepted")
	}
	input["expectedNotes"] = "另一个窗口的新笔记"
	mustData(t, call(t, f.h, "script.save", f.project, map[string]any{"content": "新稿"}))
	if call(t, f.h, "publish.appendReviewRules", input).OK {
		t.Fatal("stale manuscript accepted")
	}
	input = f.proposal(t)
	input["expectedNotes"] = "另一个窗口的新笔记"
	row, _ := f.s.getPublishRecord(f.record)
	// Force the same mtime: check content, not just the millisecond clock.
	if _, err := f.s.Store.DB.Exec("UPDATE publish_records SET review_notes = '新备注' WHERE id = ?", f.record); err != nil {
		t.Fatal(err)
	}
	if call(t, f.h, "publish.appendReviewRules", input).OK {
		t.Fatal("stale metrics accepted")
	}
	if call(t, f.h, "publish.updateRecord", f.record, map[string]any{"expectedReviewVersion": row.ReviewVersion, "reviewNotes": "覆盖"}).OK {
		t.Fatal("overwrote newer note")
	}
	got, _ := f.s.getPublishRecord(f.record)
	acct, _ := f.s.getAccount(f.account)
	if got.ReviewNotes != "新备注" || acct.LearnedNotes != "另一个窗口的新笔记" {
		t.Fatal("newer edits were lost")
	}
}

func TestPublishReviewManualRetryUsesOriginalEntry(t *testing.T) {
	f := seedReview(t)
	input := map[string]any{"projectId": f.project, "requestId": strings.Repeat("ab", 16), "platform": "channels", "status": "published", "publishedAt": "2026-01-01T00:00:00Z"}
	first := mustData(t, call(t, f.h, "publish.createRecord", input))
	second := mustData(t, call(t, f.h, "publish.createRecord", input))
	if first["id"] != second["id"] {
		t.Fatal("lost ACK duplicated registration")
	}
	input["platform"] = "douyin"
	if call(t, f.h, "publish.createRecord", input).OK {
		t.Fatal("changed payload reused existing registration")
	}
	input["requestId"] = strings.Repeat("cd", 16)
	third := mustData(t, call(t, f.h, "publish.createRecord", input))
	if third["id"] == first["id"] {
		t.Fatal("distinct registration was swallowed")
	}
}
