package ai

// Provider payload compatibility layer.
//
// Every provider-specific outbound payload patch must go through
// normalizePayload — never inline provider branches at call sites. Generic
// (provider-agnostic) fixes run first in this file; provider-specific fixes
// live in provider_compat_<name>.go modules implementing CompatModule.
// Dispatch is first-match-wins, so more specific modules must precede
// generic-matching ones. Modules must not mutate their input payload.

// CompatModule is one provider-specific payload patch.
type CompatModule interface {
	// Matches reports whether this module handles the given provider/model.
	// It must tolerate empty strings without panicking.
	Matches(providerID, modelID string) bool
	// Apply returns the patched payload. It must not mutate the input map.
	Apply(payload map[string]any, providerID, modelID, mode string) map[string]any
}

// compatModules is ordered; first match wins.
var compatModules = []CompatModule{
	deepseekCompat{},
}

// normalizePayload applies generic cleanup, then the first matching
// provider module. mode is "chat" or "utility".
func normalizePayload(payload map[string]any, resolved ResolvedModel, mode string) map[string]any {
	out := make(map[string]any, len(payload))
	for k, v := range payload {
		out[k] = v
	}
	stripEmptyTools(out)
	stripNonPositiveMaxTokens(out)
	for _, m := range compatModules {
		if m.Matches(resolved.Provider.ID, resolved.ModelID) {
			return m.Apply(out, resolved.Provider.ID, resolved.ModelID, mode)
		}
	}
	return out
}

func stripEmptyTools(payload map[string]any) {
	if raw, ok := payload["tools"]; ok {
		if arr, isArr := raw.([]any); isArr && len(arr) == 0 {
			delete(payload, "tools")
		}
	}
}

func stripNonPositiveMaxTokens(payload map[string]any) {
	switch v := payload["max_tokens"].(type) {
	case int:
		if v <= 0 {
			delete(payload, "max_tokens")
		}
	case float64:
		if v <= 0 {
			delete(payload, "max_tokens")
		}
	}
}

func copyPayload(payload map[string]any) map[string]any {
	out := make(map[string]any, len(payload))
	for k, v := range payload {
		out[k] = v
	}
	return out
}
