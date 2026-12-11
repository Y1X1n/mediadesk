package ai

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"
)

// DiscoverModels lists model ids the provider itself advertises
// (GET /models family). Codex subscription has no discovery endpoint.
func (s *Service) DiscoverModels(ctx context.Context, providerID string) ([]string, error) {
	entry, found := s.providerByID(providerID)
	if !found {
		return nil, fmt.Errorf("未知供应商：%s", providerID)
	}
	key, _, _ := s.providerCredential(providerID)
	base := strings.TrimRight(entry.BaseURL, "/")
	var endpoint string
	switch entry.Protocol {
	case "codex-responses":
		return nil, fmt.Errorf("Codex 订阅无模型发现接口，请使用内置模型列表")
	case "anthropic-messages":
		endpoint = base + "/models"
	case "google-generate":
		endpoint = base + "/models?key=" + url.QueryEscape(key)
	default: // openai-completions and legacy
		endpoint = base + "/models"
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return nil, err
	}
	applyProviderHeaders(req, entry.Headers)
	switch entry.Protocol {
	case "anthropic-messages":
		req.Header.Set("x-api-key", key)
		req.Header.Set("anthropic-version", "2023-06-01")
	case "google-generate":
		// key travels in the query string
	default:
		if key != "" {
			req.Header.Set("authorization", "Bearer "+key)
		}
	}
	client := &http.Client{Timeout: 30 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	data, _ := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, providerHTTPError(resp.StatusCode, data)
	}
	ids := []string{}
	seen := map[string]bool{}
	add := func(id string) {
		id = strings.TrimSpace(id)
		if id == "" || seen[id] {
			return
		}
		seen[id] = true
		ids = append(ids, id)
	}
	if entry.Protocol == "google-generate" {
		var payload struct {
			Models []struct {
				Name string `json:"name"`
			} `json:"models"`
		}
		if err := json.Unmarshal(data, &payload); err != nil {
			return nil, fmt.Errorf("模型列表解析失败")
		}
		for _, m := range payload.Models {
			add(strings.TrimPrefix(m.Name, "models/"))
			if len(ids) >= 500 {
				break
			}
		}
		return ids, nil
	}
	var payload struct {
		Data []struct {
			ID string `json:"id"`
		} `json:"data"`
	}
	if err := json.Unmarshal(data, &payload); err != nil {
		return nil, fmt.Errorf("模型列表解析失败")
	}
	for _, m := range payload.Data {
		add(m.ID)
		if len(ids) >= 500 {
			break
		}
	}
	return ids, nil
}
