// Package watcher monitors the local dropzone folders: files are processed
// only after their size stays stable, so half-copied media is never consumed.
package watcher

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"mediadesk-go/internal/workspace"
)

type ReadyFile struct {
	Path string
	Name string
	Dir  string
	Size int64
}

type Callbacks struct {
	HandleRadar     func(ReadyFile) error
	HandleCutReview func(ReadyFile) error
	OnEvent         func(kind string, payload map[string]any)
}

type Result struct {
	Dir    string `json:"dir"`
	File   string `json:"file"`
	Action string `json:"action"`
	Error  string `json:"error,omitempty"`
}

type Status struct {
	Running        bool     `json:"running"`
	Root           string   `json:"root"`
	RadarDir       string   `json:"radarDir"`
	CutsDir        string   `json:"cutsDir"`
	IntervalMs     int64    `json:"intervalMs"`
	StabilityMs    int64    `json:"stabilityMs"`
	Pending        int      `json:"pending"`
	Processed      int      `json:"processed"`
	Failed         int      `json:"failed"`
	LastScanAt     string   `json:"lastScanAt"`
	LastEventAt    string   `json:"lastEventAt"`
	LastError      string   `json:"lastError"`
	RadarFiles     int      `json:"radarFiles"`
	CutReviewFiles int      `json:"cutReviewFiles"`
	RecentResults  []Result `json:"recentResults"`
}

type fileState struct {
	size  int64
	since time.Time
}

type Watcher struct {
	root      string
	interval  time.Duration
	stability time.Duration
	cb        Callbacks

	mu          sync.Mutex
	pending     map[string]fileState
	ignored     map[string]int64
	running     bool
	stopCh      chan struct{}
	processed   int
	failed      int
	lastScanAt  string
	lastEventAt string
	lastError   string
	recent      []Result
}

func New(root string, interval, stability time.Duration, cb Callbacks) *Watcher {
	if interval <= 0 {
		interval = 2 * time.Second
	}
	if stability <= 0 {
		stability = time.Second
	}
	w := &Watcher{
		root: root, interval: interval, stability: stability, cb: cb,
		pending: map[string]fileState{}, ignored: map[string]int64{}, recent: []Result{},
	}
	_ = workspace.EnsureLayout(root)
	return w
}

func (w *Watcher) RadarDir() string {
	return filepath.Join(w.root, workspace.DropzoneRoot, "radar-drop")
}
func (w *Watcher) CutsDir() string {
	return filepath.Join(w.root, workspace.DropzoneRoot, "cuts-review")
}

func (w *Watcher) Start(ctx context.Context) {
	w.mu.Lock()
	if w.running {
		w.mu.Unlock()
		return
	}
	_ = workspace.EnsureLayout(w.root)
	w.running = true
	w.stopCh = make(chan struct{})
	stop := w.stopCh
	w.mu.Unlock()
	go func() {
		ticker := time.NewTicker(w.interval)
		defer ticker.Stop()
		w.ScanOnce()
		for {
			select {
			case <-ctx.Done():
				w.markStopped(stop)
				return
			case <-stop:
				return
			case <-ticker.C:
				w.ScanOnce()
			}
		}
	}()
}

func (w *Watcher) markStopped(stop chan struct{}) {
	w.mu.Lock()
	if w.stopCh == stop {
		w.running = false
	}
	w.mu.Unlock()
}

func (w *Watcher) Stop() {
	w.mu.Lock()
	if w.running && w.stopCh != nil {
		close(w.stopCh)
		w.running = false
	}
	w.mu.Unlock()
}

func allowedRadarFile(name string) bool {
	lower := strings.ToLower(name)
	switch filepath.Ext(lower) {
	case ".mp4", ".mov", ".webm", ".txt", ".url":
		return true
	}
	return false
}

func allowedCutFile(name string) bool {
	lower := strings.ToLower(name)
	ext := filepath.Ext(lower)
	return ext == ".mp4" || ext == ".mov"
}

func skippableName(name string) bool {
	return strings.HasPrefix(name, ".") || strings.HasSuffix(name, ".part") ||
		strings.HasSuffix(name, ".tmp") || strings.HasSuffix(name, "~")
}

