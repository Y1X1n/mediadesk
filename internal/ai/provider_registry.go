package ai

import (
	"net/http"
	"strings"
)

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
	// ImageModels lists declared image-generation models (nil when the
	// provider does not serve images). ImageDefaultModel is the pick used
	// when no explicit selection exists.
	ImageModels       []string
	ImageDefaultModel string
	// Hidden marks a user-hidden provider: excluded from automatic
	// resolution, still listed in the catalog so it can be unhidden.
	Hidden bool
	// Source is "builtin" | "file" | "custom".
	Source string
	// Headers are user-declared extra request headers (credential-bearing
	// names are filtered at merge time).
	Headers map[string]string
	// NoKeyAllowed marks local/keyless providers (e.g. Ollama): resolution
	// and tests may proceed without any stored credential.
	NoKeyAllowed bool
}

// credentialHeaderNames are never taken from user header config.
var credentialHeaderNames = map[string]bool{
	"authorization": true, "proxy-authorization": true, "x-api-key": true,
	"api-key": true, "cookie": true, "host": true,
	"content-length": true, "content-type": true,
}

// sanitizeProviderHeaders trims, caps and drops credential-bearing or
// malformed header entries. Returns nil when nothing survives.
func sanitizeProviderHeaders(in map[string]string) map[string]string {
	if len(in) == 0 {
		return nil
	}
	out := map[string]string{}
	for k, v := range in {
		name := strings.TrimSpace(k)
		value := strings.TrimSpace(v)
		if name == "" || len(name) > 100 || len(value) > 500 {
			continue
		}
		if credentialHeaderNames[strings.ToLower(name)] {
			continue
		}
		out[name] = value
		if len(out) >= 20 {
			break
		}
	}
	if len(out) == 0 {
		return nil
	}
	return out
}

func applyProviderHeaders(req *http.Request, headers map[string]string) {
	for k, v := range sanitizeProviderHeaders(headers) {
		req.Header.Set(k, v)
	}
}

// BuiltinProviders returns the effective entries for all builtin definitions.
func BuiltinProviders() []ProviderConfig {
	out := make([]ProviderConfig, 0, len(builtinProviderDefs))
	for _, d := range builtinProviderDefs {
		out = append(out, d.entry())
	}
	return out
}

// providerOverride is one user override entry
// (settings models.provider_overrides, additive key).
type providerOverride struct {
	BaseURL string `json:"baseUrl,omitempty"`
	Hidden  bool   `json:"hidden,omitempty"`
	// Models, when non-nil, replaces the entry chat model list outright
	// (user-curated list: discovered + manual additions/removals).
	Models []string `json:"models,omitempty"`
	// Headers, when non-nil, replaces the entry extra headers outright.
	Headers map[string]string `json:"headers,omitempty"`
}

func (s *Service) providerOverrides() map[string]providerOverride {
	var raw map[string]providerOverride
	if ok, _ := s.Store.GetSetting("models.provider_overrides", &raw); !ok || raw == nil {
		return map[string]providerOverride{}
	}
	return raw
}

// mergedProviders returns every entry (builtins + customs) with user
// overrides applied. Hidden entries are included and flagged.
func (s *Service) mergedProviders() []ProviderConfig {
	out := s.rawMergedProviders()
	overrides := s.providerOverrides()
	for i := range out {
		if ov, ok := overrides[out[i].ID]; ok {
			if ov.BaseURL != "" {
				out[i].BaseURL = strings.TrimRight(ov.BaseURL, "/")
			}
			out[i].Hidden = ov.Hidden
			if ov.Models != nil {
				out[i].Models = append([]string{}, ov.Models...)
			}
			if ov.Headers != nil {
				out[i].Headers = sanitizeProviderHeaders(ov.Headers)
			}
		}
	}
	return out
}

// CatalogProviders returns all merged entries including hidden ones, for
// the settings catalog.
func (s *Service) CatalogProviders() []ProviderConfig {
	return s.mergedProviders()
}

// allProviders merges builtin entries with user custom providers
// (settings models.custom_providers, unchanged shape). Custom providers are
// always OpenAI-compatible by construction. Hidden entries are excluded:
// automatic resolution never picks a hidden provider.
func (s *Service) allProviders() []ProviderConfig {
	merged := s.mergedProviders()
	out := make([]ProviderConfig, 0, len(merged))
	for _, p := range merged {
		if !p.Hidden {
			out = append(out, p)
		}
	}
	return out
}

func (s *Service) rawMergedProviders() []ProviderConfig {
	out := BuiltinProviders()
	known := map[string]bool{}
	for _, p := range out {
		known[p.ID] = true
	}
	var customs []map[string]any
	if ok, _ := s.Store.GetSetting("models.custom_providers", &customs); ok {
		customIDs := map[string]bool{}
		for _, c := range customs {
			if id, _ := c["id"].(string); id != "" {
				customIDs[id] = true
			}
		}
		// File defs sit below settings customs: a custom with the same id wins.
		for _, def := range s.fileProviderDefs() {
			if known[def.ID] || customIDs[def.ID] {
				continue
			}
			entry := def.entry()
			entry.Source = "file"
			out = append(out, entry)
			known[def.ID] = true
		}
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
			protocol := "openai-completions"
			if declared, _ := c["protocol"].(string); allowedFileProtocols[strings.TrimSpace(declared)] {
				protocol = strings.TrimSpace(declared)
			}
			headers := map[string]string{}
			if rawHeaders, ok := c["headers"].(map[string]any); ok {
				for hk, hv := range rawHeaders {
					if hs, ok := hv.(string); ok {
						headers[hk] = hs
					}
				}
			}
			out = append(out, ProviderConfig{
				Source:   "custom",
				ID:       id,
				Name:     name,
				BaseURL:  strings.TrimRight(base, "/"),
				Protocol: protocol,
				Models:   models,
				Headers:  sanitizeProviderHeaders(headers),
			})
		}
		return out
	}
	for _, def := range s.fileProviderDefs() {
		if known[def.ID] {
			continue
		}
		entry := def.entry()
		entry.Source = "file"
		out = append(out, entry)
		known[def.ID] = true
	}
	return out
}

func (s *Service) providerByID(id string) (ProviderConfig, bool) {
	for _, p := range s.mergedProviders() {
		if p.ID == id {
			return p, true
		}
	}
	return ProviderConfig{}, false
}
