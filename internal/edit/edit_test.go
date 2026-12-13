package edit

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestMergeRanges(t *testing.T) {
	got := MergeRanges([]Range{
		{StartMs: 200, EndMs: 300},
		{StartMs: 0, EndMs: 100},
		{StartMs: 50, EndMs: 150},
		{StartMs: 300, EndMs: 400},
		{StartMs: 500, EndMs: 500},
	})
	want := []Range{{StartMs: 0, EndMs: 150}, {StartMs: 200, EndMs: 400}}
	if len(got) != len(want) {
		t.Fatalf("merge len=%d got=%v", len(got), got)
	}
	for i := range want {
		if got[i] != want[i] {
			t.Fatalf("merge[%d]=%+v want %+v", i, got[i], want[i])
		}
	}
}

func TestSubtractAndClampRanges(t *testing.T) {
	base := Range{StartMs: 0, EndMs: 1000}
	got := SubtractRanges(base, []Range{
		{StartMs: 100, EndMs: 200},
		{StartMs: 150, EndMs: 250},
		{StartMs: 300, EndMs: 400},
		{StartMs: 900, EndMs: 1500},
	})
	want := []Range{{0, 100}, {250, 300}, {400, 900}}
	if len(got) != len(want) {
		t.Fatalf("subtract=%v", got)
	}
	for i := range want {
		if got[i] != want[i] {
			t.Fatalf("subtract[%d]=%+v want %+v", i, got[i], want[i])
		}
	}
	if r, ok := ClampRange(Range{StartMs: -50, EndMs: 1200}, 1000); !ok || r != (Range{0, 1000}) {
		t.Fatalf("clamp=%+v ok=%v", r, ok)
	}
	if _, ok := ClampRange(Range{StartMs: 1000, EndMs: 1200}, 1000); ok {
		t.Fatal("empty clamp should be dropped")
	}
}

func TestBuildKeepRanges(t *testing.T) {
	opts := CleanOptions{JoinGapMs: 0, MinClipMs: 50}
	keep, err := BuildKeepRanges(1000, []Range{{100, 200}, {300, 400}}, opts)
	if err != nil {
		t.Fatal(err)
	}
	want := []Range{{0, 100}, {200, 300}, {400, 1000}}
	if len(keep) != len(want) {
		t.Fatalf("keep=%v", keep)
	}
	for i := range want {
		if keep[i] != want[i] {
			t.Fatalf("keep[%d]=%+v want %+v", i, keep[i], want[i])
		}
	}

	// Tiny removal gaps are bridged.
	keep, err = BuildKeepRanges(1000, []Range{{450, 500}}, CleanOptions{JoinGapMs: 80, MinClipMs: 50})
	if err != nil || len(keep) != 1 || keep[0] != (Range{0, 1000}) {
		t.Fatalf("join gap keep=%v err=%v", keep, err)
	}

	// Tiny kept islands are dropped.
	keep, err = BuildKeepRanges(1000, []Range{{100, 200}}, CleanOptions{MinClipMs: 400})
	if err != nil || len(keep) != 1 || keep[0] != (Range{200, 1000}) {
		t.Fatalf("min clip keep=%v err=%v", keep, err)
	}

	if _, err := BuildKeepRanges(1000, []Range{{0, 1000}}, opts); err == nil {
		t.Fatal("expected empty-cut error")
	}
	if _, err := BuildKeepRanges(0, nil, opts); err == nil {
		t.Fatal("expected zero-duration error")
	}
}

func TestFindFillerSpans(t *testing.T) {
	words := []string{"嗯", "嗯嗯", "那个", "这个", "就是", "um", "uh", "you know"}
	text := "嗯嗯，那个内容就是很好 um, but album uh you know"
	spans := FindFillerSpans(text, words)
	got := make([]string, 0, len(spans))
	runes := []rune(text)
	for _, sp := range spans {
		got = append(got, string(runes[sp.Start:sp.End]))
	}
	joined := strings.Join(got, "|")
	if !strings.Contains(joined, "嗯嗯") {
		t.Fatalf("missing long CJK filler: %s", joined)
	}
	if strings.Contains(joined, "那个") {
		t.Fatalf("那个内容 should not be treated as a filler: %s", joined)
	}
	if !strings.Contains(joined, "就是") || !strings.Contains(joined, "um") || !strings.Contains(joined, "uh") || !strings.Contains(joined, "you know") {
		t.Fatalf("missing fillers: %s", joined)
	}
	if strings.Contains(joined, "album") || strings.Contains(joined, "um,") {
		t.Fatalf("ASCII boundary handling failed: %s", joined)
	}

	// Punctuation after 那个 makes it a filler.
	if spans := FindFillerSpans("那个，我们走", words); len(spans) != 1 || spans[0] != (Span{0, 2}) {
		t.Fatalf("那个， spans=%v", spans)
	}
	// Case-insensitive ASCII.
	if spans := FindFillerSpans("Um hello", words); len(spans) != 1 {
		t.Fatalf("case-insensitive um spans=%v", spans)
	}
}

