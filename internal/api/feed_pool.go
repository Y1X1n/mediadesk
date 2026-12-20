package api

import (
	"context"
	"strings"
	"sync"
)

type hostSlots struct {
	gate  chan struct{}
	users int
}

type feedPool struct {
	mu    sync.Mutex
	slots chan struct{}
	hosts map[string]*hostSlots
}

func (p *feedPool) acquire(ctx context.Context, host string) (func(), error) {
	host = strings.TrimSuffix(strings.ToLower(host), ".")
	p.mu.Lock()
	if p.hosts == nil {
		p.hosts = make(map[string]*hostSlots)
		p.slots = make(chan struct{}, 5)
	}
	entry := p.hosts[host]
	if entry == nil {
		entry = &hostSlots{gate: make(chan struct{}, 2)}
		p.hosts[host] = entry
	}
	entry.users++
	p.mu.Unlock()
	release := func() {
		p.mu.Lock()
		defer p.mu.Unlock()
		entry.users--
		if entry.users == 0 {
			delete(p.hosts, host)
		}
	}
	select {
	case entry.gate <- struct{}{}:
	case <-ctx.Done():
		release()
		return nil, ctx.Err()
	}
	select {
	case p.slots <- struct{}{}:
		return func() { <-p.slots; <-entry.gate; release() }, nil
	case <-ctx.Done():
		<-entry.gate
		release()
		return nil, ctx.Err()
	}
}