func (w *Watcher) scanDir(dir, label string, allowed func(string) bool) ([]Result, int) {
	results := []Result{}
	ready := []ReadyFile{}
	entries, err := os.ReadDir(dir)
	if err != nil {
		return results, 0
	}
	now := time.Now()
	w.mu.Lock()
	present := map[string]bool{}
	count := 0
	for _, entry := range entries {
		if entry.IsDir() || skippableName(entry.Name()) || !allowed(entry.Name()) {
			continue
		}
		full := filepath.Join(dir, entry.Name())
		present[full] = true
		count++
		info, err := entry.Info()
		if err != nil {
			continue
		}
		if size, ok := w.ignored[full]; ok && size == info.Size() {
			continue
		}
		prev, ok := w.pending[full]
		if !ok || prev.size != info.Size() {
			w.pending[full] = fileState{size: info.Size(), since: now}
			continue
		}
		if now.Sub(prev.since) >= w.stability {
			delete(w.pending, full)
			ready = append(ready, ReadyFile{Path: full, Name: entry.Name(), Dir: label, Size: info.Size()})
		}
	}
	for path := range w.ignored {
		if _, err := os.Stat(path); os.IsNotExist(err) {
			delete(w.ignored, path)
		}
	}
	dirPrefix := dir + string(os.PathSeparator)
	for path := range w.pending {
		if strings.HasPrefix(path, dirPrefix) && !present[path] {
			delete(w.pending, path)
		}
	}
	w.mu.Unlock()

	for _, rf := range ready {
		var err error
		if label == "radar-drop" {
			if w.cb.HandleRadar != nil {
				err = w.cb.HandleRadar(rf)
			}
		} else {
			if w.cb.HandleCutReview != nil {
				err = w.cb.HandleCutReview(rf)
			}
		}
		res := Result{Dir: label, File: rf.Name, Action: "processed"}
		if err != nil {
			res.Action, res.Error = "failed", err.Error()
		}
		results = append(results, res)
	}
	return results, count
}

// ScanOnce performs one incremental scan over both dropzone folders.
func (w *Watcher) ScanOnce() []Result {
	_ = workspace.EnsureLayout(w.root)
	radar, radarCount := w.scanDir(w.RadarDir(), "radar-drop", allowedRadarFile)
	cuts, cutCount := w.scanDir(w.CutsDir(), "cuts-review", allowedCutFile)
	results := append(radar, cuts...)
	nowISO := time.Now().UTC().Format("2006-01-02T15:04:05.000Z")
	w.mu.Lock()
	w.lastScanAt = nowISO
	for _, res := range results {
		if res.Error != "" {
			w.failed++
			w.lastError = res.Error
			full := filepath.Join(w.RadarDir(), res.File)
			if res.Dir == "cuts-review" {
				full = filepath.Join(w.CutsDir(), res.File)
			}
			if info, err := os.Stat(full); err == nil {
				w.ignored[full] = info.Size()
			}
		} else {
			w.processed++
			w.lastEventAt = nowISO
		}
	}
	w.recent = append(results, w.recent...)
	if len(w.recent) > 6 {
		w.recent = w.recent[:6]
	}
	lastScan := w.lastScanAt
	w.mu.Unlock()
	if w.cb.OnEvent != nil {
		w.cb.OnEvent("dropzone-scan", map[string]any{
			"results": results, "radarFiles": radarCount, "cutReviewFiles": cutCount, "lastScanAt": lastScan,
		})
	}
	return results
}

func (w *Watcher) Status() Status {
	countDir := func(dir string, allowed func(string) bool) int {
		entries, err := os.ReadDir(dir)
		if err != nil {
			return 0
		}
		n := 0
		for _, e := range entries {
			if !e.IsDir() && !skippableName(e.Name()) && allowed(e.Name()) {
				n++
			}
		}
		return n
	}
	w.mu.Lock()
	defer w.mu.Unlock()
	recent := append([]Result{}, w.recent...)
	if recent == nil {
		recent = []Result{}
	}
	return Status{
		Running: w.running, Root: w.root, RadarDir: w.RadarDir(), CutsDir: w.CutsDir(),
		IntervalMs: w.interval.Milliseconds(), StabilityMs: w.stability.Milliseconds(),
		Pending: len(w.pending), Processed: w.processed, Failed: w.failed,
		LastScanAt: w.lastScanAt, LastEventAt: w.lastEventAt, LastError: w.lastError,
		RadarFiles: countDir(w.RadarDir(), allowedRadarFile), CutReviewFiles: countDir(w.CutsDir(), allowedCutFile),
		RecentResults: recent,
	}
}

// PendingCount exposes how many files are awaiting size stabilization.
func (w *Watcher) PendingCount() int {
	w.mu.Lock()
	defer w.mu.Unlock()
	return len(w.pending)
}
