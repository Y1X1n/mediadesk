package ai

import "strings"

// DeepSeek reasoning-model payload patch.
//
// Handles: provider == "deepseek" and model has prefix "deepseek-reasoner".
//
// Protocol problems addressed:
//  1. reasoning models do not reliably support tool calling; utility calls
//     (short JSON/text probes that never carry tools) must not send a tools
//     array to a reasoner.
//  2. Reasoning tokens consume the max_tokens budget; a tiny utility cap
//     (e.g. 8-256) can be exhausted by the thinking trace alone and return
//     empty content. Floor max_tokens at 1024 for reasoner models.
//
// Delete this file when: DeepSeek reasoning models support standard tool
// calls AND max_tokens no longer shares the budget with reasoning tokens,
// or MediaDesk drops DeepSeek reasoning models.

type deepseekCompat struct{}

func (deepseekCompat) Matches(providerID, modelID string) bool {
	return providerID == "deepseek" && strings.HasPrefix(modelID, "deepseek-reasoner")
}

const deepseekReasonerMaxTokensFloor = 1024

func (deepseekCompat) Apply(payload map[string]any, providerID, modelID, mode string) map[string]any {
	out := copyPayload(payload)
	if mode == "utility" {
		delete(out, "tools")
		delete(out, "tool_choice")
	}
	switch v := out["max_tokens"].(type) {
	case int:
		if v < deepseekReasonerMaxTokensFloor {
			out["max_tokens"] = deepseekReasonerMaxTokensFloor
		}
	case float64:
		if v < deepseekReasonerMaxTokensFloor {
			out["max_tokens"] = float64(deepseekReasonerMaxTokensFloor)
		}
	}
	return out
}
