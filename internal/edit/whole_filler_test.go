package edit

import "testing"

func TestWholeFillerCueSurvivesRepeatCleanAndRestore(t *testing.T) {
	mgr, id, _ := newEditTestManager(t)
	yes, no := true, false
	words := []string{"嗯"}
	cues := []Cue{
		{ID: "intro", StartMs: 0, EndMs: 2000, Text: "嗯", Enabled: true},
		{ID: "manual", StartMs: 2000, EndMs: 4000, Text: "手工已剪", Enabled: false},
		{ID: "kept", StartMs: 4000, EndMs: 6000, Text: "保留部分", Enabled: true},
	}
	req := CleanRequest{RemoveSilence: &no, RemoveFillers: &yes, FillerWords: &words, Cues: &cues}
	first, err := mgr.AutoClean(id, req)
	if err != nil {
		t.Fatal(err)
	}
	if len(first.Timeline.Cues) != 2 || first.Timeline.Stats.FillerCount != 1 {
		t.Fatal(first.Timeline)
	}
	// The browser sends only the currently visible cues after leaving and returning.
	loaded, err := mgr.GetTimeline(id)
	if err != nil {
		t.Fatal(err)
	}
	req.Cues = &loaded.Cues
	again, err := mgr.AutoClean(id, req)
	if err != nil {
		t.Fatal(err)
	}
	if again.Timeline.Stats.FillerCount != 1 || again.Timeline.Stats.OutputDurationMs != first.Timeline.Stats.OutputDurationMs {
		t.Fatalf("repeat clean lost cut: %d -> %d", first.Timeline.Stats.OutputDurationMs, again.Timeline.Stats.OutputDurationMs)
	}
	req.Cues = &again.Timeline.Cues
	req.RemoveFillers = &no
	restored, err := mgr.AutoClean(id, req)
	if err != nil {
		t.Fatal(err)
	}
	got := restored.Timeline.Cues
	if len(got) != 3 || got[0].Text != "嗯" || got[0].ID != "intro" || got[0].EndMs != 2000 || got[1].Enabled || got[2].Text != "保留部分" {
		t.Fatalf("incorrect restore: %+v", got)
	}
}
