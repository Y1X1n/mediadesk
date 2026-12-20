package watcher

import (
	"context"
	"os"
	"path/filepath"
	"sync"
	"testing"
	"time"
)

func TestDropzoneStabilityFilterAndAutomaticProcessing(t *testing.T) {
	root := t.TempDir()
	var mu sync.Mutex
	radar := []string{}
	cuts := []string{}
	events := 0
	w := New(root, 20*time.Millisecond, 25*time.Millisecond, Callbacks{
		HandleRadar: func(rf ReadyFile) error {
			mu.Lock()
			radar = append(radar, rf.Name)
			mu.Unlock()
			return os.Remove(rf.Path)
		},
		HandleCutReview: func(rf ReadyFile) error {
			mu.Lock()
			cuts = append(cuts, rf.Name)
			mu.Unlock()
			return os.Remove(rf.Path)
		},
		OnEvent: func(kind string, payload map[string]any) {
			mu.Lock()
			events++
			mu.Unlock()
		},
	})
	radarDir := filepath.Join(root, "04_待处理投递_dropzone", "radar-drop")
	cutDir := filepath.Join(root, "04_待处理投递_dropzone", "cuts-review")
	// 1) Half-copied file: size changes between scans must reset stability window.
	mp4 := filepath.Join(radarDir, "clip.mp4")
	if err := os.WriteFile(mp4, []byte("part-1"), 0o644); err != nil {
		t.Fatal(err)
	}
	urlFile := filepath.Join(radarDir, "ref.url")
	if err := os.WriteFile(urlFile, []byte("https://www.douyin.com/video/123\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(radarDir, "ignore.exe"), []byte("nope"), 0o644); err != nil {
		t.Fatal(err)
	}
	cut := filepath.Join(cutDir, "S01_V1.mp4")
	if err := os.WriteFile(cut, []byte("cut-bytes"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(cutDir, "notes.txt"), []byte("ignored"), 0o644); err != nil {
		t.Fatal(err)
	}
	if res := w.ScanOnce(); len(res) != 0 {
		t.Fatalf("fresh files must wait for size stability, got %+v", res)
	}
	time.Sleep(10 * time.Millisecond)
	f, _ := os.OpenFile(mp4, os.O_APPEND|os.O_WRONLY, 0o644)
	_, _ = f.WriteString("-part-2")
	_ = f.Close()
	if res := w.ScanOnce(); len(res) != 0 {
		t.Fatalf("size change must reset stability timer, got %+v", res)
	}
	time.Sleep(45 * time.Millisecond)
	res := w.ScanOnce()
	if len(res) != 3 {
		t.Fatalf("expected 3 ready files (mp4/url/cut), got %+v", res)
	}
	mu.Lock()
	gotRadar := append([]string{}, radar...)
	gotCuts := append([]string{}, cuts...)
	gotEvents := events
	mu.Unlock()
	if len(gotRadar) != 2 || len(gotCuts) != 1 || gotCuts[0] != "S01_V1.mp4" {
		t.Fatalf("callbacks wrong radar=%v cuts=%v", gotRadar, gotCuts)
	}
	if _, err := os.Stat(filepath.Join(cutDir, "notes.txt")); err != nil {
		t.Fatal("unsupported extension must be left untouched")
	}
	// Files removed by callbacks should not be processed twice.
	if res2 := w.ScanOnce(); len(res2) != 0 {
		t.Fatalf("processed files should not repeat, got %+v", res2)
	}
	if gotEvents == 0 {
		t.Fatal("scan events not emitted")
	}
	st := w.Status()
	if st.Processed != 3 || st.Failed != 0 {
		t.Fatalf("status counters wrong: %+v", st)
	}
}

func TestDropzoneStartWatchesInBackgroundAndFailureIsolated(t *testing.T) {
	root := t.TempDir()
	done := make(chan string, 2)
	attempts := 0
	w := New(root, 20*time.Millisecond, 20*time.Millisecond, Callbacks{
		HandleRadar: func(rf ReadyFile) error {
			attempts++
			done <- rf.Name
			return os.Remove(rf.Path)
		},
		HandleCutReview: func(rf ReadyFile) error {
			return os.ErrInvalid
		},
	})
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	w.Start(ctx)
	if !w.Status().Running {
		t.Fatal("watcher should be running after Start")
	}
	if err := os.WriteFile(filepath.Join(root, "04_待处理投递_dropzone", "radar-drop", "auto.webm"), []byte("video"), 0o644); err != nil {
		t.Fatal(err)
	}
	select {
	case name := <-done:
		if name != "auto.webm" {
			t.Fatalf("unexpected processed file: %s", name)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("background watcher did not process dropped file")
	}
	// A failing cut callback is recorded and ignored for same file size instead of spinning.
	if err := os.WriteFile(filepath.Join(root, "04_待处理投递_dropzone", "cuts-review", "broken.mp4"), []byte("cut"), 0o644); err != nil {
		t.Fatal(err)
	}
	time.Sleep(200 * time.Millisecond)
	st := w.Status()
	if st.Failed < 1 {
		t.Fatalf("failing cut should be recorded: %+v", st)
	}
	w.Stop()
	if w.Status().Running {
		t.Fatal("watcher should stop")
	}
}
