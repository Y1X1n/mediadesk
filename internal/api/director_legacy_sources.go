package api

import (
	"mediadesk-go/internal/corpus"
)

var legacyTextMoves = [4]string{"提出本项目的问题", "按文字片段组织说明", "引用本项目原有记录", "回到开头的问题"}

// Legacy snapshots remain readable. Only active text from an explicitly
// selected work can enter a fresh request, even when a saved URL still matches.
func (s *Server) legacyDirectorSources(id string, d directorDocument) (map[string]string, error) {
	out := map[string]string{}
	tx, err := s.Store.DB.Begin()
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	current, err := loadDirector(tx, id)
	if err != nil || current.Revision != d.Revision {
		return out, err
	}
	rec, err := readDirectorBoard(tx, id)
	if err != nil {
		return nil, err
	}
	selected, err := readSelectedDirectorMaterials(tx, rec.Selected)
	if err != nil {
		return nil, err
	}
	live := map[string]string{}
	for _, item := range selected {
		if item.body == "" {
			continue
		}
		if t, err := corpus.ParseTranscript(item.body); err == nil {
			live[corpus.Key(item.material.URL)] = t.Text()
		}
	}
	for _, ref := range d.References {
		if current := live[corpus.Key(ref.URL)]; current != "" {
			out[ref.URL] = current
		}
	}
	return out, nil
}
