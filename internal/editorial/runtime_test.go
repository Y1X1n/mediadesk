package editorial

import (
	"mediadesk-go/internal/store"
	"strings"
	"testing"
	"time"
)

func TestScheduleScopeAndMissedTime(t *testing.T) {
	db, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	s := Service{DB: db.DB}
	v, err := s.Write(t.Context(), "profile", Input{RequestID: id(), Profile: Profile{Name: "题目", Business: "业务"}}, false)
	if err != nil {
		t.Fatal(err)
	}
	at := time.Date(2026, 9, 8, 1, 30, 0, 0, time.UTC)
	s.Tick(at)
	a, err := s.load(v.TrackID)
	if err != nil || a.Revision != 1 || len(a.Runs) > 0 {
		t.Fatal("default schedule ran")
	}
	cfg := Schedule{Clock: "08:00", Zone: "Asia/Shanghai", Executor: "writer", Enabled: true, Limit: 2}
	if s.schedule(a, cfg) == nil {
		t.Fatal("accepted missing model authorization")
	}
	a.Schedule = cfg
	a.Revision++
	if err = s.commit(a, Input{RequestID: id()}, "test", Result{}); err != nil {
		t.Fatal(err)
	}
	s.Tick(at)
	s.Tick(at)
	a, err = s.load(v.TrackID)
	if err != nil || a.Revision != 3 || a.Schedule.Day != "2026-09-08" || !strings.Contains(a.Schedule.Status, "跳过") {
		t.Fatalf("missed time %v %v", a.Schedule, err)
	}
	s.Tick(at.Add(22*time.Hour + 30*time.Minute))
	a, _ = s.load(v.TrackID)
	if a.Revision != 4 || len(a.Runs) != 0 || !strings.Contains(a.Schedule.Status, "授权") {
		t.Fatal("ran without permission")
	}
}
func TestParagraphComparison(t *testing.T) {
	for _, p := range [][2]string{{"第一段\n\n保留\n最后", "修改\n\n保留\n末段"}, {"", "开头\n第二行\n"}, {"长句\r\n原文", "长句\r\n换句"}, {"保持原样", "保持原样"}} {
		var orig, newText strings.Builder
		for _, v := range changes(p[0], p[1]) {
			orig.WriteString(v.Before)
			newText.WriteString(v.After)
		}
		if orig.String() != p[0] || newText.String() != p[1] {
			t.Fatal(p)
		}
	}
}