func TestCleanCuesSplitsAndRemoves(t *testing.T) {
	cues := []Cue{
		{ID: "c1", StartMs: 0, EndMs: 6000, Text: "今天 嗯 很好", Enabled: true},
		{ID: "c2", StartMs: 6000, EndMs: 7000, Text: "嗯", Enabled: true},
	}
	cleaned, removals, count := CleanCues(cues, []string{"嗯"}, 0)
	if count != 2 {
		t.Fatalf("filler count=%d", count)
	}
	if len(cleaned) != 2 {
		t.Fatalf("cleaned=%v", cleaned)
	}
	if cleaned[0].Text != "今天" || cleaned[1].Text != "很好" {
		t.Fatalf("split text=%q / %q", cleaned[0].Text, cleaned[1].Text)
	}
	if cleaned[0].ID != "c1" || cleaned[1].ID == "" {
		t.Fatalf("ids=%q %q", cleaned[0].ID, cleaned[1].ID)
	}
	if len(removals) != 2 {
		t.Fatalf("removals=%v", removals)
	}
	for _, r := range removals {
		if r.Reason != ReasonFiller || r.EndMs <= r.StartMs {
			t.Fatalf("bad removal %+v", r)
		}
	}
}

func TestRemoveCueText(t *testing.T) {
	cue := Cue{ID: "c1", StartMs: 0, EndMs: 4000, Text: "一二三四", Enabled: true}
	pieces, removals, err := RemoveCueText(cue, 1, 3, 0)
	if err != nil {
		t.Fatal(err)
	}
	if len(pieces) != 2 || pieces[0].Text != "一" || pieces[1].Text != "四" {
		t.Fatalf("pieces=%+v", pieces)
	}
	if len(removals) != 1 || removals[0].Reason != ReasonManual {
		t.Fatalf("removals=%+v", removals)
	}
	if _, _, err := RemoveCueText(cue, 2, 2, 0); err == nil {
		t.Fatal("expected invalid range error")
	}
}

func TestParseSilenceOutput(t *testing.T) {
	stderr := `
[silencedetect @ 0x1] silence_start: 1.0
[silencedetect @ 0x1] silence_end: 2.5 | silence_duration: 1.5
[silencedetect @ 0x1] silence_start: 8.0
`
	got := ParseSilenceOutput(stderr, 10000)
	want := []Range{{1000, 2500}, {8000, 10000}}
	if len(got) != len(want) {
		t.Fatalf("silence=%v", got)
	}
	for i := range want {
		if got[i] != want[i] {
			t.Fatalf("silence[%d]=%+v want %+v", i, got[i], want[i])
		}
	}
	if got := ParseSilenceOutput("silence_end: 3.0", 10000); len(got) != 0 {
		t.Fatalf("stray end should be ignored: %v", got)
	}
}

