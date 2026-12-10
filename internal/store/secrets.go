package store

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
)

// SecretsFile is the local-file credential store (mode 0600), format-compatible
// with the desktop version's v2 file. v1 (OS-keychain encrypted) files are
// backed up untouched and treated as empty: the Go version never accesses the
// system keychain, so old encrypted entries must be re-entered here.
type SecretsFile struct {
	Version int                          `json:"version"`
	Entries map[string]json.RawMessage   `json:"entries"`
}

type Secrets struct {
	Path string
}

func NewSecrets(userDataDir string) *Secrets {
	return &Secrets{Path: filepath.Join(userDataDir, "secrets.json")}
}

// Load returns provider credentials as raw JSON maps; missing/corrupt file -> empty.
func (s *Secrets) Load() map[string]map[string]any {
	out := map[string]map[string]any{}
	data, err := os.ReadFile(s.Path)
	if err != nil {
		return out
	}
	var file SecretsFile
	if err := json.Unmarshal(data, &file); err != nil {
		return out
	}
	if file.Version == 1 {
		backup := s.Path + ".encrypted-v1.bak"
		if _, statErr := os.Stat(backup); os.IsNotExist(statErr) {
			_ = os.WriteFile(backup, data, 0o600)
		}
		return out
	}
	if file.Version != 2 {
		return out
	}
	for id, raw := range file.Entries {
		var entry map[string]any
		if err := json.Unmarshal(raw, &entry); err == nil {
			out[id] = entry
		}
	}
	return out
}

// Save writes the whole map atomically with 0600 permissions.
func (s *Secrets) Save(entries map[string]map[string]any) error {
	raw := map[string]json.RawMessage{}
	for id, entry := range entries {
		data, err := json.Marshal(entry)
		if err != nil {
			return err
		}
		raw[id] = data
	}
	payload, err := json.MarshalIndent(SecretsFile{Version: 2, Entries: raw}, "", "  ")
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(s.Path), 0o755); err != nil {
		return err
	}
	tmp := s.Path + ".tmp"
	if err := os.WriteFile(tmp, append(payload, '\n'), 0o600); err != nil {
		return err
	}
	if err := os.Rename(tmp, s.Path); err != nil {
		os.Remove(tmp)
		return err
	}
	_ = os.Chmod(s.Path, 0o600)
	return nil
}

func (s *Secrets) Get(providerID string) (map[string]any, bool) {
	entry, ok := s.Load()[providerID]
	return entry, ok
}

func (s *Secrets) Set(providerID string, entry map[string]any) error {
	all := s.Load()
	all[providerID] = entry
	return s.Save(all)
}

func (s *Secrets) Delete(providerID string) error {
	all := s.Load()
	delete(all, providerID)
	return s.Save(all)
}

// MaskKey mirrors the desktop version's masking rule.
func MaskKey(key string) string {
	if len(key) <= 8 {
		return "****"
	}
	return key[:3] + "****" + key[len(key)-4:]
}

func entryKey(entry map[string]any) string {
	if v, ok := entry["key"].(string); ok {
		return v
	}
	return ""
}

// KeyOf returns the stored API key for a provider, if any.
func (s *Secrets) KeyOf(providerID string) string {
	entry, ok := s.Get(providerID)
	if !ok {
		return ""
	}
	return entryKey(entry)
}

// HasKey reports whether a non-empty key is stored.
func (s *Secrets) HasKey(providerID string) bool {
	return strings.TrimSpace(s.KeyOf(providerID)) != ""
}
