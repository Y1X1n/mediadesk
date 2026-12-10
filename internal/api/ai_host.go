package api

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
)

// CallSelf invokes one of this server's own API methods in-process through
// the same envelope/dispatch path the renderer uses. It lets the AI layer's
// tools reuse publish/media implementations without duplicating them.
func (s *Server) CallSelf(method string, args ...any) (map[string]any, error) {
	return s.CallSelfContext(context.Background(), method, args...)
}

func (s *Server) CallSelfContext(ctx context.Context, method string, args ...any) (map[string]any, error) {
	rawArgs := make([]json.RawMessage, 0, len(args))
	for _, a := range args {
		data, _ := json.Marshal(a)
		rawArgs = append(rawArgs, data)
	}
	body, _ := json.Marshal(map[string]any{"method": method, "args": rawArgs})
	req := httptest.NewRequest(http.MethodPost, "/api/call", bytes.NewReader(body)).WithContext(ctx)
	req.Header.Set("content-type", "application/json")
	rec := httptest.NewRecorder()
	s.Handler().ServeHTTP(rec, req)
	var env struct {
		OK    bool            `json:"ok"`
		Data  json.RawMessage `json:"data"`
		Error *apiError       `json:"error"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &env); err != nil {
		return nil, fmt.Errorf("内部调用失败: %s", rec.Body.String())
	}
	if !env.OK {
		msg := "内部调用失败"
		if env.Error != nil {
			msg = env.Error.Message
		}
		return nil, fmt.Errorf("%s", msg)
	}
	var out map[string]any
	if err := json.Unmarshal(env.Data, &out); err != nil {
		return nil, fmt.Errorf("内部调用返回非对象结果")
	}
	return out, nil
}

func (s *Server) AIRenderWechat(ctx context.Context, projectID, themeID string) (map[string]any, error) {
	return s.CallSelfContext(ctx, "publish.render", map[string]any{"projectId": projectID, "themeId": themeID})
}

func (s *Server) AIExportPlatform(ctx context.Context, projectID, platform string) (map[string]any, error) {
	return s.CallSelfContext(ctx, "publish.exportPlatform", map[string]any{"projectId": projectID, "platform": platform})
}

func (s *Server) AITranscribe(ctx context.Context, assetID string) (any, error) {
	return s.CallSelfContext(ctx, "media.transcribe", map[string]any{"assetId": assetID})
}

func (s *Server) AIExportJianying(ctx context.Context, projectID string, copyToDraftRoot bool) (map[string]any, error) {
	return s.CallSelfContext(ctx, "media.exportJianying", map[string]any{"projectId": projectID, "copyToDraftRoot": copyToDraftRoot})
}
