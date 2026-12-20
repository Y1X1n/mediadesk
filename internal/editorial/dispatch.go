package editorial

import (
	"context"
	"slices"
)

type activeStep struct {
	revision int
	cancel   context.CancelFunc
}

type AgentRunner interface {
	Available() []string
	Complete(context.Context, string, []byte) (string, error)
}

func (s *Service) available() []string {
	if s.Agents == nil {
		return []string{}
	}
	return s.Agents.Available()
}

func (s *Service) validateReviewer(r *Run) error {
	if r.AutoRun && r.Reviewer != "" && r.Reviewer != "human" && !slices.Contains(s.available(), r.Reviewer) {
		return invalid("找不到指定审稿人，请选择本机已安装的执行者或人工审稿")
	}
	return nil
}

func (r *Run) automatic() bool { return r.AutoRun || r.Executor == "writer" }

// Called under the write lock only after a successful commit.
func (s *Service) dispatch(t *Track, r *Run, res Result) {
	for _, prev := range t.Runs {
		if active, ok := s.active[prev.ID]; ok && prev.Revision != active.revision && prev.State != "running" {
			active.cancel()
			delete(s.active, prev.ID)
		}
	}
	if r == nil || r.Collecting || r.State != "queued" || !r.automatic() || s.active[r.ID].cancel != nil {
		return
	}
	if s.active == nil {
		s.active = map[string]activeStep{}
	}
	parent := s.lifetime
	if parent == nil {
		parent = context.Background()
	}
	if parent.Err() != nil {
		return
	}
	ctx, cancel := context.WithCancel(parent)
	s.active[r.ID] = activeStep{r.Revision, cancel}
	executor := r.Executor
	s.workers.Add(1)
	go func() { defer s.workers.Done(); defer cancel(); s.execute(ctx, res, executor) }()
}

func (s *Service) Bind(ctx context.Context) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.lifetime = ctx
}

func (s *Service) Drain() {
	s.mu.Lock()
	for _, active := range s.active {
		active.cancel()
	}
	s.mu.Unlock()
	s.workers.Wait()
}
