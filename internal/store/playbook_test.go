package store

import (
	"errors"
	"testing"
)

func TestPlaybookStorageFactRevisionAndIdeas(t *testing.T) {
	st, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()

	now := NowISO()
	prod := PlaybookProductRow{
		ID:             "prod-1",
		Name:           "40cm 充气圣诞装饰球",
		Code:           "SKU-XMAS-40",
		Market:         "美国 / 英语",
		Platform:       "tiktok",
		AudienceNote:   "周末装饰门厅和玄关的家庭用户",
		AllowedFormats: []string{"产品实测", "对比实验"},
		BlockedFormats: []string{"明星背书", "街头访谈"},
		FactRevision:   1,
		CreatedAt:      now,
		UpdatedAt:      now,
	}
	if err := st.InsertPlaybookProduct(prod); err != nil {
		t.Fatalf("insert product: %v", err)
	}

	// Upsert major fact change bumps revision from 1 to 2 and logs change.
	rev, chg, err := st.UpsertPlaybookFact("prod-1", 1, PlaybookFactRow{
		ProductID:  "prod-1",
		FieldKey:   "size",
		ValueText:  "直径 40cm",
		Status:     "confirmed",
		SourceNote: "卷尺实测",
		UpdatedAt:  now,
	}, "chg-1", 1)
	if err != nil || rev != 2 || chg == nil || chg.Revision != 2 {
		t.Fatalf("upsert fact rev=%d chg=%+v err=%v", rev, chg, err)
	}

	// Stale expected revision must conflict.
	if _, _, err := st.UpsertPlaybookFact("prod-1", 1, PlaybookFactRow{
		ProductID: "prod-1", FieldKey: "material", ValueText: "PVC", Status: "provided",
	}, "chg-2", 2); !errors.Is(err, ErrConflict) {
		t.Fatalf("expected ErrConflict, got %v", err)
	}

	// Idea created at revision 1 becomes stale after revision 2.
	if err := st.InsertPlaybookIdea(PlaybookIdeaRow{
		ID:              "idea-1",
		ProductID:       "prod-1",
		Code:            "C01",
		IdeaJSON:        `{"audience":"家庭用户","factKeys":["size"]}`,
		ScoresJSON:      `{"audience":2,"hook":2,"proof":2,"purchase":2,"feasibility":2}`,
		State:           "active",
		ReviewedFactRev: 1,
		CreatedAt:       now,
		UpdatedAt:       now,
	}); err != nil {
		t.Fatalf("insert idea: %v", err)
	}

	pCount, iCount, staleCount := st.CountPlaybookSummary()
	if pCount != 1 || iCount != 1 || staleCount != 1 {
		t.Fatalf("summary = (%d, %d, %d), want (1, 1, 1)", pCount, iCount, staleCount)
	}
}
