package collectors

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"time"
)

type FeedStatusError int

func (s FeedStatusError) Error() string { return fmt.Sprintf("HTTP %d", s) }

var publicFeedClient = func() *http.Client {
	transport := http.DefaultTransport.(*http.Transport).Clone()
	transport.TLSHandshakeTimeout = 24 * time.Second
	return &http.Client{Transport: transport, Timeout: 26 * time.Second}
}()

func GetPublicFeed(req *http.Request) ([]byte, error) {
	client := publicFeedClient
	body, err := getFeed(client, req)
	if err == nil || !retryFeed(err) {
		return body, err
	}
	timer := time.NewTimer(350 * time.Millisecond)
	defer timer.Stop()
	select {
	case <-req.Context().Done():
		return nil, req.Context().Err()
	case <-timer.C:
		return getFeed(client, req)
	}
}

func getFeed(client *http.Client, req *http.Request) ([]byte, error) {
	resp, err := client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, FeedStatusError(resp.StatusCode)
	}
	const maxSize = 5 << 20
	data, err := io.ReadAll(io.LimitReader(resp.Body, maxSize+1))
	if len(data) > maxSize {
		return nil, errors.New("response too large")
	}
	return data, err
}

func retryFeed(err error) bool {
	var netErr net.Error
	if errors.As(err, &netErr) {
		return true
	}
	return errors.Is(err, io.ErrUnexpectedEOF) || errors.Is(err, FeedStatusError(502)) || errors.Is(err, FeedStatusError(503)) || errors.Is(err, FeedStatusError(504))
}

func FeedFailure(err error) string {
	var status FeedStatusError
	var netErr net.Error
	switch {
	case errors.Is(err, context.Canceled):
		return "已取消本次请求。"
	case errors.Is(err, context.DeadlineExceeded):
		return "来源响应超时。"
	case errors.Is(err, FeedStatusError(429)):
		return "来源暂时限流，请稍后刷新。"
	case errors.As(err, &status):
		return fmt.Sprintf("来源返回 HTTP %d。", status)
	case errors.As(err, &netErr):
		if netErr.Timeout() {
			return "来源连接超时。"
		}
		return "无法连接来源，请检查网络。"
	default:
		return "来源响应不完整或内容格式已变化。"
	}
}
