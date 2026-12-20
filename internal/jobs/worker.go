// Package jobs runs the durable task queue: rate-limited, resumable, never bypassing limits.
package jobs

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"sync"
	"time"

	"mediadesk-go/internal/store"
)

// Handler executes one job item. Returning an error classifies via Classify.
type Handler func(ctx context.Context, job store.Job, item store.JobItem) error

type Service struct {
	st       *store.Store
	mu       sync.Mutex
	handlers map[string]Handler
	stop     chan struct{}
	stopped  bool
	interval time.Duration
	minGap   time.Duration
	lastRun  map[string]time.Time
}

func New(st *store.Store) *Service {
	return &Service{st: st, handlers: map[string]Handler{}, stop: make(chan struct{}),
		interval: 5 * time.Second, minGap: time.Second, lastRun: map[string]time.Time{}}
}

func (s *Service) Register(typ string, h Handler) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.handlers[typ] = h
}

// Classify maps an error to a stable code; auth/ratelimit must stop, not retry.
func Classify(err error) string {
	if err == nil {
		return ""
	}
	msg := strings.ToLower(err.Error())
	switch {
	case errors.Is(err, context.Canceled):
		return store.ErrCodeNetwork
	case strings.Contains(msg, "401"), strings.Contains(msg, "403"), strings.Contains(msg, "unauthorized"), strings.Contains(msg, "forbidden"):
		return store.ErrCodeAuth
	case strings.Contains(msg, "429"), strings.Contains(msg, "rate"), strings.Contains(msg, "too many"):
		return store.ErrCodeRateLimit
	case strings.Contains(msg, "404"), strings.Contains(msg, "not found"):
		return store.ErrCodeNotFound
	case strings.Contains(msg, "timeout"), strings.Contains(msg, "connection"), strings.Contains(msg, "network"), strings.Contains(msg, "eof"):
		return store.ErrCodeNetwork
	case strings.Contains(msg, "parse"), strings.Contains(msg, "json"), strings.Contains(msg, "decode"):
		return store.ErrCodeParse
	default:
		return store.ErrCodeParse
	}
}

func (s *Service) Start(ctx context.Context) {
	if n, err := s.st.RecoverInterrupted(); err == nil && n > 0 {
		// Interrupted jobs stay resumable from their saved cursor; no auto re-write.
		_ = n
	}
	go s.loop(ctx)
}

func (s *Service) Stop() {
	s.mu.Lock()
	defer s.mu.Unlock()
	if !s.stopped {
		s.stopped = true
		close(s.stop)
	}
}

func (s *Service) loop(ctx context.Context) {
	t := time.NewTicker(s.interval)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-s.stop:
			return
		case <-t.C:
			s.sweep(ctx)
		}
	}
}

func (s *Service) sweep(ctx context.Context) {
	due, err := s.st.DueJobs(store.NowISO(), 8)
	if err != nil || len(due) == 0 {
		return
	}
	for _, j := range due {
		s.runJob(ctx, j)
	}
}

func (s *Service) runJob(ctx context.Context, j store.Job) {
	s.mu.Lock()
	h, ok := s.handlers[j.Type]
	gap := s.minGap
	last := s.lastRun[j.SourceID]
	s.mu.Unlock()
	if !ok {
		_ = s.st.SetJobState(j.ID, store.JobFailed, store.ErrCodeUnsupported, "未注册的任务类型："+j.Type, "")
		return
	}
	if wait := gap - time.Since(last); wait > 0 {
		select {
		case <-ctx.Done():
			return
		case <-time.After(wait):
		}
	}
	if err := s.st.MarkJobRunning(j.ID); err != nil {
		return
	}
	items, err := s.st.ListJobItems(j.ID)
	if err != nil {
		_ = s.st.SetJobState(j.ID, store.JobFailed, store.ErrCodeParse, err.Error(), "")
		return
	}
	done, failed := j.Done, 0
	cursor := j.Cursor
	for _, it := range items {
		if it.Status == store.JobDone {
			continue
		}
		if ctx.Err() != nil {
			_ = s.st.SaveCheckpoint(j.ID, cursor, done)
			_ = s.st.SetJobState(j.ID, store.JobInterrupted, "", "", "服务停止，可从检查点恢复")
			return
		}
		s.mu.Lock()
		s.lastRun[j.SourceID] = time.Now()
		s.mu.Unlock()
		_ = s.st.SetJobItem(j.ID, it.WorkID, store.JobRunning, "", "")
		err := h(ctx, j, it)
		if err != nil {
			code := Classify(err)
			_ = s.st.SetJobItem(j.ID, it.WorkID, store.JobFailed, "", err.Error())
			if code == store.ErrCodeAuth || code == store.ErrCodeRateLimit {
				_ = s.st.SaveCheckpoint(j.ID, cursor, done)
				_ = s.st.SetJobState(j.ID, store.JobFailed, code, "遇权限/风控限制，已停止且不绕过："+err.Error(), "")
				return
			}
			if code == store.ErrCodeNetwork && j.Attempts < 5 {
				_ = s.st.SaveCheckpoint(j.ID, cursor, done)
				_ = s.st.ScheduleRetry(j.ID, j.Attempts+1, time.Duration(1<<uint(j.Attempts))*5*time.Second)
				return
			}
			failed++
			continue
		}
		done++
		cursor = it.WorkID
		_ = s.st.SetJobItem(j.ID, it.WorkID, store.JobDone, "", "")
		_ = s.st.SaveCheckpoint(j.ID, cursor, done)
	}
	state := store.JobDone
	if failed > 0 && done == 0 && (j.Type == "editorial_refresh" || j.Type == "intel_sync") {
		state = store.JobFailed
	} else if failed > 0 {
		state = store.JobPartial
	}
	summary := fmt.Sprintf("完成 %d / %d，失败 %d", done, len(items), failed)
	_ = s.st.SetJobState(j.ID, state, "", "", summary)
}