func TestSubtitleEscaping(t *testing.T) {
	if got := EscapeASSText("{tag}\nline\\"); got != `\{tag\}\Nline\\` {
		t.Fatalf("ass escape=%q", got)
	}
	if got := EscapeSRTText("a\r\n\r\nb\x00"); got != "a b" {
		t.Fatalf("srt escape=%q", got)
	}
	srt := FormatSRT([]SRTCue{{StartMs: 0, EndMs: 1500, Text: "第一句\n第二行"}})
	if !strings.Contains(srt, "00:00:00,000 --> 00:00:01,500") || !strings.Contains(srt, "第一句 第二行") {
		t.Fatalf("srt=%q", srt)
	}
	if ASSTimestamp(3661234) != "1:01:01.23" {
		t.Fatalf("ass ts=%s", ASSTimestamp(3661234))
	}
	if got := assColor("#FF0000", ""); got != "&H000000FF" {
		t.Fatalf("red=%s", got)
	}
	if got := assColor("#00FF0080", ""); got != "&H7F00FF00" {
		t.Fatalf("alpha=%s", got)
	}
	if got := assColor("bogus", "&H00FFFFFF"); got != "&H00FFFFFF" {
		t.Fatalf("fallback=%s", got)
	}

	style := DefaultSubtitleStyle()
	ass := FormatASS([]OutputCue{{StartMs: 0, EndMs: 1200, Text: "你好 {世界}"}}, style, 1080, 1920)
	if !strings.Contains(ass, "PlayResX: 1080") || !strings.Contains(ass, "PlayResY: 1920") {
		t.Fatalf("playres missing:\n%s", ass)
	}
	if !strings.Contains(ass, "你好 \\{世界\\}") {
		t.Fatalf("ass text not escaped:\n%s", ass)
	}
	if !strings.Contains(ass, "Dialogue: 0,0:00:00.00,0:00:01.20") {
		t.Fatalf("dialogue timing wrong:\n%s", ass)
	}
}

func TestBuildOutputCuesRemapsThroughCuts(t *testing.T) {
	tl := Timeline{
		SourceDurationMs: 10000,
		Tracks: []Track{{Kind: TrackVideo, Clips: []Clip{
			{AssetID: "a", InMs: 0, OutMs: 4000, Order: 0},
			{AssetID: "a", InMs: 6000, OutMs: 10000, Order: 1},
		}}},
		Cues: []Cue{
			{ID: "c1", StartMs: 3000, EndMs: 7000, Text: "一二三四", Enabled: true},
			{ID: "c2", StartMs: 0, EndMs: 1000, Text: "禁用", Enabled: false},
		},
	}
	out := BuildOutputCues(tl)
	if len(out) != 2 {
		t.Fatalf("output cues=%+v", out)
	}
	if out[0].StartMs != 3000 || out[0].EndMs != 4000 || out[0].Text != "一" {
		t.Fatalf("piece0=%+v", out[0])
	}
	if out[1].StartMs != 4000 || out[1].EndMs != 5000 || out[1].Text != "四" {
		t.Fatalf("piece1=%+v", out[1])
	}
}

func TestRebuildTimeline(t *testing.T) {
	tl := Timeline{
		ProjectID:        "p1",
		PrimaryAssetID:   "a1",
		SourceDurationMs: 10000,
		Cues: []Cue{
			{ID: "c1", StartMs: 0, EndMs: 4000, Text: "保留一", Enabled: true},
			{ID: "c2", StartMs: 4000, EndMs: 6000, Text: "删掉", Enabled: false},
			{ID: "c3", StartMs: 6000, EndMs: 10000, Text: "保留二", Enabled: true},
		},
		Removed: []Removal{{Range: Range{2000, 2500}, Reason: ReasonFiller}},
		CleanOptions: CleanOptions{
			RemoveSilence: false, JoinGapMs: 0, MinClipMs: 50, CutPaddingMs: 0,
			FillerWords: DefaultFillerWords, SilenceMinDurationMs: 450,
		},
	}
	if err := Rebuild(&tl); err != nil {
		t.Fatal(err)
	}
	video := primaryTrack(&tl, TrackVideo)
	audio := primaryTrack(&tl, TrackAudio)
	if video == nil || audio == nil || len(video.Clips) != 3 || len(audio.Clips) != 3 {
		t.Fatalf("tracks=%+v", tl.Tracks)
	}
	want := []Range{{0, 2000}, {2500, 4000}, {6000, 10000}}
	for i, w := range want {
		if video.Clips[i].InMs != w.StartMs || video.Clips[i].OutMs != w.EndMs {
			t.Fatalf("clip[%d]=%+v want %+v", i, video.Clips[i], w)
		}
	}
	if tl.Stats.OutputDurationMs != 7500 || tl.Stats.RemovedMs != 2500 {
		t.Fatalf("stats=%+v", tl.Stats)
	}
	if tl.Stats.RemovedFillerMs != 500 || tl.Stats.RemovedCueMs != 2000 {
		t.Fatalf("reason stats=%+v", tl.Stats)
	}
	if tl.Stats.FillerCount != 1 || tl.Stats.SilenceCount != 0 {
		t.Fatalf("counts=%+v", tl.Stats)
	}
}

