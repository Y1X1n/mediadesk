package collectors

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
)

func TestPublicFeedRetriesOnceOnlyOnTransientResponse(t *testing.T) {
	if retryFeed(FeedStatusError(403)) || retryFeed(FeedStatusError(429)) {
		t.Fatal("unexpected retry")
	}
	if FeedFailure(FeedStatusError(403)) != "来源返回 HTTP 403。" {
		t.Fatal("missing response status")
	}
	var hits atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		n := hits.Add(1)
		if r.URL.Path == "/limited" {
			w.WriteHeader(429)
			return
		}
		if n == 1 || r.URL.Path == "/down" {
			w.WriteHeader(503)
			return
		}
		w.Write([]byte("ok"))
	}))
	defer srv.Close()
	get := func(p string) ([]byte, error) {
		req, _ := http.NewRequestWithContext(t.Context(), http.MethodGet, srv.URL+p, nil)
		return GetPublicFeed(req)
	}
	data, err := get("/")
	if err != nil || string(data) != "ok" || hits.Load() != 2 {
		t.Fatal(err, hits.Load())
	}
	if _, err = get("/limited"); !errors.Is(err, FeedStatusError(429)) || hits.Load() != 3 {
		t.Fatal(err, hits.Load())
	}
	if _, err = get("/down"); !errors.Is(err, FeedStatusError(503)) || hits.Load() != 5 {
		t.Fatal(err, hits.Load())
	}
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	req, _ := http.NewRequestWithContext(ctx, http.MethodGet, srv.URL, nil)
	if _, err = GetPublicFeed(req); !errors.Is(err, context.Canceled) || hits.Load() != 5 {
		t.Fatal(err, hits.Load())
	}
}
