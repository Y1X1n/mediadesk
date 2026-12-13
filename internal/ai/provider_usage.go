package ai

import (
	"sort"
	"time"

	"mediadesk-go/internal/store"
)

// UsageRow is one aggregated ledger row (provider x model).
type UsageRow struct {
	ProviderID   string `json:"providerId"`
	ModelID      string `json:"modelId"`
	Requests     int64  `json:"requests"`
	InputTokens  int64  `json:"inputTokens"`
	OutputTokens int64  `json:"outputTokens"`
	TotalTokens  int64  `json:"totalTokens"`
	LastUsedAt   string `json:"lastUsedAt"`
}

func (s *Service) recordUsage(providerID, modelID string, usage Usage) {
	if s.Store == nil || s.Store.DB == nil || providerID == "" {
		return
	}
	_, _ = s.Store.DB.Exec(
		`INSERT INTO provider_usage (id, provider_id, model_id, input_tokens, output_tokens, created_at)
		 VALUES (?, ?, ?, ?, ?, ?)`,
		newUUID(), providerID, modelID, usage.InputTokens, usage.OutputTokens, store.NowISO())
}

// UsageLedger aggregates recorded completions over the last days window.
func (s *Service) UsageLedger(days int) []UsageRow {
	rows, err := s.LoadUsageLedger(days)
	if err != nil {
		return []UsageRow{}
	}
	return rows
}

// LoadUsageLedger distinguishes an empty ledger from an unreadable one.
func (s *Service) LoadUsageLedger(days int) ([]UsageRow, error) {
	if days <= 0 {
		days = 30
	}
	cutoff := time.Now().Add(-time.Duration(days) * 24 * time.Hour).UTC().Format("2006-01-02T15:04:05.000Z")
	rows, err := s.Store.DB.Query(
		`SELECT provider_id, model_id, COUNT(*), COALESCE(SUM(input_tokens),0), COALESCE(SUM(output_tokens),0), MAX(created_at)
		 FROM provider_usage WHERE created_at >= ? GROUP BY provider_id, model_id`,
		cutoff)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []UsageRow{}
	for rows.Next() {
		var r UsageRow
		if err := rows.Scan(&r.ProviderID, &r.ModelID, &r.Requests, &r.InputTokens, &r.OutputTokens, &r.LastUsedAt); err != nil {
			return nil, err
		}
		r.TotalTokens = r.InputTokens + r.OutputTokens
		out = append(out, r)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	sort.Slice(out, func(i, j int) bool { return out[i].TotalTokens > out[j].TotalTokens })
	return out, nil
}