func TestCueEnabledDefaultsTrue(t *testing.T) {
	var cue Cue
	if err := json.Unmarshal([]byte(`{"id":"x","startMs":0,"endMs":100,"text":"hi"}`), &cue); err != nil {
		t.Fatal(err)
	}
	if !cue.Enabled {
		t.Fatal("missing enabled should default to true")
	}
	if err := json.Unmarshal([]byte(`{"id":"x","enabled":false}`), &cue); err != nil {
		t.Fatal(err)
	}
	if cue.Enabled {
		t.Fatal("explicit false must be preserved")
	}
}

func TestValidateRenderSettings(t *testing.T) {
	if err := validateRenderSettings(DefaultRenderSettings()); err != nil {
		t.Fatal(err)
	}
	bad := DefaultRenderSettings()
	bad.Width = 1921
	if err := validateRenderSettings(bad); err == nil {
		t.Fatal("odd width should be rejected")
	}
	bad = DefaultRenderSettings()
	bad.Preset = "evil; rm -rf"
	if err := validateRenderSettings(bad); err == nil {
		t.Fatal("unknown preset should be rejected")
	}
}

func TestComputeStatsOverlappingReasons(t *testing.T) {
	tl := Timeline{
		ProjectID:        "p-overlap",
		PrimaryAssetID:   "a1",
		SourceDurationMs: 2000,
		Cues: []Cue{
			{ID: "c1", StartMs: 0, EndMs: 1000, Text: "删掉", Enabled: false},
		},
		Removed: []Removal{{Range: Range{500, 1500}, Reason: ReasonFiller}},
		CleanOptions: CleanOptions{
			RemoveSilence: false, JoinGapMs: 0, MinClipMs: 1, CutPaddingMs: 0,
			FillerWords: DefaultFillerWords, SilenceMinDurationMs: 450,
		},
	}
	if err := Rebuild(&tl); err != nil {
		t.Fatal(err)
	}
	if tl.Stats.RemovedMs != 1500 {
		t.Fatalf("RemovedMs=%d", tl.Stats.RemovedMs)
	}
	if tl.Stats.RemovedCueMs != 1000 || tl.Stats.RemovedFillerMs != 500 {
		t.Fatalf("overlap attribution=%+v", tl.Stats)
	}
	if sum := tl.Stats.RemovedCueMs + tl.Stats.RemovedFillerMs + tl.Stats.RemovedSilenceMs + tl.Stats.RemovedManualMs; sum != tl.Stats.RemovedMs {
		t.Fatalf("category sum=%d removed=%d", sum, tl.Stats.RemovedMs)
	}
}

func TestFormatASSZeroStyleOverrides(t *testing.T) {
	style := DefaultSubtitleStyle()
	style.OutlineWidth = 0
	style.Shadow = 0
	style.MarginV = 0
	ass := FormatASS([]OutputCue{{StartMs: 0, EndMs: 1000, Text: "x"}}, style, 1920, 1080)
	if !strings.Contains(ass, ",1,0,0,2,40,40,0,1") {
		t.Fatalf("zero outline/shadow/margin not honored:\n%s", ass)
	}
}

func TestProbeSecondsValue(t *testing.T) {
	cases := []struct {
		in   any
		want float64
	}{
		{float64(12.5), 12.5},
		{"8.25", 8.25},
		{json.Number("3.5"), 3.5},
		{"bogus", 0},
		{nil, 0},
	}
	for _, c := range cases {
		if got := probeSecondsValue(c.in); got != c.want {
			t.Fatalf("probeSecondsValue(%v)=%v want %v", c.in, got, c.want)
		}
	}
}

func TestCancelRenderTerminalJob(t *testing.T) {
	m := NewManager(nil)
	called := false
	m.jobs["done"] = &renderJobState{
		job:    RenderJob{ID: "done", Status: "succeeded"},
		cancel: func() { called = true },
	}
	if !m.CancelRender("done") {
		t.Fatal("existing job should report true")
	}
	if called {
		t.Fatal("terminal job must not be cancelled")
	}
	if m.jobs["done"].job.Status != "succeeded" {
		t.Fatalf("terminal status changed to %q", m.jobs["done"].job.Status)
	}

	m.jobs["running"] = &renderJobState{
		job:    RenderJob{ID: "running", Status: "running"},
		cancel: func() { called = true },
	}
	if !m.CancelRender("running") || !called || m.jobs["running"].job.Status != "cancelling" {
		t.Fatalf("running job not cancelled: %+v", m.jobs["running"].job)
	}
}
