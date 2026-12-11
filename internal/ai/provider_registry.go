package ai

import "strings"

// ProviderConfig is the effective (merged) runtime view of a provider: a
// builtin definition rendered to an entry, or a user custom provider.
type ProviderConfig struct {
	ID   string
	Name string
	// BaseURL is the effective endpoint (definition default for builtins,
	// user-entered for customs).
	BaseURL string
	// Protocol is the wire protocol: openai-completions |
	// anthropic-messages | google-generate | codex-responses.
	Protocol string
	// Models is the chat model id list (image-kind models live in the def).
	Models []string
}

// BuiltinProviders returns the effective entries for all builtin definitions.
func BuiltinProviders() []ProviderConfig {
	out := make([]ProviderConfig, 0, len(builtinProviderDefs))
	for _, d := range builtinProviderDefs {
		out = append(out, d.entry())
	}
	return out
}

// allProviders merges builtin entries with user custom providers
// (settings models.custom_providers, unchanged shape). Custom providers are
// always OpenAI-compatible by construction.
func (s *Service) allProviders() []ProviderConfig {
	out := BuiltinProviders()
	known := map[string]bool{}
	for _, p := range out {
		known[p.ID] = true
	}
	var customs []map[string]any
	if ok, _ := s.Store.GetSetting("models.custom_providers", &customs); ok {
		for _, c := range customs {
			id, _ := c["id"].(string)
			if id == "" || known[id] {
				continue
			}
			name, _ := c["name"].(string)
			base, _ := c["baseUrl"].(string)
			models := []string{}
			if raw, ok := c["modelIds"].([]any); ok {
				for _, m := range raw {
					if str, ok := m.(string); ok {
						models = append(models, str)
					}
				}
			}
			out = append(out, ProviderConfig{
				ID:       id,
				Name:     name,
				BaseURL:  strings.TrimRight(base, "/"),
				Protocol: "openai-completions",
				Models:   models,
			})
		}
	}
	return out
}

func (s *Service) providerByID(id string) (ProviderConfig, bool) {
	for _, p := range s.allProviders() {
		if p.ID == id {
			return p, true
		}
	}
	return ProviderConfig{}, false
}
